import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { siEthereum, siRobinhood, siSolana, siWalletconnect } from "simple-icons";
import { watchWalletChoices } from "./trade-wallets.js";
import type { WalletChoice, WalletNetwork, WalletSession, WalletSnapshot } from "./trade-wallets.js";
import { ethereumSepoliaChainId, inkChainId } from "../onchain/network-ids.js";
import "./wallet-picker.css";

type Network = WalletNetwork["chain"];
type Brand = "robinhood" | "kraken" | "coinbase" | "metamask" | "phantom";
type PairBrand = "robinhood" | "kraken";
type Screen = { kind: "pick" | "manage" | "phone" } | { kind: "brand"; brand: Brand } |
  { kind: "pair"; network: Network; chainId?: number; uri: string | null; brand?: PairBrand };
export type WalletConnection = WalletSnapshot & {
  wallet: WalletSession; network: Network; choiceId?: string; revision: number;
};
type BrowserWallet = {
  connection: WalletConnection | null;
  openWallet: (network?: Network, opener?: HTMLElement, chainId?: number) => void;
  switchNetwork: (chainId?: number) => Promise<void>;
};

const WalletContext = createContext<BrowserWallet | null>(null);
const brandOrder: Brand[] = ["robinhood", "coinbase", "metamask", "phantom", "kraken"];
const brands: Record<Brand, { name: string; rdns?: string; website: string }> = {
  kraken: { name: "Kraken Wallet", website: "https://www.kraken.com/wallet" },
  robinhood: { name: "Robinhood Wallet", rdns: "com.robinhood.wallet", website: "https://robinhood.com/us/en/support/articles/robinhood-wallet/" },
  coinbase: { name: "Coinbase Wallet", rdns: "com.coinbase.wallet", website: "https://wallet.coinbase.com/" },
  metamask: { name: "MetaMask", rdns: "io.metamask", website: "https://metamask.io/download/" },
  phantom: { name: "Phantom", rdns: "app.phantom", website: "https://phantom.com/download/" },
};
const networks: Record<Network, { label: string; configuration: WalletNetwork }> = {
  ethereum: { label: "Ethereum", configuration: { chain: "ethereum", chainId: 1 } },
  solana: { label: "Solana", configuration: { chain: "solana", cluster: "solana:mainnet" } },
};

type WalletPreference =
  | { kind: "browser"; network: Network; id: string; name: string; rdns?: string }
  | { kind: "relay"; network: Network; topic: string; chainId?: number };

const preferenceKey = "terminal-wallet-preference";

function storedWallet(): WalletPreference | null {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "null");
    if (saved?.network !== "ethereum" && saved?.network !== "solana") return null;
    if (saved.kind === "browser" && typeof saved.id === "string" && typeof saved.name === "string") return saved;
    if (saved.kind === "relay" && typeof saved.topic === "string" && /^[0-9a-f]{64}$/i.test(saved.topic)) return saved;
  } catch {
    // Storage may be blocked or the old preference may be invalid.
  }
  return null;
}

function rememberWallet(preference: WalletPreference | null) {
  try {
    if (preference) localStorage.setItem(preferenceKey, JSON.stringify(preference));
    else localStorage.removeItem(preferenceKey);
  } catch {
    // The active connection still works when storage is unavailable.
  }
}

function knownBrand(name: string, rdns?: string) {
  const announced = rdns && brandOrder.find(brand => rdns === brands[brand].rdns);
  if (announced) return announced;
  const lower = name.toLowerCase().trim();
  if (lower === "kraken wallet") return "kraken";
  if (/^robinhood(?: wallet)?$/.test(lower)) return "robinhood";
  if (/^(?:coinbase(?: wallet)?|base(?: app| account)?)$/.test(lower)) return "coinbase";
  if (/^metamask(?: wallet)?$/.test(lower)) return "metamask";
  if (/^phantom(?: wallet)?$/.test(lower)) return "phantom";
  return null;
}

function brandedChoices(choices: WalletChoice[], brand: Brand) {
  const matching = choices.filter(choice => knownBrand(choice.name, choice.rdns) === brand);
  // The same wallet may appear as an announced provider and again through window.ethereum.
  return (["ethereum", "solana"] as const).flatMap(network => {
    const available = matching.filter(choice => choice.chain === network);
    const choice = available.find(item => item.rdns && item.rdns === brands[brand].rdns) ?? available[0];
    return choice ? [choice] : [];
  });
}

