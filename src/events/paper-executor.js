import { createPaperLedger, PAPER_PAIR, quoteSwap, reviewChainSwap, submitPaperSwap } from "../trade/paper.js";
import { loadStockTokenQuote, tradeRequest } from "../trade/robinhood-stock-token.js";
import { executionOperations, paperResult } from "../trade/execution-contract.js";
import { stockTokenPair } from "../market/venue-markets.js";

export class PaperExecutor {
  constructor(state) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_positions (
      pair_id TEXT PRIMARY KEY, balances TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_quotes (
      request_id TEXT PRIMARY KEY, quote_id TEXT UNIQUE, request TEXT NOT NULL, response TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS paper_receipts (
      sequence INTEGER PRIMARY KEY, intent_id TEXT UNIQUE NOT NULL, pair_id TEXT NOT NULL,
      quote_id TEXT, confirmation_key TEXT UNIQUE, filled INTEGER NOT NULL, receipt TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS paper_pair_activity ON paper_receipts(pair_id, sequence DESC)");
    this.sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS paper_quote_fill ON paper_receipts(quote_id) WHERE filled = 1");
  }

  row(statement, ...args) {
    return this.sql.exec(statement, ...args).toArray()[0];
  }

  ledger(pairId, now) {
    const position = this.row("SELECT balances FROM paper_positions WHERE pair_id = ?", pairId);
    const initial = createPaperLedger();
    return { ...initial, now, balances: position ? JSON.parse(position.balances) : initial.balances };
  }

  saveReceipt(pair, entry, receipt) {
    const savedReceipt = { ...receipt, id: "paper-intent-" + crypto.randomUUID(),
      ticker: entry.ticker, mode: entry.mode, pairId: pair.id, evidence: entry.evidence ?? null };
    this.sql.exec(`INSERT INTO paper_receipts (intent_id, pair_id, quote_id, confirmation_key, filled, receipt)
      VALUES (?, ?, ?, ?, ?, ?)`, savedReceipt.id, pair.id, receipt.quoteId, receipt.idempotencyKey,
    Number(receipt.state === "filled"), JSON.stringify(savedReceipt));
    return savedReceipt;
  }

  async quote(args, pair) {
    const operation = "quote_swap";
    const request = JSON.stringify(args);
    const repeated = row => row.request === request ? JSON.parse(row.response) : paperResult(operation, "idempotency_conflict");
    const prior = this.row("SELECT request, response FROM paper_quotes WHERE request_id = ?", args.requestId);
    if (prior) return repeated(prior);

    let snapshot = null;
    let failure = "service_unavailable";
    if (args.mode === "observed") {
      const input = tradeRequest.safeParse({ direction: args.direction, inputUnits: args.inputUnits });
      if (!input.success) failure = "invalid_amount";
      else {
        try {
          snapshot = await loadStockTokenQuote(pair.ticker, input.data);
        } catch (error) {
          if (error.message === "exit_unavailable") failure = "exit_unavailable";
          console.warn("Paper quote unavailable", { ticker: pair.ticker, error: failure });
        }
      }
    }

    const result = this.storage.transactionSync(() => {
      const concurrent = this.row("SELECT request, response FROM paper_quotes WHERE request_id = ?", args.requestId);
      if (concurrent) return { response: repeated(concurrent), created: false };
      const now = Date.now();
      const ledger = this.ledger(pair.id, now);
      const result = args.mode === "observed" ? reviewChainSwap(ledger, snapshot, args, now, failure)
        : quoteSwap(ledger, { ...args, pairId: pair.id });
      const quote = result.quote ? { ...result.quote, id: "paper-quote-" + crypto.randomUUID() } : null;
      const receipt = result.receipt ? this.saveReceipt(pair, args, result.receipt) : null;
      const response = paperResult(operation, result.error, { quote, receipt, evidence: args.evidence ?? null });
      this.sql.exec("INSERT INTO paper_quotes VALUES (?, ?, ?, ?)", args.requestId, quote?.id ?? null, request, JSON.stringify(response));
      return { response, created: true };
    });
    if (result.created) {
      const { response } = result;
      console.info("Paper quote recorded", {
        pairId: pair.id, mode: args.mode, direction: args.direction, runId: args.evidence?.runId,
        quoteId: response.quote?.id, intentId: response.receipt?.id,
        block: response.quote?.block?.number, expiresAt: response.quote?.expiresAt, error: response.error,
      });
    }
    return result.response;
  }

  submit(args) {
    const operation = "submit_paper_swap";
    const result = this.storage.transactionSync(() => {
      const prior = this.row("SELECT quote_id, receipt FROM paper_receipts WHERE confirmation_key = ?", args.idempotencyKey);
      if (prior) {
        if (prior.quote_id !== args.quoteId) return { response: paperResult(operation, "idempotency_conflict"), replayed: false };
        const receipt = JSON.parse(prior.receipt);
        return { response: paperResult(operation, receipt.reason, { receipt }), replayed: true };
      }

      const saved = this.row("SELECT request, response FROM paper_quotes WHERE quote_id = ?", args.quoteId);
      if (!saved) return { response: paperResult(operation, "not_found"), replayed: false };
      const request = JSON.parse(saved.request);
      const { quote } = JSON.parse(saved.response);
      const now = Date.now();
      const filled = this.row("SELECT receipt FROM paper_receipts WHERE quote_id = ? AND filled = 1", quote.id);
      const ledger = { ...this.ledger(quote.pairId, now), activeQuote: quote, activity: filled ? [JSON.parse(filled.receipt)] : [] };
      const result = submitPaperSwap(ledger, { ...args, now });
      const receipt = this.saveReceipt({ id: quote.pairId }, request, result.receipt);
      if (receipt.state === "filled") {
        this.sql.exec("INSERT OR REPLACE INTO paper_positions VALUES (?, ?)", quote.pairId, JSON.stringify(result.ledger.balances));
      }
      return { response: paperResult(operation, result.error, { receipt }), replayed: false };
    });
    const { response, replayed } = result;
    if (response.receipt) {
      const { receipt } = response;
      console.info("Paper confirmation checked", {
        pairId: receipt.pairId, mode: receipt.mode, direction: receipt.direction, runId: receipt.evidence?.runId,
        quoteId: receipt.quoteId, intentId: receipt.id, state: receipt.state, replayed, error: response.error,
      });
    }
    return response;
  }

  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const operation = new URL(request.url).pathname.slice(1);
    if (!Object.hasOwn(executionOperations, operation)) return new Response(null, { status: 404 });
    const parsed = executionOperations[operation].input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json(paperResult(operation, "invalid_request"));
    const args = parsed.data;

    if (operation === "submit_paper_swap") return Response.json(this.submit(args));
    if (operation === "get_trade_status") {
      const row = this.row("SELECT receipt FROM paper_receipts WHERE intent_id = ?", args.intentId);
      return Response.json(row ? paperResult(operation, null, { receipt: JSON.parse(row.receipt) })
        : paperResult(operation, "not_found"));
    }
    const pair = args.mode === "fixture" && args.ticker === PAPER_PAIR.ticker ? PAPER_PAIR
      : args.mode === "observed" ? stockTokenPair(args.ticker) : null;
    if (!pair) return Response.json(paperResult(operation, "invalid_pair"));
    if (operation === "quote_swap") return Response.json(await this.quote(args, pair));

    const activity = this.sql.exec("SELECT receipt FROM paper_receipts WHERE pair_id = ? ORDER BY sequence DESC LIMIT 50", pair.id)
      .toArray().reverse().map(row => JSON.parse(row.receipt));
    return Response.json(paperResult(operation, null, { balances: this.ledger(pair.id, Date.now()).balances, activity }));
  }
}
