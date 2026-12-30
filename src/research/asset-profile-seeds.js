import { instruments, tendies } from "../market/instruments.js";
import { curatedMarkets } from "../onchain/curated-markets.js";
import { solanaMainnetId } from "../onchain/network-ids.js";
import { assetIdForAddress } from "./asset-identity.js";

const initialReviewAt = Date.parse("2026-12-30T03:18:05Z");
export const seedAcceptedAt = Date.parse("2026-12-30T03:28:30Z");
export const day = 86_400_000;
export const marketsByAsset = new Map(curatedMarkets.map(market => [assetIdForAddress(market.chain, market.token), market]));

export function source(id, publisher, sourceUrl, locator, fields = {}) {
  return { id, sourceId: id, publisher, sourceUrl, locator, sourceKind: "project_disclosure",
    documentRevision: null, publishedAt: null, observedAt: null, retrievedAt: initialReviewAt,
    blockOrSlot: null, blockHash: null, finality: null, extractionPolicy: "manual_review_v1", contentHash: null, ...fields };
}

function reviewedDocument(id, publisher, url, locator, hash, retrievedAt) {
  return source(id, publisher, url, locator, { contentHash: hash, documentRevision: hash, retrievedAt,
    extractionPolicy: "approved_markdown_review_v1" });
}

export function fact(field, label, value, evidenceIds, fields = {}) {
  return { id: field, field, label, status: "reported", value, unit: null, scope: null,
    periodStartAt: null, periodEndAt: null, evidenceIds, qualifiers: [], supersedes: null, ...fields };
}

export function gap(field, label, reason, status = "unknown") {
  return fact(field, label, null, [], { status, qualifiers: [reason] });
}

function sections(definition) {
  return Object.entries(definition).map(([id, claims]) => ({ id, claims }));
}

const hyperDoc = "https://hyperliquid.gitbook.io/hyperliquid-docs/";
const hypeSources = [
  source("hyper-foundation", "Hyper Foundation", "https://hyperfoundation.org/", "HyperCore, HyperEVM and HYPE"),
  reviewedDocument("hyper-staking", "Hyperliquid Docs", hyperDoc + "hypercore/staking.md", "Basics and HyperBFT consensus",
    "e0dfcda97fdabdba5321f41544335e386b7c4236477ebeb75c72f101d98cd6bd", 1798600681395),
  reviewedDocument("hyper-fees", "Hyperliquid Docs", hyperDoc + "trading/fees.md", "Fees and Assistance Fund",
    "a64fb441817f94b5a87b0ad3b8fc809b284841b69b89dcf3c9bf6dbb8dfcb161", 1798600681269),
  source("hype-prospectus", "T-Rex (SEC filing)", "https://www.sec.gov/Archives/edgar/data/1771146/000199937125014645/rex_485apos-100325.htm",
    "The Hyperliquid Network and HYPE", { sourceKind: "third_party_disclosure", publishedAt: Date.parse("2025-10-03") }),
  source("hype-futures", "Coinbase Derivatives (CFTC filing)", "https://www.cftc.gov/filings/ptc/ptc0518263585.pdf#page=3",
    "Page 3, Hyperliquid overview", { sourceKind: "third_party_disclosure", publishedAt: Date.parse("2026-05-18") }),
];
const genesis = Date.parse("2024-11-29");
const allocation = (field, label, amount) => fact(field, label, amount, ["hype-prospectus"], {
  unit: "%", scope: "Initial HYPE supply", periodEndAt: genesis,
});