export function walletDeclined(error: unknown) {
  const code = (error as { code?: number })?.code;
  return code === 4001 || code === 5000 || code === 5001;
}

export function useBrowserWallet() {
  const value = useContext(WalletContext);
  if (!value) throw new Error("Wallet provider is missing");
  return value;
}

function Glyph({ kind }: { kind: "wallet" | "close" | "back" | "next" | "copy" | "open" | "disconnect" }) {
  const paths = {
    wallet: "M3.5 6.1V4.9c0-.8.6-1.4 1.4-1.4h9.2M3.5 6.1h11.8c.7 0 1.2.5 1.2 1.2v.9M3.5 6.1v8c0 .8.6 1.4 1.4 1.4h10.4c.7 0 1.2-.5 1.2-1.2v-1.5M16.5 8.2h-3.6a2.3 2.3 0 0 0 0 4.6h3.6a1 1 0 0 0 1-1V9.2a1 1 0 0 0-1-1ZM13 10.5h.1",
    close: "m6 6 8 8m0-8-8 8",
    back: "M13 10H5.5m4-4-4 4 4 4",
    next: "m8 6 4 4-4 4",
    copy: "M7 6V4.7c0-.7.6-1.2 1.3-1.2h6.9c.7 0 1.3.5 1.3 1.2v7.1c0 .7-.6 1.2-1.3 1.2H14m-9.2-6h7.4c.7 0 1.3.5 1.3 1.2v7.1c0 .7-.6 1.2-1.3 1.2H4.8c-.7 0-1.3-.5-1.3-1.2V8.2c0-.7.6-1.2 1.3-1.2Z",
    open: "M8 5h7v7m0-7-8.5 8.5",
    disconnect: "M8 4.2H5.5c-.8 0-1.5.7-1.5 1.5v8.6c0 .8.7 1.5 1.5 1.5H8m.5-5.8h7m-3-3 3 3-3 3",
  };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"><path d={paths[kind]}/></svg>;
}

export { Glyph as WalletGlyph };

