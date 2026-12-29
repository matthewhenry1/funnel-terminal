import { siStripe, siAnthropic, siApple, siCloudflare, siBitcoin, siEthereum, siGoogle, siMeta, siNvidia, siSolana, siTesla } from "simple-icons";

const icons = { stripe: siStripe, ANT: siAnthropic, NET: siCloudflare, AAPL: siApple, BTC: siBitcoin, ETH: siEthereum, GOOGL: siGoogle,
  META: siMeta, NVDA: siNvidia, SOL: siSolana, TSLA: siTesla };
const images: Record<string, string> = {
  AMZN: "amazon", HYPE: "hype", TENDIES: "tendies",
};
const colors: Record<string, string> = {
  stripe: "#776aff", NET: "#f38020", BTC: "#f7931a", ETH: "#7584ce", GOOGL: "#4285f4", META: "#3285f6", NVDA: "#76b900",
  SOL: "#9078ef", TSLA: "#e82127",
};

const assetNames: Record<string, string> = { ETH: "Ether", SOL: "Solana", USDC: "USD Coin" };

export function assetName(symbol: string) {
  return assetNames[symbol] ?? symbol;
}

export function AssetMark({ id }: { id: string }) {
  const icon = icons[id as keyof typeof icons];
  return <span className="asset-mark" data-asset={id} aria-hidden="true">
    {icon ? <svg viewBox="0 0 24 24" width="15" height="15" fill={colors[id] ?? "currentColor"}>
      <path d={icon.path}/>
    </svg> : id === "openai" ? <span className="openai-mark"/> :
      images[id] ? <img src={"/marks/" + images[id] + ".png"} width="20" height="20" alt=""/> :
      id === "MSFT" ? <span className="microsoft-mark"><i/><i/><i/><i/></span> :
      id === "USDC" ? <span className="asset-usdc">$</span> : <span className="symbol-mark">{id}</span>}
  </span>;
}
