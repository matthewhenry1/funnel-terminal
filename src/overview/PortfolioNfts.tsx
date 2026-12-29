import { useEffect, useState } from "react";
import type { queryNftHoldings } from "../onchain/portfolio-nfts.js";
import { ChoiceDialog } from "./ChoiceDialog.js";
import { Skeleton } from "./Skeleton.js";

type Snapshot = Awaited<ReturnType<typeof queryNftHoldings>>;
type Item = Snapshot["items"][number];
type Page = Snapshot["pages"][number];
const number = new Intl.NumberFormat();
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });

function mergePages(previous: Snapshot, incoming: Snapshot): Snapshot {
  if (!incoming.pages.length) return { ...previous, status: "partial" };
  const pages = previous.pages.map(page => {
    const update = incoming.pages.find(candidate => candidate.standard === page.standard);
    if (!update || update.status === "unavailable") return page;
    return update;
  });
  const items = [...new Map([...previous.items, ...incoming.items].map(item =>
    [`${item.standard}:${item.contract}:${item.tokenId}`, item])).values()];
  return {
    ...incoming, items, pages, observation: incoming.observation ?? previous.observation,
    status: incoming.status === "observed" && previous.status === "observed" ? "observed" : "partial",
  };
}

function Artwork({ image, className, label, decorative = false }: {
  image: Item["preview"]; className: string; label: string; decorative?: boolean;
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  return <span className={className} aria-hidden={decorative || !image || image.imageUrl === failedSource || undefined}>
    {image && image.imageUrl !== failedSource ? <img src={image.imageUrl} alt={decorative ? "" : image.imageAlt ?? label}
      loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedSource(image.imageUrl)}/> :
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.4">
        <path d="m3.5 7 8.5-4 8.5 4v10l-8.5 4-8.5-4V7Z"/><path d="m3.5 7 8.5 4 8.5-4M12 11v10"/>
      </svg>}
  </span>;
}

function Collection({ items }: { items: Item[] }) {
  const first = items[0];
  const image = items.find(item => item.preview)?.preview ?? null;
  const label = items.find(item => item.collection)?.collection ?? first.contract.slice(0, 6) + "…" + first.contract.slice(-4);
  return <ChoiceDialog title={label} triggerClassName="nft-collection" triggerLabel={<>
    <Artwork image={image} className="nft-preview" label={label} decorative/>
    <span className="nft-collection-name"><strong>{label}</strong>
      <small>{number.format(items.length)} {items.length === 1 ? "item" : "items"} · Ethereum</small>
    </span>
    <span className="portfolio-chevron" aria-hidden="true">›</span>
  </>}>{() => <div className="choice-scroll nft-detail">
    {image && <Artwork image={image} className="nft-detail-preview" label={label}/>}
    <ul className="nft-items">
      {items.map(item => <li key={item.standard + ":" + item.tokenId}>
        <a className="portfolio-anchor" href={item.sourceUrl} target="_blank" rel="noreferrer">
          {item.preview?.imageAlt ?? "#" + item.tokenId} ↗
        </a>
        <small>{number.format(BigInt(item.quantity))} owned · {item.standard.toUpperCase().replace("ERC", "ERC-")}</small>
      </li>)}
    </ul>
  </div>}</ChoiceDialog>;
}

export function PortfolioNfts({ account, network }: { account: string; network: "ethereum" | "solana" }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [filter, setFilter] = useState("");
  const [request, setRequest] = useState<{ page?: Page }>({});
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ network, account, scope: "nfts" });
    if (request.page?.cursor) {
      query.set("standard", request.page.standard);
      query.set("cursor", request.page.cursor);
    }
    async function load() {
      try {
        const response = await fetch("/api/portfolio?" + query, {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16_000)]),
        });
        if (!response.ok) throw new Error("NFT request failed");
        const next: Snapshot = await response.json();
        if (next.network !== network || next.account !== account || !Array.isArray(next.items) || !Array.isArray(next.pages)) {
          throw new Error("Invalid NFT response");
        }
        if (controller.signal.aborted) return;
        if (next.status === "unavailable") throw new Error("NFT index unavailable");
        setSnapshot(previous => request.page && previous ? mergePages(previous, next) : next);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [account, network, request]);

  function read(page?: Page) {
    setError(false);
    setLoading(true);
    setRequest({ page });
  }

  const collections = new Map<string, Item[]>();
  for (const item of snapshot?.items ?? []) {
    const items = collections.get(item.contract);
    if (items) items.push(item);
    else collections.set(item.contract, [item]);
  }
  const needle = filter.trim().toLowerCase();
  const visible = [...collections.values()].filter(items => !needle || items.some(item =>
    (item.collection ?? "").toLowerCase().includes(needle) || item.contract.includes(needle) || item.tokenId.includes(needle)))
    .sort(([a], [b]) => Number(a.collection === null) - Number(b.collection === null) ||
      (a.collection ?? a.contract).localeCompare(b.collection ?? b.contract));
  const next = snapshot?.pages.find(page => page.cursor);
  const unsupported = network !== "ethereum" || snapshot?.status === "unsupported";
  const status = unsupported ? "NFT coverage is available for Ethereum wallets." :
    error ? snapshot?.items.length ? "Couldn’t refresh NFTs. Showing the last verified results." : "NFT holdings are temporarily unavailable." :
      !loading && (snapshot?.status === "partial" ? "Some NFT holdings couldn’t be verified." :
        snapshot?.items.length === 0 ? "No NFTs found on Ethereum." : null);
  return <>
    {!unsupported && <div className="nft-toolbar">
      <span>{snapshot?.items.length ? `${number.format(snapshot.items.length)} items · ${number.format(collections.size)} collections` : "Ethereum"}</span>
      <div className="nft-toolbar-actions">
        {snapshot && snapshot.items.length > 0 && <label className="nft-filter glass-control">
          <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="8.2" cy="8.2" r="4.9"/><path d="m12 12 4 4" strokeLinecap="round"/>
          </svg>
          <input type="search" aria-label="Search NFT holdings" placeholder="Find a collection" value={filter}
            onChange={event => setFilter(event.currentTarget.value)}/>
        </label>}
        <button className="glass-control portfolio-refresh" type="button" onClick={() => read()} aria-label="Refresh NFTs"
          title="Refresh NFTs" disabled={loading}>↻</button>
      </div>
    </div>}
    {status && <p className="portfolio-status" role="status">{status}</p>}
    {!unsupported && loading && !snapshot && <div className="nft-collections">
      <Skeleton label="Checking NFT ownership" className="nft-skeleton">
        <span className="skeleton-mark"/><span className="skeleton-mark"/>
      </Skeleton>
    </div>}
    {loading && snapshot && <span className="visually-hidden" role="status">Checking NFT ownership</span>}
    {visible.length > 0 && <div className="nft-collections">{visible.map(items =>
      <Collection key={items[0].contract} items={items}/>)}</div>}
    {needle && visible.length === 0 && Boolean(snapshot?.items.length) && <p className="portfolio-status">No matching collections.</p>}
    {!needle && next && <button type="button" className="glass-control nft-more" onClick={() => read(next)} disabled={loading}>Load more NFTs</button>}
    {!unsupported && <footer className="portfolio-caption">
      <span><a href="https://routescan.io/" target="_blank" rel="noreferrer">Routescan discovery</a>
        {snapshot?.observation && <> · <a href={snapshot.observation.sourceUrl} target="_blank" rel="noreferrer">Finalized Ethereum ownership</a></>}</span>
      {snapshot && <span>Checked {time.format(snapshot.retrievedAt)}</span>}
    </footer>}
  </>;
}
