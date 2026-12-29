import { inkChainId, inkMainnetId } from "./network-ids.js";

export const accountNetworks = {
  "eip155:1": { name: "Ethereum", chainId: 1, source: "Pocket Network Ethereum RPC", rpc: "https://eth.api.pocket.network", explorer: "https://etherscan.io" },
  "eip155:10": { name: "Optimism", chainId: 10, source: "Optimism RPC", rpc: "https://mainnet.optimism.io", explorer: "https://optimistic.etherscan.io" },
  "eip155:8453": { name: "Base", chainId: 8453, source: "Base RPC", rpc: "https://mainnet.base.org", explorer: "https://basescan.org" },
  "eip155:4663": { name: "Robinhood Chain", chainId: 4663, source: "Pinax Robinhood Chain RPC", rpc: "https://robinhood.rpc.pinax.network", explorer: "https://robinhoodchain.blockscout.com" },
  [inkMainnetId]: { name: "Ink", chainId: inkChainId, source: "Ink Gelato RPC", rpc: "https://rpc-gel.inkonchain.com", explorer: "https://explorer.inkonchain.com" },
};
