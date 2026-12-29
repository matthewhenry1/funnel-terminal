import { useEffect, useState } from "react";
import { ActivityPanel, OrderBook, type BookLevel } from "./ActivityPanel.js";
import { applyBookDiff, unpackBookDiff } from "../market/hyperliquid-book.js";
import { normalizeBook } from "../market/hyperliquid-perpetuals.js";

type Snapshot = { bid: number; ask: number; observedAt: number; bids?: BookLevel[]; asks?: BookLevel[] };
type Update = { market: string; snapshot: Snapshot };
const stamp = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" });

export function LiveOrderBook({ market, retained, active }: { market: string; retained: Snapshot | null; active: boolean }) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [stream, setStream] = useState("Connecting");
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!active) return;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let failures = 0;
    let connectedAt = 0;
    let lastMessageAt = 0;
    let lastPingAt = 0;
    let incremental = false;
    if (market === "BTC") {
      try {
        new DecompressionStream("deflate-raw");
        incremental = true;
      } catch { /* Older browsers can use full snapshots. */ }
    }

    function open() {
      if (document.hidden) return;
      setStream("Connecting");
      const client = new WebSocket("wss://api.hyperliquid.xyz/ws");
      connectedAt = Date.now();
      lastMessageAt = connectedAt;
      lastPingAt = connectedAt;
      socket = client;
      const subscription = incremental ? { type: "l2", c: market } : { type: "l2Book", coin: market };
      let book: Snapshot | null = null;
      let frames = Promise.resolve();
      client.addEventListener("open", () => {
        if (socket !== client) return;
        client.send(JSON.stringify({ method: "subscribe", subscription }));
      });
      client.addEventListener("message", event => {
        if (socket !== client || typeof event.data !== "string") return;
        const raw = event.data;
        lastMessageAt = Date.now();
        frames = frames.then(async () => {
          if (socket !== client) return;
          const message = JSON.parse(raw);
          if (message.channel === "error" && incremental) {
            incremental = false;
            client.close();
            return;
          }
          let snapshot;
          if (message.channel === "l2" && incremental) {
            const data = message.data;
            if (data?.s) snapshot = normalizeBook(data.s, market, Date.now(), 2000);
            else if (book) {
              const diff = data?.u ?? await unpackBookDiff(data?.c);
              snapshot = applyBookDiff(book, diff, market, Date.now());
            }
            if (!snapshot?.bids?.length || !snapshot.asks?.length) {
              // A rejected diff breaks the sequence. Start again from a new snapshot.
              client.close();
              return;
            }
            book = snapshot;
          } else if (message.channel === "l2Book" && !incremental) {
            snapshot = normalizeBook(message.data, market, Date.now(), 2000);
          }
          if (socket !== client || !snapshot?.bids?.length || !snapshot.asks?.length ||
              Date.now() - snapshot.observedAt > 15_000) return;
          failures = 0;
          setNow(Date.now());
          setStream("Live");
          setUpdate(previous => previous?.market === market && previous.snapshot.observedAt > snapshot.observedAt ?
            previous : { market, snapshot });
        }).catch(() => {
          if (socket === client && incremental) client.close();
        });
      });
      client.addEventListener("error", () => { if (socket === client) client.close(); });
      client.addEventListener("close", () => {
        if (socket !== client) return;
        socket = null;
        setStream("Reconnecting");
        if (!document.hidden) retry = window.setTimeout(open, Math.min(30_000, 1000 * 2 ** failures++));
      });
    }

    function stop() {
      window.clearTimeout(retry);
      const client = socket;
      socket = null;
      client?.close();
    }

    function visibilityChanged() {
      if (document.hidden) { stop(); setStream("Paused"); }
      else open();
    }

    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (!socket) return;
      if ((socket.readyState === WebSocket.CONNECTING && time - connectedAt > 10_000) || time - lastMessageAt > 45_000) {
        socket.close();
      } else if (socket.readyState === WebSocket.OPEN && time - lastPingAt > 20_000) {
        socket.send(JSON.stringify({ method: "ping" }));
        lastPingAt = time;
      }
    }, 1000);
    visibilityChanged();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.clearInterval(timer);
      stop();
    };
  }, [active, market]);

  const streamed = update?.market === market ? update.snapshot : null;
  const recent = streamed && (!retained || streamed.observedAt >= retained.observedAt) ? streamed : retained;
  const snapshot = recent?.bids?.length && recent.asks?.length ? recent : null;
  const live = active && stream === "Live" && snapshot === streamed && streamed && now - streamed.observedAt <= 15_000;
  const status = live ? "Live" : stream === "Live" ? "Updates delayed" : stream;
  return <ActivityPanel title="Order book" status={`Hyperliquid · ${market} · ${status}${snapshot ?
    ` · ${live ? "" : "Last known "}${stamp.format(snapshot.observedAt)}` : ""}`}>
    {snapshot?.bids && snapshot.asks ? <OrderBook bids={snapshot.bids} asks={snapshot.asks} priceUnit="USD" sizeUnit={market === "BTC" ? "BTC" : "units"}/> :
      <p className="muted" role="status">Waiting for depth…</p>}
  </ActivityPanel>;
}