function WalletMark({ brand }: { brand: Brand | "relay" | null }) {
  const icon = brand === "robinhood" ? siRobinhood : brand === "relay" ? siWalletconnect : null;
  return <span className="wallet-mark" data-wallet-brand={brand ?? "generic"} aria-hidden="true">
    {brand === "kraken" ? <img src="/marks/kraken-wallet.png" alt="" width={156} height={156}/> :
      icon ? <svg viewBox="0 0 24 24" fill="currentColor"><path d={icon.path}/></svg> : brand === "coinbase" ?
      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.5 7.8 16.7 9a5.4 5.4 0 1 0 0 6l2.8 1.2a8.4 8.4 0 1 1 0-8.4Z"/></svg> : brand === "metamask" ?
      <svg viewBox="0 0 24 24"><path fill="#ef8829" d="M2 3.5 11 8h2l9-4.5-1.6 11.2-3.4 5.2L12 22l-5-2.1-3.4-5.2Z"/><path fill="#b65020" d="m2 3.5 1.6 11.2L7.2 12Zm20 0-1.6 11.2-3.6-2.7Z"/><path fill="#f9b875" d="m3.6 14.7 5.1-.3L12 17l3.3-2.6 5.1.3-3.4 5.2L12 22l-5-2.1Z"/><path fill="#39251d" d="m6.7 13.1 2.8.7-1.9 1.1Zm10.6 0-2.8.7 1.9 1.1ZM10 17.5h4L12 19Z"/></svg> : brand === "phantom" ?
      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M22 11c0-4.4-3.6-7.5-8-7.5-4 0-6.6 2-8.3 5.5-1.2 2.4-1.7 4.5-4 7.1-1.1 1.3-.4 3.7 1.7 3.7 1.4 0 2.6-.7 3.7-1.8.2 1.1 1 1.8 2.1 1.8 1.2 0 2.5-.8 3.4-1.9.3 1.1 1.2 1.8 2.5 1.8 3.9 0 6.9-4.4 6.9-8.7Zm-8.4.9a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Zm4.6 0a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Z"/></svg> : <Glyph kind="wallet"/>}
  </span>;
}

export function SupportedWalletMarks() {
  return <ul className="portfolio-wallet-marks" aria-label="Supported wallets">
    {brandOrder.map(brand => <li key={brand} title={brands[brand].name}>
      <span className="visually-hidden">{brands[brand].name}</span><WalletMark brand={brand}/>
    </li>)}
  </ul>;
}

function NetworkMark({ network }: { network: Network }) {
  return <svg className="wallet-network-mark" data-network={network} aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
    <path d={(network === "ethereum" ? siEthereum : siSolana).path}/>
  </svg>;
}

function displayAddress(account: string) {
  return `${account.slice(0, 6)}…${account.slice(-4)}`;
}

function isPhone() {
  return /iPhone|iPad|Android|iPod|Mobile/.test(navigator.userAgent);
}

function openInWallet(brand: Brand) {
  if (!isPhone() || location.protocol !== "https:") return null;
  const target = location.origin + location.pathname;
  if (brand === "metamask") return `https://link.metamask.io/dapp/${target.slice(8)}`;
  if (brand === "phantom") return `https://phantom.com/ul/browse/${encodeURIComponent(target)}?ref=${encodeURIComponent(location.origin)}`;
  return null;
}

function CopyControl({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState<"copied" | "error" | null>(null);
  return <div className="wallet-copy">
    <button type="button" className="wallet-secondary" onClick={() => {
      if (!navigator.clipboard) { setResult("error"); return; }
      void navigator.clipboard.writeText(value).then(() => setResult("copied"), () => setResult("error"));
    }}><Glyph kind="copy"/>{result === "copied" ? "Copied" : label}</button>
    <span className="visually-hidden" role="status">{result === "copied" ? `${label} copied.` : ""}</span>
    {result === "error" && <p className="wallet-message" role="status">Clipboard access is unavailable.</p>}
  </div>;
}

function PairCode({ state }: { state: Extract<Screen, { kind: "pair" }> }) {
  const [image, setImage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const uri = state.uri;
    if (!uri) return;
    let active = true;
    void import("qrcode").then(code => code.toDataURL(uri, { width: 224, margin: 2 }))
      .then(qr => { if (active) setImage(qr); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [state.uri]);
  return <div className="wallet-pairing">
    <p>{isPhone() ? "On another device, scan the code in " : "Scan the code in "}
      {state.brand ? brands[state.brand].name : "a WalletConnect-compatible wallet"} and approve the connection.</p>
    <div className="wallet-qr">
      {image ? <img src={image} alt="WalletConnect pairing QR code" width={224} height={224}/> :
        <span role="status">{failed ? "QR code unavailable" : "Preparing code…"}</span>}
    </div>
    {state.uri && <CopyControl value={state.uri} label="Copy pairing link"/>}
  </div>;
}

export function BrowserWalletProvider({ children }: { children: ReactNode }) {
  const [choices, setChoices] = useState<WalletChoice[]>([]);
  const [saved, setSaved] = useState(storedWallet);
  const [connection, setConnection] = useState<WalletConnection | null>(null);
  const [screen, setScreen] = useState<Screen | null>(null);
  const [preferred, setPreferred] = useState<Network | undefined>();
  const [preferredChainId, setPreferredChainId] = useState<number | undefined>();
  const [relay, setRelay] = useState<string | null | undefined>();
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const session = connection?.wallet;
  const isOpen = screen !== null;

  useEffect(() => watchWalletChoices(setChoices), []);
  useEffect(() => () => attempt.current?.abort(), []);
  useEffect(() => {
    if (!session) return;
    let active = true;
    let revision = 0;
    const refresh = (changed: boolean) => {
      const request = ++revision;
      if (changed) setConnection(current => current?.wallet === session ?
        { ...current, account: null, networkReady: false, activeChainId: undefined, revision: current.revision + 1 } : current);
      void session.snapshot().then(snapshot => {
        if (!active || request !== revision) return;
        setConnection(current => {
          if (current?.wallet !== session) return current;
          if (current.account === snapshot.account && current.networkReady === snapshot.networkReady && current.activeChainId === snapshot.activeChainId) return current;
          return { ...current, activeChainId: undefined, ...snapshot, revision: current.revision + 1 };
        });
      }).catch(() => {
        if (!active || request !== revision) return;
        setConnection(current => current?.wallet === session ?
          { ...current, account: null, networkReady: false, activeChainId: undefined, revision: current.revision + 1 } : current);
      });
    };
    const stop = session.onChange(() => refresh(true));
    refresh(false);
    return () => { active = false; stop(); };
  }, [session]);

  useEffect(() => {
    if ((!isOpen && saved?.kind !== "relay") || relay !== undefined) return;
    const controller = new AbortController();
    void fetch("/api/trade/onchain", { cache: "no-store", redirect: "error", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
      .then(response => response.ok ? response.json() : null).then(result => {
        const id = result?.walletConnectProjectId;
        if (!controller.signal.aborted) setRelay(typeof id === "string" && /^[0-9a-f]{32}$/i.test(id) ? id : null);
      }).catch(() => { if (!controller.signal.aborted) setRelay(null); });
    return () => controller.abort();
  }, [isOpen, relay, saved?.kind]);

  useEffect(() => {
    if (isOpen || session || !saved) return;
    const controller = new AbortController();
    const network = saved.network;
    async function restore() {
      if (!saved) return;
      let wallet: WalletSession;
      let choiceId: string | undefined;
      if (saved.kind === "browser") {
        const candidates = choices.filter(choice => choice.chain === network && choice.name === saved.name &&
          (!saved.rdns || choice.rdns === saved.rdns));
        const choice = candidates.find(item => item.id === saved.id) ??
          (candidates.length === 1 && (saved.rdns || network === "solana") ? candidates[0] : undefined);
        if (!choice) return;
        wallet = choice.resume();
        choiceId = choice.id;
      } else {
        if (!relay) return;
        const configuration = network === "ethereum" && (saved.chainId === ethereumSepoliaChainId || saved.chainId === inkChainId) ?
          { chain: "ethereum" as const, chainId: saved.chainId } : networks[network].configuration;
        wallet = await (await import("./trade-walletconnect.js")).connectWalletConnect(relay, configuration,
          () => {}, controller.signal, { resumeTopic: saved.topic });
      }
      const snapshot = await wallet.snapshot();
      if (!controller.signal.aborted && snapshot.account) {
        setConnection(current => current ?? { wallet, ...snapshot, network, choiceId, revision: 0 });
      }
    }
    void restore().catch(() => {});
    return () => controller.abort();
  }, [choices, isOpen, relay, saved, session]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (isOpen && !element.open) element.showModal();
    if (!isOpen && element.open) {
      element.close();
      origin.current?.focus({ preventScroll: true });
    }
  }, [isOpen]);

  const view = screen?.kind;
  useEffect(() => { if (view) title.current?.focus({ preventScroll: true }); }, [view]);

  function openWallet(network?: Network, opener?: HTMLElement, chainId?: number) {
    if (isOpen) return;
    origin.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (relay === null) setRelay(undefined);
    setPreferred(network);
    setPreferredChainId(chainId);
    setMessage(null);
    setScreen(connection?.account && (!network || connection.network === network) &&
      (chainId === undefined || connection.activeChainId === chainId) ? { kind: "manage" } : { kind: "pick" });
  }

  function cancelAttempt() {
    attempt.current?.abort();
    attempt.current = null;
    setWorking(false);
  }

  function close() {
    cancelAttempt();
    setScreen(null);
    setMessage(null);
  }

  function previous() {
    cancelAttempt();
    setMessage(null);
    if (screen?.kind === "pair") setScreen(pairReturnScreen(screen.brand));
    else setScreen({ kind: "pick" });
  }

  const joiningSepolia = preferred === "ethereum" && preferredChainId === ethereumSepoliaChainId;
  const networkTitle = (network: Network) => joiningSepolia && network === "ethereum" ? "Sepolia testnet" : networks[network].label;

  function pairReturnScreen(brand?: PairBrand): Screen {
    return brand === "kraken" ? { kind: "brand", brand } : brand ? { kind: "pick" } : { kind: "phone" };
  }

  async function connect(network: Network, choice?: WalletChoice, brand?: PairBrand, chainId?: number) {
    if (attempt.current || (!choice && !relay)) return;
    if (choice && connection?.account && connection.choiceId === choice.id) { setScreen({ kind: "manage" }); return; }
    const controller = new AbortController();
    attempt.current = controller;
    setMessage(null);
    setWorking(true);
    const pairingChain = chainId ?? (joiningSepolia ? ethereumSepoliaChainId : undefined);
    const pairing = { kind: "pair" as const, network, chainId: pairingChain, brand };
    if (!choice) setScreen({ ...pairing, uri: null });
    let wallet: WalletSession | undefined;
    try {
      const configuration: WalletNetwork = pairingChain !== undefined && network === "ethereum" ?
        { chain: "ethereum", chainId: pairingChain } : networks[network].configuration;
      wallet = choice ? await choice.connect(configuration) :
        await (await import("./trade-walletconnect.js")).connectWalletConnect(relay!, configuration,
          uri => { if (!controller.signal.aborted) setScreen({ ...pairing, uri }); },
          controller.signal, { exclude: connection?.wallet.pairingId, fresh: Boolean(brand) });
      const snapshot = await wallet.snapshot();
      if (controller.signal.aborted) {
        if (wallet.pairingId) void wallet.disconnect().catch(() => {});
        return;
      }
      if (!snapshot.account) throw new Error("No wallet account");
      if (connection && (!wallet.pairingId || connection.wallet.pairingId !== wallet.pairingId)) {
        void connection.wallet.disconnect().catch(() => {});
      }
      const preference: WalletPreference | null = choice ?
        { kind: "browser", network, id: choice.id, name: choice.name, rdns: choice.rdns } :
        wallet.pairingId ? { kind: "relay", network, topic: wallet.pairingId, chainId: snapshot.activeChainId } : null;
      rememberWallet(preference);
      setSaved(preference);
      setConnection({ wallet, ...snapshot, network, choiceId: choice?.id, revision: 0 });
      setScreen(null);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (wallet?.pairingId) void wallet.disconnect().catch(() => {});
        setMessage(walletDeclined(error) ? "Connection declined. You can try again." : "Couldn’t connect this wallet. Try again or choose another wallet.");
        if (!choice) setScreen(pairReturnScreen(brand));
      }
    } finally {
      if (attempt.current === controller) { attempt.current = null; setWorking(false); }
    }
  }

  async function switchNetwork(chainId?: number) {
    const wallet = connection?.wallet;
    if (!wallet?.switchNetwork) return;
    await wallet.switchNetwork(chainId);
    const snapshot = await wallet.snapshot();
    setConnection(current => current?.wallet === wallet ? { ...current, ...snapshot, revision: current.revision + 1 } : current);
  }

  function disconnect() {
    rememberWallet(null);
    setSaved(null);
    if (connection) void connection.wallet.disconnect().catch(() => {});
    setConnection(null);
    close();
  }

  const visibleChoices = joiningSepolia ? choices.filter(choice => choice.chain === "ethereum") : choices;
  const matching = (brand: Brand) => brandedChoices(visibleChoices, brand);
  const displayedBrands = [...brandOrder].sort((a, b) => Number(matching(b).length > 0) - Number(matching(a).length > 0));
  const unlisted = visibleChoices.filter(choice => !knownBrand(choice.name, choice.rdns));
  const details = screen?.kind === "brand" ? brands[screen.brand] : null;
  const walletLink = screen?.kind === "brand" && !joiningSepolia ? openInWallet(screen.brand) : null;
  const manage = screen?.kind === "manage" && connection;
  const heading = manage ? "Wallet" : screen?.kind === "pair" ? "Scan with your wallet" :
    screen?.kind === "phone" ? "Connect a phone wallet" : details?.name ?? "Connect a wallet";
  const showsBack = screen?.kind === "phone" || screen?.kind === "pair" || screen?.kind === "brand";
  const connectionLabel = connection?.account ? connection.wallet.name : undefined;

  function selectBrand(brand: Brand) {
    const available = matching(brand);
    const preferredChoices = preferred ? available.filter(choice => choice.chain === preferred) : [];
    const direct = preferredChoices.length === 1 ? preferredChoices[0] : available.length === 1 ? available[0] : null;
    if (direct && (!preferred || direct.chain === preferred)) { void connect(direct.chain, direct); return; }
    if (!available.length && brand === "robinhood" && relay && !isPhone() && preferred !== "solana" && !joiningSepolia) { void connect("ethereum", undefined, brand); return; }
    setMessage(null);
    setScreen({ kind: "brand", brand });
  }

  return <WalletContext.Provider value={{ connection, openWallet, switchNetwork }}>
    {children}
    <dialog ref={dialog} className="wallet-dialog" data-manage={Boolean(manage) || undefined} aria-labelledby="wallet-dialog-title" onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      {isOpen && <div className="wallet-dialog-body">
        <header className="wallet-dialog-header">
          {showsBack && <button type="button" className="wallet-icon-button" aria-label={screen.kind === "pair" ? "Cancel pairing" : "Back to wallets"} onClick={previous}><Glyph kind="back"/></button>}
          <div><h2 id="wallet-dialog-title" ref={title} tabIndex={-1}>{heading}</h2>
            {screen.kind === "pick" && <p>{joiningSepolia ? "Sepolia testnet" : "Ethereum and Solana"}</p>}
            {screen.kind === "pair" && <p>{screen.chainId === inkChainId ? "Ink" : networkTitle(screen.network)} · WalletConnect</p>}
          </div>
          <button type="button" className="wallet-icon-button wallet-close" aria-label="Close wallet dialog" onClick={close}><Glyph kind="close"/></button>
        </header>
        <div className="wallet-dialog-content" aria-busy={working && screen.kind !== "pair"}>
          {screen.kind === "pick" && <>
            <div className="wallet-list">
              {displayedBrands.map(brand => {
                const available = matching(brand);
                const availability = available.length ? (Object.keys(networks) as Network[]).filter(network => available.some(choice => choice.chain === network)) : [];
                const path = availability.length ? availability.map(networkTitle).join(" · ") :
                  brand === "robinhood" ? "Mobile wallet · Ethereum" : brand === "coinbase" ? "Formerly Base App" :
                  brand === "kraken" ? "Mobile wallet · Ink, Ethereum and Solana" : "Browser extension or mobile app";
                return <button type="button" key={brand} className="wallet-option" disabled={working} onClick={() => selectBrand(brand)}>
                  <WalletMark brand={brand}/><span className="wallet-option-label"><strong>{brands[brand].name}</strong><small>{path}</small></span>
                  {availability.length > 0 && <span className="wallet-ready">Detected</span>}<Glyph kind="next"/>
                </button>;
              })}
              {unlisted.map(choice => <button type="button" className="wallet-option" key={choice.id} disabled={working} onClick={() => void connect(choice.chain, choice)}>
                <WalletMark brand={null}/><span className="wallet-option-label"><strong>{choice.name}</strong><small>{networkTitle(choice.chain)}</small></span>
                <span className="wallet-ready">Detected</span><Glyph kind="next"/>
              </button>)}
            </div>
            <button type="button" className="wallet-option wallet-phone" disabled={working || !relay} onClick={() => {
              setMessage(null);
              setScreen({ kind: "phone" });
            }}><WalletMark brand="relay"/><span className="wallet-option-label"><strong>Scan with phone</strong>
              <small>{relay ? "WalletConnect" : relay === undefined ? "Checking availability…" : "QR pairing unavailable"}</small>
            </span><Glyph kind="next"/></button>
          </>}
          {screen.kind === "brand" && details && <>
            <div className="wallet-brand-intro"><WalletMark brand={screen.brand}/><p>Choose how to connect {details.name}.</p></div>
            <div className="wallet-list">
              {matching(screen.brand).map(choice => <button type="button" className="wallet-option" key={choice.id} disabled={working}
                onClick={() => void connect(choice.chain, choice)}><NetworkMark network={choice.chain}/>
                <span className="wallet-option-label"><strong>{networkTitle(choice.chain)}</strong><small>{choice.name}</small></span><Glyph kind="next"/>
              </button>)}
              {screen.brand === "robinhood" && relay && !joiningSepolia && <button type="button" className="wallet-option" disabled={working}
                onClick={() => void connect("ethereum", undefined, "robinhood")}><WalletMark brand="relay"/>
                <span className="wallet-option-label"><strong>WalletConnect QR</strong><small>{isPhone() ? "Scan from another device · Ethereum" : "Ethereum"}</small></span><Glyph kind="next"/>
              </button>}
              {screen.brand === "kraken" && <>
                {preferred !== "solana" && !joiningSepolia && <button type="button" className="wallet-option" disabled={working || !relay}
                  onClick={() => void connect("ethereum", undefined, "kraken", inkChainId)}><WalletMark brand="relay"/>
                  <span className="wallet-option-label"><strong>Ink</strong><small>WalletConnect QR · Read-only</small></span><Glyph kind="next"/>
                </button>}
                {(joiningSepolia ? ["ethereum"] as const : preferred ? [preferred] : ["ethereum", "solana"] as const).map(network =>
                  <button type="button" className="wallet-option" key={network} disabled={working || !relay}
                    onClick={() => void connect(network, undefined, "kraken")}><WalletMark brand="relay"/>
                    <span className="wallet-option-label"><strong>{networkTitle(network)}</strong><small>WalletConnect QR</small></span><Glyph kind="next"/>
                  </button>)}
                {!relay && <p className="wallet-message" role="status">{relay === undefined ? "Checking availability…" : "QR pairing unavailable."}</p>}
              </>}
              {walletLink && <a href={walletLink} className="wallet-option"><WalletMark brand={screen.brand}/>
                <span className="wallet-option-label"><strong>Open in {details.name}</strong><small>Continue in the wallet browser</small></span><Glyph kind="open"/>
              </a>}
            </div>
            <a href={details.website} className="wallet-link" target="_blank" rel="noopener noreferrer">Get {details.name}<Glyph kind="open"/></a>
          </>}
          {screen.kind === "phone" && <div className="wallet-list">
            {((joiningSepolia ? ["ethereum"] : preferred === "solana" ? ["solana", "ethereum"] : ["ethereum", "solana"]) as Network[]).map(network =>
              <button className="wallet-option" type="button" key={network} disabled={working || !relay} onClick={() => void connect(network)}>
                <NetworkMark network={network}/><span className="wallet-option-label"><strong>{networkTitle(network)}</strong><small>Show pairing QR code</small></span><Glyph kind="next"/>
              </button>)}
          </div>}
          {screen.kind === "pair" && <PairCode state={screen}/>}
          {manage && <>
            <div className="wallet-account-card"><WalletMark brand={knownBrand(manage.wallet.name)}/>
              <div><strong>{connectionLabel ?? manage.wallet.name}</strong>
                <span className="wallet-account-network"><NetworkMark network={manage.network}/>
                  {manage.activeChainId === ethereumSepoliaChainId ? "Sepolia testnet" : manage.activeChainId === inkChainId ? "Ink" : manage.networkReady ? networks[manage.network].label : "Switch network in your wallet"}</span></div>
              {manage.account && <div className="wallet-address-row">
                <code title={manage.account}>{displayAddress(manage.account)}</code>
                <CopyControl key={manage.account} value={manage.account} label="Copy address"/>
              </div>}
            </div>
            <div className="wallet-account-actions">
              <button type="button" className="wallet-secondary" onClick={() => { setMessage(null); setScreen({ kind: "pick" }); }}><Glyph kind="wallet"/>Switch wallet</button>
              <button type="button" className="wallet-secondary wallet-disconnect" onClick={disconnect}><Glyph kind="disconnect"/>Disconnect</button>
            </div>
          </>}
          {working && screen.kind !== "pair" && <p className="wallet-message" role="status">Approve the connection in your wallet…</p>}
          {message && <p className="wallet-message" role="status">{message}</p>}
        </div>
      </div>}
    </dialog>
  </WalletContext.Provider>;
}

export function HeaderWalletButton() {
  const { connection, openWallet } = useBrowserWallet();
  const account = connection?.account;
  const sepolia = connection?.activeChainId === ethereumSepoliaChainId;
  return <button type="button" className="header-wallet" data-connected={account ? "true" : "false"} aria-haspopup="dialog"
    aria-label={account ? `Wallet connected: ${connection.wallet.name}, ${displayAddress(account)}${sepolia ? ", Sepolia testnet" : ""}` : "Connect wallet"}
    onClick={event => openWallet(undefined, event.currentTarget)}>
    {account ? <><WalletMark brand={knownBrand(connection.wallet.name)}/><span>{sepolia ? "Sepolia" : displayAddress(account)}</span></> : <><Glyph kind="wallet"/><span>Connect</span></>}
  </button>;
}