const native = {
  HYPE: {
    chain: "Hyperliquid", classification: "protocol", launchAt: genesis, officialLinks: [hyperDoc, "https://hyperfoundation.org/"],
    evidence: hypeSources,
    sections: sections({
      overview: [fact("design", "Trading and applications", "HyperCore runs spot and perpetual order books. HyperEVM runs smart contracts on the same network.", ["hyper-foundation", "hype-futures"]),
        fact("utility", "HYPE utility", "HYPE pays for transactions and can be delegated to validators. Staked HYPE can also reduce trading fees.", ["hype-prospectus", "hyper-fees"])],
      control: [fact("contributors", "Development and foundation", "Hyperliquid Labs developed the network. The Hyper Foundation has a separate genesis allocation.", ["hype-futures", "hype-prospectus"]),
        fact("consensus", "Consensus", "HyperBFT uses delegated proof of stake. A validator quorum requires more than two-thirds of total stake.", ["hyper-staking"]),
        gap("privileged_roles", "Privileged control", "Current upgrade privileges, signers and voting concentration have no accepted observation.")],
      tokenomics: [fact("genesis_supply", "Initial supply", 1_000_000_000, ["hype-prospectus"],
        { unit: "HYPE", scope: "Initial HYPE supply, approximate", periodEndAt: genesis }), allocation("genesis_distribution", "Genesis distribution", 31), allocation("community_emissions", "Future emissions and rewards", 38.888),
        allocation("core_contributors", "Core contributors", 23.8), allocation("foundation", "Foundation treasury", 6),
        allocation("community_grants", "Community grants", 0.3), gap("current_supply", "Current circulating supply", "No verified current circulation series."),
        gap("vesting", "Upcoming unlocks", "No accepted tranche-level schedule.")],
      fundamentals: [fact("fees", "Fee routing", "Trading fees are directed to HLP, the Assistance Fund and asset deployers. Eligible deployers can retain a share of fees.", ["hyper-fees"], { scope: "HyperCore" }),
        fact("holder_accrual", "Assistance Fund", "The fund converts trading fees to HYPE and burns that HYPE.", ["hyper-fees"], { scope: "HyperCore", qualifiers: ["Burns reduce supply. Token balances confer no distribution of those fees."] }),
        gap("perp_fees", "Perpetuals fees", "Awaiting a completed daily DefiLlama observation."),
        gap("perp_revenue", "Perpetuals retained revenue", "Awaiting a completed daily DefiLlama observation."),
        gap("perp_holder_revenue", "Perpetuals holder-directed revenue", "Awaiting a completed daily DefiLlama observation."),
        gap("activity", "Volume and total value locked", "No accepted product volume or TVL observations are attached.")],
      ownership: [gap("holders", "Stake and ownership concentration", "No accepted stake or beneficial-ownership breakdown.")],
      developments: [fact("genesis", "Genesis distribution", "The native HYPE distribution began in November 2024.", ["hype-prospectus", "hype-futures"], { periodEndAt: genesis })],
    }),
  },
  BTC: {
    chain: "Bitcoin", classification: "monetary_network", launchAt: null, officialLinks: ["https://bitcoin.org/"],
    evidence: [source("bitcoin-paper", "Satoshi Nakamoto", "https://bitcoin.org/bitcoin.pdf", "Sections 1, 4 and 6",
      { sourceKind: "research", publishedAt: Date.parse("2008-10-31") }),
      source("bitcoin-halvings", "Bitcoin.org", "https://bitcoin.org/en/halving", "Halving history and supply")],
    sections: sections({
      overview: [fact("design", "Monetary network", "Bitcoin's peer-to-peer design uses proof of work to order transactions without a central payment intermediary.", ["bitcoin-paper"])],
      control: [fact("security", "Network security", "Miners assemble transactions into blocks and receive the block subsidy and transaction fees.", ["bitcoin-paper"])],
      tokenomics: [fact("supply_cap", "Issuance limit", 21_000_000, ["bitcoin-halvings"], { unit: "BTC", scope: "Protocol maximum, rounded" }),
        fact("halving_interval", "Subsidy halving interval", 210_000, ["bitcoin-halvings"], { unit: "blocks" })],
      fundamentals: [gap("issuer_revenue", "Issuer revenue", "Bitcoin has no issuer income statement.", "not_applicable"),
        gap("network_activity", "Hash rate and activity", "No dated network activity series is attached.")],
      developments: [fact("fourth_halving", "Fourth halving subsidy", 3.125, ["bitcoin-halvings"],
        { unit: "BTC per block", scope: "Block 840,000", periodEndAt: Date.parse("2024-04-20") })],
    }),
  },
  ETH: {
    chain: "Ethereum", classification: "smart_contract_network", launchAt: null, officialLinks: ["https://ethereum.org/"],
    evidence: [source("ethereum-merge", "ethereum.org", "https://ethereum.org/roadmap/merge/issuance/", "Components of ETH issuance"),
      source("ethereum-ether", "ethereum.org", "https://ethereum.org/what-is-ether/", "Uses of ETH")],
    sections: sections({
      overview: [fact("utility", "Network asset", "ETH pays for Ethereum transactions and is staked to secure consensus.", ["ethereum-ether", "ethereum-merge"])],
      control: [fact("security", "Network security", "Proof-of-stake validators can lose ETH for certain protocol violations.", ["ethereum-merge"])],
      tokenomics: [fact("issuance", "Issuance and burn", "New ETH is issued to validators. The transaction base fee is burned, so net supply change varies with issuance and network demand.", ["ethereum-merge"])],
      fundamentals: [gap("network_activity", "Network activity and burn", "No dated network activity or burn series is attached."),
        gap("issuer_revenue", "Issuer revenue", "Network fees and validator compensation have a separate basis from application revenue.", "not_applicable")],
      developments: [fact("merge", "The Merge", "Ethereum moved from proof of work to proof of stake in September 2022.", ["ethereum-merge"])],
    }),
  },
  SOL: {
    chain: solanaMainnetId, classification: "smart_contract_network", launchAt: null, officialLinks: ["https://solana.com/"],
    evidence: [source("sol-staking", "Solana", "https://solana.com/staking", "Overview and staking rewards"),
      source("sol-fees", "Solana", "https://solana.com/learn/understanding-solana-transaction-fees", "Solana’s Fee Structure")],
    sections: sections({
      overview: [fact("utility", "Network asset", "SOL pays transaction fees and can be delegated to validators.", ["sol-staking", "sol-fees"])],
      control: [fact("security", "Network security", "Delegated stake supports validator participation. Staking yield depends in part on validator uptime and commission.", ["sol-staking"])],
      tokenomics: [fact("inflation", "Inflation and staking", "The published long-run annual inflation target is 1.5%. Staking yield has a different basis.", ["sol-staking"]),
        gap("current_supply", "Current supply and issuance", "No recent supply or effective inflation observation is attached.")],
      fundamentals: [fact("fees", "Network fees", "Solana transaction costs include a base fee and can include a priority fee.", ["sol-fees"], { scope: "Solana mainnet" }),
        gap("activity", "Network activity", "No dated mainnet activity series is attached."),
        gap("issuer_revenue", "Issuer revenue", "Network fees have a separate basis from revenue earned by applications.", "not_applicable")],
    }),
  },
};

