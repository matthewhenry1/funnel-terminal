import { useEffect, useState } from "react";

type WalletEvent = "accountsChanged" | "chainChanged" | "disconnect";
type WalletProvider = {
  request: (args: { method: "eth_requestAccounts" | "eth_accounts" | "eth_chainId" }) => Promise<unknown>;
  on: (event: WalletEvent, listener: (...args: unknown[]) => void) => void;
  removeListener: (event: WalletEvent, listener: (...args: unknown[]) => void) => void;
};
type Wallet = { id: string; name: string; provider: WalletProvider };
type ActiveWallet = { wallet: Wallet; account: string | null; chainId: number | null };

function providerOf(value: unknown): WalletProvider | null {
  const candidate = value as Partial<WalletProvider> | null;
  return candidate && typeof candidate.request === "function" && typeof candidate.on === "function" &&
    typeof candidate.removeListener === "function" ? candidate as WalletProvider : null;
}

function addressOf(value: unknown) {
  const address = Array.isArray(value) ? value[0] : null;
  return typeof address === "string" && /^0x[0-9a-fA-F]{40}$/.test(address) ? address : null;
}

function chainOf(value: unknown) {
  if (typeof value !== "string" || !/^0x[0-9a-f]{1,13}$/i.test(value)) return null;
  return Number.parseInt(value, 16);
}

export function TradeWallet({ chainId }: { chainId: number }) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [picked, setPicked] = useState("");
  const [active, setActive] = useState<ActiveWallet | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = wallets.find(wallet => wallet.id === picked) ?? wallets[0];

  useEffect(() => {
    function announce(event: Event) {
      const detail = (event as CustomEvent).detail;
      const id = detail?.info?.uuid;
      const name = detail?.info?.name;
      const provider = providerOf(detail?.provider);
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || typeof name !== "string" || !provider) return;
      setWallets(current => current.some(wallet => wallet.id === id || (wallet.provider === provider && wallet.id !== "injected")) ? current
        : [...current.filter(wallet => wallet.provider !== provider), { id, name: name.slice(0, 48), provider }]);
    }
    window.addEventListener("eip6963:announceProvider", announce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const injected = providerOf((window as Window & { ethereum?: unknown }).ethereum);
    if (injected) setWallets(current => current.some(wallet => wallet.provider === injected) ? current
      : [...current, { id: "injected", name: "Browser wallet", provider: injected }]);
    return () => window.removeEventListener("eip6963:announceProvider", announce);
  }, []);

  const wallet = active?.wallet;
  useEffect(() => {
    if (!wallet) return;
    const { provider } = wallet;
    let listening = true;
    let accountChanged = false;
    let networkChanged = false;
    function account(value: unknown) {
      accountChanged = true;
      const address = addressOf(value);
      setActive(current => current && current.wallet === wallet ? address ? { ...current, account: address } : null : current);
      if (!address) setError("The wallet no longer shares an account.");
    }
    function network(value: unknown) {
      networkChanged = true;
      setActive(current => current && current.wallet === wallet ? { ...current, chainId: chainOf(value) } : current);
    }
    function disconnect() { setActive(null); setError("The wallet disconnected."); }
    provider.on("accountsChanged", account);
    provider.on("chainChanged", network);
    provider.on("disconnect", disconnect);
    // Reread after listeners attach to close the gap after the initial permission prompt.
    void provider.request({ method: "eth_accounts" }).then(value => {
      if (listening && !accountChanged) account(value);
    }).catch(() => {});
    void provider.request({ method: "eth_chainId" }).then(value => {
      if (listening && !networkChanged) network(value);
    }).catch(() => {});
    return () => {
      listening = false;
      provider.removeListener("accountsChanged", account);
      provider.removeListener("chainChanged", network);
      provider.removeListener("disconnect", disconnect);
    };
  }, [wallet]);

  async function connect() {
    if (connecting) return;
    setError(null);
    setConnecting(true);
    try {
      if (!selected) throw new Error("No Ethereum wallet was detected in this browser.");
      const account = addressOf(await selected.provider.request({ method: "eth_requestAccounts" }));
      if (!account) throw new Error("The wallet did not share an account.");
      const chainId = chainOf(await selected.provider.request({ method: "eth_chainId" }).catch(() => null));
      setActive({ wallet: selected, account, chainId });
    } catch (failure) {
      const rejected = (failure as { code?: number })?.code === 4001;
      setError(rejected ? "Wallet connection was declined."
        : selected ? "Could not read the wallet account." : "No Ethereum wallet was detected in this browser.");
    } finally {
      setConnecting(false);
    }
  }

  return <section className="trade-connection" aria-label="Wallet connection">
    {active ? <>
      <span className="trade-connection-account">
        <strong>{active.wallet.name} · Watch-only</strong>
        <code>{active.account}</code>
        <span className="muted">{active.chainId === chainId ? `Robinhood Chain · ${chainId}`
          : active.chainId === null ? "Network unavailable" : `Wallet chain ${active.chainId} · Robinhood Chain is ${chainId}`}</span>
      </span>
      <button type="button" onClick={() => { setActive(null); setError(null); }}>Disconnect wallet</button>
    </> : <>
      {wallets.length > 1 && <select aria-label="Ethereum wallet" disabled={connecting} value={selected?.id ?? ""}
        onChange={event => setPicked(event.currentTarget.value)}>
        {wallets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>}
      <button type="button" disabled={connecting} onClick={() => void connect()}>{connecting ? "Connecting…" : "Connect wallet"}</button>
    </>}
    {error && <p role="status" className="muted">{error}</p>}
  </section>;
}
