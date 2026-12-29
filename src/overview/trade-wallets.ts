import { getWallets } from "@wallet-standard/app";
import { ethereumSepoliaChainId } from "../onchain/network-ids.js";

type EvmEvent = "accountsChanged" | "chainChanged" | "disconnect";
type EvmProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on: (event: EvmEvent, listener: (...args: unknown[]) => void) => void;
  removeListener: (event: EvmEvent, listener: (...args: unknown[]) => void) => void;
};
type StandardWallet = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
type StandardAccount = StandardWallet["accounts"][number];
type SolanaChain = "solana:mainnet" | "solana:devnet" | "solana:testnet";

export type WalletNetwork = { chain: "ethereum"; chainId: number } | { chain: "solana"; cluster: SolanaChain };
export type WalletTransaction = { kind: "evm"; chainId: number; from: string; to: string; data: string; value: string }
  | { kind: "solana"; account: string; serializedTransaction: string; encoding: "base64"; blockhash: string; lastValidBlockHeight: number };
export type WalletSnapshot = { account: string | null; networkReady: boolean; activeChainId?: number };
export type WalletSession = {
  name: string;
  pairingId?: string;
  snapshot: () => Promise<WalletSnapshot>;
  onChange: (changed: () => void) => () => void;
  send: (transaction: WalletTransaction, expectedAccount: string) => Promise<string>;
  disconnect: () => Promise<void>;
  switchNetwork?: (chainId?: number) => Promise<void>;
};

export type WalletChoice = {
  id: string; name: string; rdns?: string; chain: WalletNetwork["chain"];
  connect: (network: WalletNetwork) => Promise<WalletSession>;
  resume: () => WalletSession;
};

const hexAddress = /^0x[0-9a-f]{40}$/i;
const evmHash = /^0x[0-9a-f]{64}$/i;
const solAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const solSignature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const base58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function encodeSignature(bytes: Uint8Array) {
  if (bytes.length !== 64) throw new Error("Unexpected signature length");
  let value = 0n;
  let encoded = "";
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  while (value) {
    encoded = base58[Number(value % 58n)] + encoded;
    value /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    encoded = "1" + encoded;
  }
  return encoded;
}

export function sameWalletAccount(network: WalletNetwork, left: string | null, right: string | null) {
  return network.chain === "ethereum" ? left?.toLowerCase() === right?.toLowerCase() : left === right;
}

function providerOf(value: unknown) {
  const candidate = value as Partial<EvmProvider> | null;
  return candidate && typeof candidate.request === "function" && typeof candidate.on === "function" &&
    typeof candidate.removeListener === "function" ? candidate as EvmProvider : null;
}

function evmSession(provider: EvmProvider, name: string): WalletSession {
  const events: EvmEvent[] = ["accountsChanged", "chainChanged", "disconnect"];
  async function snapshot(): Promise<WalletSnapshot> {
    const [addresses, current] = await Promise.all([
      provider.request({ method: "eth_accounts" }),
      provider.request({ method: "eth_chainId" }),
    ]);
    const address = Array.isArray(addresses) ? addresses[0] : null;
    const activeChainId = typeof current === "string" && /^0x[0-9a-f]+$/i.test(current) ? Number.parseInt(current, 16) : undefined;
    return { account: typeof address === "string" && hexAddress.test(address) ? address : null,
      networkReady: activeChainId === 1, activeChainId };
  }
  return {
    name, snapshot,
    onChange(changed) {
      for (const event of events) provider.on(event, changed);
      return () => { for (const event of events) provider.removeListener(event, changed); };
    },
    async switchNetwork(chainId = 1) {
      if (chainId !== 1 && chainId !== ethereumSepoliaChainId) throw new Error("Unsupported Ethereum network.");
      const chain = `0x${chainId.toString(16)}`;
      const request = { method: "wallet_switchEthereumChain", params: [{ chainId: chain }] };
      try {
        await provider.request(request);
      } catch (error) {
        if (chainId !== ethereumSepoliaChainId || (error as { code?: number })?.code !== 4902) throw error;
        await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: chain, chainName: "Sepolia",
          nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"], blockExplorerUrls: ["https://sepolia.etherscan.io"],
        }] });
        await provider.request(request);
      }
    },
    async disconnect() {},
    async send(transaction, expectedAccount) {
      const current = await snapshot();
      if (transaction.kind !== "evm" || (transaction.chainId !== 1 && transaction.chainId !== ethereumSepoliaChainId) ||
          !current.account || current.activeChainId !== transaction.chainId ||
          !sameWalletAccount({ chain: "ethereum", chainId: transaction.chainId }, current.account, expectedAccount) ||
          transaction.from.toLowerCase() !== expectedAccount.toLowerCase()) throw new Error("Wallet account or network changed. Refresh the quote.");
      const { from, to, data, value, chainId } = transaction;
      const id = await provider.request({ method: "eth_sendTransaction", params: [{ from, to, data, value, chainId: `0x${chainId.toString(16)}` }] });
      if (typeof id !== "string" || !evmHash.test(id)) throw new Error("The wallet did not return a transaction ID.");
      return id.toLowerCase();
    },
  };
}

const solanaSend = "solana:signAndSendTransaction";
type StandardConnect = { connect: () => Promise<{ accounts: readonly StandardAccount[] }> };
type StandardEvents = { on: (event: "change", changed: () => void) => () => void };
type StandardSend = {
  supportedTransactionVersions: readonly ("legacy" | number)[];
  signAndSendTransaction: (input: { account: StandardAccount; chain: SolanaChain; transaction: Uint8Array }) =>
    Promise<readonly { signature: Uint8Array }[]>;
};