export function seedProfile(id) {
  const definition = Object.hasOwn(native, id) ? native[id] : null;
  if (definition) {
    const { name } = instruments.find(item => item.id === id);
    const { chain, classification, launchAt, officialLinks, evidence, sections } = definition;
    return { assetId: id, classification, evidence, sections,
      identity: { name, symbol: id, chain, native: true, address: null, launchAt, instrumentId: id, marketIds: [], officialLinks } };
  }
  const market = marketsByAsset.get(id);
  if (!market) return null;
  const { symbol, chain, token: address, explorer, venue, pool } = market;
  const instrumentId = symbol === tendies.id ? tendies.id : null;
  const name = instrumentId ? tendies.name : symbol === "PEPE" ? "Pepe" : symbol === "FARTCOIN" ? "Fartcoin" : symbol;
  const overview = [fact("market_context", "Covered market", symbol + " / " + market.quoteUnit + " on " + venue, ["curated-pool"], { scope: pool }),
    gap("origin", "Project origin and creator", "No accepted source establishes the project's origin or beneficial creator.")];
  const developments = [];
  const evidence = [source("curated-pool", market.network + " explorer", explorer + "/address/" + pool,
    "Terminal verified market registry and pool account", { sourceKind: "research" })];
  if (instrumentId) {
    const publishedAt = Date.parse("2026-12-22");
    evidence.push(source("tendies-kcex", "KCEX", "https://www.kcex.com/support/articles/43234799831806",
      "Listing schedule, Introduction and Contract Address", { sourceKind: "third_party_disclosure", publishedAt,
        retrievedAt: seedAcceptedAt - 1 }));
    overview.push(fact("meme_context", "Meme context", "KCEX identifies this contract as a Robinhood Chain memecoin named for WallStreetBets slang.", ["tendies-kcex"]));
    developments.push(fact("listing_notice", "KCEX listing announcement", "KCEX announced a TENDIES/USDT spot listing for this contract.",
      ["tendies-kcex"], { scope: "KCEX spot", periodEndAt: publishedAt }));
  }
  return {
    assetId: id, classification: "memecoin",
    identity: { name, symbol, chain, address, native: false, instrumentId, launchAt: null, marketIds: [market.id], officialLinks: [] },
    evidence,
    sections: sections({
      overview,
      control: [gap("authority", "Control and transfer restrictions", "Minting, pausing, transfer rules and upgrade controls have no accepted observation.")],
      tokenomics: [gap("total_supply", "Total supply", "Awaiting a finalized supply observation.", "unknown"),
        gap("circulating_supply", "Circulating supply", "Circulating supply requires an independently supported methodology.")],
      ownership: [gap("concentration", "Ownership and liquidity custody", "No accepted account concentration or custody evidence.")],
      ...(developments.length && { developments }),
    }),
  };
}

export const persistentAssetIds = [...Object.keys(native), ...marketsByAsset.keys()];
