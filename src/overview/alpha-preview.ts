export const activityWindows = ["5m", "1h", "6h", "24h"] as const;
export type ActivityWindow = typeof activityWindows[number];
type WindowValues = [number, number, number, number];

export interface PreviewMarket {
  id: string;
  name: string;
  symbol: string;
  network: string;
  venue: string;
  quote: string;
  price: number;
  liquidity: number | null;
  marketCap: number | null;
  fdv: number | null;
  change: WindowValues;
  volume: WindowValues;
  swaps: WindowValues;
}

// Representative identities and venue labels with independent synthetic metrics for UI testing.
export const previewMarkets: PreviewMarket[] = [
  { id: "pepe-eth", name: "Pepe", symbol: "PEPE", network: "Ethereum", venue: "Uniswap v2", quote: "WETH",
    price: 0.00000418, liquidity: 21_600_000, marketCap: 1_750_000_000, fdv: 1_758_000_000,
    change: [-0.13, 1.7, 5.2, 8.1], volume: [41_800, 486_000, 2_480_000, 7_240_000], swaps: [18, 206, 1_170, 3_478] },
  { id: "troll-sol", name: "Troll", symbol: "TROLL", network: "Solana", venue: "PumpSwap", quote: "SOL",
    price: 0.0281, liquidity: 1_280_000, marketCap: 27_800_000, fdv: 28_100_000,
    change: [0.8, 8.4, 17.8, 12.6], volume: [12_100, 138_000, 612_000, 2_930_000], swaps: [61, 723, 2_960, 9_521] },
  { id: "brett-base", name: "Brett", symbol: "BRETT", network: "Base", venue: "Aerodrome", quote: "WETH",
    price: 0.0367, liquidity: 2_940_000, marketCap: 362_000_000, fdv: 367_000_000,
    change: [0.2, -0.9, -4.8, -2.3], volume: [7_540, 96_500, 352_000, 1_140_000], swaps: [21, 242, 1_047, 3_107] },
  { id: "tendies-robinhood", name: "Tendies", symbol: "TENDIES", network: "Robinhood Chain", venue: "Uniswap v3", quote: "WETH",
    price: 0.00317, liquidity: 114_000, marketCap: null, fdv: 3_170_000,
    change: [-0.5, 3.2, 9.1, 14.2], volume: [860, 9_350, 25_100, 72_400], swaps: [4, 47, 123, 406] },
  { id: "uni-eth", name: "Uniswap", symbol: "UNI", network: "Ethereum", venue: "Uniswap v3", quote: "USDC",
    price: 7.24, liquidity: 6_450_000, marketCap: 4_330_000_000, fdv: 7_240_000_000,
    change: [0.04, 0.6, -0.8, 2.4], volume: [14_800, 192_000, 834_000, 3_530_000], swaps: [7, 81, 310, 1_461] },
  { id: "bonk-sol", name: "Bonk", symbol: "BONK", network: "Solana", venue: "Raydium", quote: "SOL",
    price: 0.0000117, liquidity: 3_270_000, marketCap: 1_040_000_000, fdv: null,
    change: [-0.24, -1.1, 2.3, 4.8], volume: [9_900, 211_000, 1_040_000, 4_200_000], swaps: [45, 549, 2_521, 8_204] },
  { id: "pons-robinhood", name: "Pons", symbol: "PONS", network: "Robinhood Chain", venue: "Uniswap v3", quote: "WETH",
    price: 0.0824, liquidity: 618_000, marketCap: null, fdv: 62_800_000,
    change: [0.15, 1.1, -2.3, -5.1], volume: [1_730, 20_400, 78_900, 296_000], swaps: [10, 274, 658, 1_850] },
  { id: "arb-arbitrum", name: "Arbitrum", symbol: "ARB", network: "Arbitrum", venue: "Uniswap v3", quote: "USDC",
    price: 0.43, liquidity: 3_940_000, marketCap: 1_960_000_000, fdv: 4_300_000_000,
    change: [-0.08, 1.3, 4.6, 6.1], volume: [8_500, 102_000, 623_000, 1_980_000], swaps: [9, 130, 671, 1_440] },
  { id: "cake-bnb", name: "PancakeSwap", symbol: "CAKE", network: "BNB Chain", venue: "PancakeSwap v3", quote: "WBNB",
    price: 2.31, liquidity: 1_390_000, marketCap: 690_000_000, fdv: 768_000_000,
    change: [0.12, -0.4, 1.1, 4.2], volume: [8_220, 122_000, 742_000, 2_900_000], swaps: [13, 158, 706, 2_121] },
  { id: "aero-base", name: "Aerodrome Finance", symbol: "AERO", network: "Base", venue: "Aerodrome", quote: "USDC",
    price: 0.66, liquidity: 4_200_000, marketCap: 598_000_000, fdv: 1_150_000_000,
    change: [0.8, 3.4, 7.2, -3.9], volume: [14_800, 311_000, 1_190_000, 5_220_000], swaps: [23, 508, 2_772, 8_149] },
  { id: "jup-sol", name: "Jupiter", symbol: "JUP", network: "Solana", venue: "Meteora", quote: "USDC",
    price: 0.31, liquidity: 2_270_000, marketCap: 946_000_000, fdv: 2_165_000_000,
    change: [-0.21, 0.7, -0.8, 3.5], volume: [11_400, 190_000, 732_000, 2_380_000], swaps: [18, 289, 894, 3_130] },
];