function solanaSession(wallet: StandardWallet, cluster: SolanaChain, initialAccounts: readonly StandardAccount[]): WalletSession {
  const events = wallet.features["standard:events"] as StandardEvents;
  const feature = wallet.features[solanaSend] as StandardSend;
  function eligible(accounts: readonly StandardAccount[]) {
    return accounts.find(account => solAddress.test(account.address) && account.chains.includes(cluster) &&
      account.features.includes(solanaSend));
  }
  const preferred = eligible(initialAccounts)?.address;
  function findAccount() {
    const eligibleAccounts = wallet.accounts.filter(account => account.chains.includes(cluster) && account.features.includes(solanaSend));
    return eligibleAccounts.find(account => account.address === preferred) ?? eligible(eligibleAccounts);
  }
  return {
    name: wallet.name,
    async snapshot() { return { account: findAccount()?.address ?? null, networkReady: Boolean(findAccount()) }; },
    onChange(changed) { return events.on("change", changed); },
    async disconnect() { await (wallet.features["standard:disconnect"] as { disconnect?: () => Promise<void> } | undefined)?.disconnect?.(); },
    async send(transaction, expectedAccount) {
      const account = findAccount();
      if (transaction.kind !== "solana" || !account || account.address !== expectedAccount || expectedAccount !== transaction.account) {
        throw new Error("Wallet account or network changed. Refresh the quote.");
      }
      const bytes = Uint8Array.from(atob(transaction.serializedTransaction), value => value.charCodeAt(0));
      // Wallet Standard advertises supported Solana message versions. The leading
      // compact array length counts 64-byte signatures before the message.
      let count = 0;
      let position = 0;
      while (position < 3 && position < bytes.length) {
        const byte = bytes[position];
        count += (byte & 0x7f) << (position * 7);
        position += 1;
        if (!(byte & 0x80)) break;
      }
      const prefix = bytes[position + count * 64];
      const version = prefix === undefined ? null : prefix & 0x80 ? prefix & 0x7f : "legacy";
      if (version === null || !feature.supportedTransactionVersions?.includes(version)) throw new Error("This wallet cannot sign the prepared Solana transaction version.");
      const [result] = await feature.signAndSendTransaction({ account, chain: cluster, transaction: bytes });
      if (!result?.signature) throw new Error("The wallet did not return a transaction ID.");
      return encodeSignature(new Uint8Array(result.signature));
    },
  };
}

export function watchWalletChoices(update: (choices: WalletChoice[]) => void) {
  const providerChoices = new Map<EvmProvider, Pick<WalletChoice, "id" | "name" | "rdns">>();
  const solanaIds = new WeakMap<StandardWallet, number>();
  let nextSolanaId = 0;
  const registry = getWallets();
  function publish() {
    const evm: WalletChoice[] = [...providerChoices].map(([provider, wallet]) => ({
      ...wallet, chain: "ethereum",
      resume: () => evmSession(provider, wallet.name),
      async connect(network) {
        if (network.chain !== "ethereum") throw new Error("Select an Ethereum wallet.");
        await provider.request({ method: "eth_requestAccounts" });
        return evmSession(provider, wallet.name);
      },
    }));
    const solana: WalletChoice[] = registry.get().flatMap(wallet => {
      const connect = wallet.features["standard:connect"] as StandardConnect | undefined;
      const events = wallet.features["standard:events"] as StandardEvents | undefined;
      const send = wallet.features[solanaSend] as StandardSend | undefined;
      if (!wallet.chains.includes("solana:mainnet") || !connect?.connect || !events?.on || !send?.signAndSendTransaction) return [];
      if (!solanaIds.has(wallet)) solanaIds.set(wallet, ++nextSolanaId);
      return [{ id: "solana:" + solanaIds.get(wallet), name: wallet.name.slice(0, 48), chain: "solana",
        resume: () => solanaSession(wallet, "solana:mainnet", wallet.accounts),
        async connect(network: WalletNetwork) {
          if (network.chain !== "solana" || !wallet.chains.includes(network.cluster)) throw new Error("This wallet does not advertise the selected Solana network.");
          const result = await connect.connect();
          return solanaSession(wallet, network.cluster, result.accounts);
        } }];
    });
    update([...evm, ...solana]);
  }
  function announce(event: Event) {
    const detail = (event as CustomEvent).detail;
    const id = detail?.info?.uuid;
    const name = detail?.info?.name;
    const rdns = detail?.info?.rdns;
    const provider = providerOf(detail?.provider);
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || typeof name !== "string" || !provider) return;
    providerChoices.set(provider, { id, name: name.slice(0, 48), ...(typeof rdns === "string" && { rdns: rdns.slice(0, 128) }) });
    publish();
  }
  window.addEventListener("eip6963:announceProvider", announce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  const legacy = window as Window & { ethereum?: EvmProvider & { isMetaMask?: boolean }; phantom?: { ethereum?: unknown }; coinbaseWalletExtension?: unknown };
  for (const [value, name] of [[legacy.phantom?.ethereum, "Phantom"], [legacy.coinbaseWalletExtension, "Coinbase Wallet"],
    [legacy.ethereum, legacy.ethereum?.isMetaMask ? "MetaMask" : "Browser wallet"]] as const) {
    const provider = providerOf(value);
    if (provider && !providerChoices.has(provider)) providerChoices.set(provider, { id: name, name });
  }
  const unsubscribe = [registry.on("register", publish), registry.on("unregister", publish)];
  publish();
  return () => {
    window.removeEventListener("eip6963:announceProvider", announce);
    for (const stop of unsubscribe) stop();
  };
}
