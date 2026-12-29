import { UniversalProvider } from "@walletconnect/universal-provider";
import { ethereumSepoliaChainId, inkChainId, solanaMainnetId } from "../onchain/network-ids.js";
import { sameWalletAccount } from "./trade-wallets.js";
import type { WalletNetwork, WalletSession } from "./trade-wallets.js";

const evmMethod = "eth_sendTransaction";
const solanaMethod = "solana_signAndSendTransaction";
const updates = ["session_event", "session_update", "session_delete", "session_expire"] as const;
const providers = new Map<string, ReturnType<typeof UniversalProvider.init>>();

function getProvider(projectId: string) {
  const existing = providers.get(projectId);
  if (existing) return existing;
  const pending = UniversalProvider.init({
    projectId,
    metadata: {
      name: "Terminal",
      description: "Review and send same-chain swaps with your wallet",
      url: location.origin,
      icons: [],
    },
  }).catch(error => {
    providers.delete(projectId);
    throw error;
  });
  providers.set(projectId, pending);
  return pending;
}

export async function connectWalletConnect(projectId: string, network: WalletNetwork,
  showUri: (uri: string) => void, signal: AbortSignal, options: { exclude?: string; fresh?: boolean; resumeTopic?: string } = {}): Promise<WalletSession> {
  if (!/^[0-9a-f]{32}$/i.test(projectId)) throw new Error("WalletConnect configuration unavailable");
  const ink = network.chain === "ethereum" && network.chainId === inkChainId;
  if (network.chain === "ethereum" ? !ink && network.chainId !== 1 && network.chainId !== ethereumSepoliaChainId : network.cluster !== "solana:mainnet") {
    throw new Error("WalletConnect does not support this route");
  }
  const provider = await getProvider(projectId);
  const client = provider.client;
  signal.throwIfAborted();
  const chainId = network.chain === "ethereum" ? "eip155:" + network.chainId : solanaMainnetId;
  const namespace = network.chain === "ethereum" ? "eip155" : "solana";
  const method = network.chain === "ethereum" ? evmMethod : solanaMethod;
  const methods = ink ? [] : [method];
  const prefix = chainId + ":";
  const address = network.chain === "ethereum" ? /^0x[0-9a-f]{40}$/i : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  function usableAccount(topic: string) {
    const active = client.session.getAll().find(item => item.topic === topic && item.expiry * 1000 > Date.now());
    return Object.values(active?.namespaces ?? {}).filter(entry => methods.every(required => entry.methods.includes(required))).flatMap(entry => entry.accounts)
      .filter(account => account.startsWith(prefix)).map(account => account.slice(prefix.length)).find(account => address.test(account)) ?? null;
  }
  const disconnectSession = (topic: string) => client.disconnect({ topic, reason: { code: 6000, message: "User disconnected" } });
  let session = options.fresh ? undefined : client.session.getAll().find(item =>
    item.topic !== options.exclude && (!options.resumeTopic || item.topic === options.resumeTopic) && usableAccount(item.topic));
  if (!session) {
    if (options.resumeTopic) throw new Error("Saved wallet session unavailable");
    const proposal = await client.connect({ requiredNamespaces: {
      [namespace]: { chains: [chainId], methods, events: network.chain === "ethereum" ? ["accountsChanged", "chainChanged"] : [] },
    } });
    const pairingTopic = /^wc:([0-9a-f]{64})@2\?/.exec(proposal.uri ?? "")?.[1];
    if (!proposal.uri || !pairingTopic) throw new Error("Pairing address unavailable");
    const abortPairing = () => { void client.core.pairing.disconnect({ topic: pairingTopic }).catch(() => {}); };
    if (signal.aborted) { abortPairing(); signal.throwIfAborted(); }
    showUri(proposal.uri);
    let rejectAbort: (reason: unknown) => void = () => {};
    const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const cancel = () => { abortPairing(); rejectAbort(signal.reason); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const approval = proposal.approval().then(async approved => {
        if (signal.aborted) await disconnectSession(approved.topic).catch(() => {});
        return approved;
      });
      session = await Promise.race([approval, cancelled]);
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  if (!session || !usableAccount(session.topic)) throw new Error("WalletConnect session does not include a matching account");
  const topic = session.topic;
  const name = session.peer.metadata.name?.slice(0, 48) || "WalletConnect";
  return {
    name,
    pairingId: topic,
    async snapshot() {
      const account = usableAccount(topic);
      return { account, networkReady: Boolean(account && (network.chain === "solana" || network.chainId === 1)),
        ...(network.chain === "ethereum" && account && { activeChainId: network.chainId }) };
    },
    onChange(changed) {
      const handle = (event: { topic: string }) => { if (event.topic === topic) changed(); };
      for (const event of updates) client.on(event, handle);
      return () => { for (const event of updates) client.off(event, handle); };
    },
    async disconnect() { if (client.session.getAll().some(item => item.topic === topic)) await disconnectSession(topic); },
    async send(transaction, expectedAccount) {
      if (ink) throw new Error("Ink wallet connection is read-only.");
      if (!sameWalletAccount(network, usableAccount(topic), expectedAccount)) throw new Error("Wallet account changed. Refresh the quote.");
      if (network.chain === "ethereum" && transaction.kind === "evm" && transaction.chainId === network.chainId &&
          sameWalletAccount(network, transaction.from, expectedAccount)) {
        const { from, to, data, value } = transaction;
        const id = await client.request({ topic, chainId, request: { method, params: [{ from, to, data, value }] } });
        if (typeof id !== "string" || !/^0x[0-9a-f]{64}$/i.test(id)) throw new Error("The wallet did not return a transaction ID.");
        return id.toLowerCase();
      }
      if (network.chain === "solana" && transaction.kind === "solana" && transaction.account === expectedAccount) {
        const result = await client.request({ topic, chainId, request: { method, params: { transaction: transaction.serializedTransaction } } });
        const id = typeof result === "string" ? result : (result as { signature?: unknown })?.signature;
        if (typeof id !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(id)) throw new Error("The wallet did not return a transaction ID.");
        return id;
      }
      throw new Error("Prepared transaction is for a different wallet or network.");
    },
  };
}
