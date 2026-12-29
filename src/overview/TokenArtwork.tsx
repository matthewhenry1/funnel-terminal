import { useState } from "react";
import { AssetMark } from "./AssetMark.js";
import { ethereumSepoliaId, solanaMainnetId } from "../onchain/network-ids.js";

const trustWallet = "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/";
const dexArtwork = (id: string) => `https://cdn.dexscreener.com/cms/images/${id}?width=64&height=64&quality=95&format=auto`;
const fartcoin = solanaMainnetId + ":9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump";
const canonicalUsdc = new Set([
  "eip155:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  "eip155:10:0x0b2c639c533813f4aa9d7837caf62653d097ff85",
  "eip155:8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  ethereumSepoliaId + ":0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
  solanaMainnetId + ":EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
]);
const artwork = new Map([
  ["eip155:10:0x4200000000000000000000000000000000000042", "https://raw.githubusercontent.com/ethereum-optimism/ethereum-optimism.github.io/master/data/OP/logo.png"],
  ["eip155:8453:0x4f9fd6be4a90f2620860d680c0d4d5fb53d1a825", dexArtwork("4a055ebd1f663f2b8564b0f02790d2e7a707facd1b5f0199c41e4ce680772354")],
  ["eip155:1:0x6982508145454ce325ddbe47a25d4ec3d2311933", trustWallet + "ethereum/assets/0x6982508145454Ce325dDbE47a25d4ec3d2311933/logo.png"],
  ["eip155:4663:0x45242320dbb855eea8fd36804c6487e10e97fcf9", "/marks/tendies.png"],
  [fartcoin, dexArtwork("9af5672845c89585e9ff1e3b26a640090324aa4d92222052d1043e60ef8182de")],
  [solanaMainnetId + ":Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump", "https://static.datapi.jup.ag/token-icons/0205466f57b54eba4c783ecba7fe7353a2fb9e2bbc12daf8675ae12abef6a0b8.webp"],
]);

export function TokenArtwork({ chain, address, symbol }: { chain: string; address?: string | null; symbol: string }) {
  const id = address ? chain + ":" + (chain.startsWith("eip155:") ? address.toLowerCase() : address) : null;
  const image = id ? artwork.get(id) : undefined;
  const [failed, setFailed] = useState<string | null>(null);
  if (!id || canonicalUsdc.has(id)) return <AssetMark id={symbol}/>;
  return <span className="token-artwork" data-brighten={id === fartcoin || undefined} aria-hidden="true">
    {image && image !== failed ? <img src={image} alt="" width="24" height="24" loading="lazy" referrerPolicy="no-referrer"
      onError={() => setFailed(image)}/> : <span>{Array.from(symbol).slice(0, 2).join("").toUpperCase()}</span>}
  </span>;
}
