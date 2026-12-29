import type { CSSProperties, ReactNode } from "react";

export function ActivityPanel({ title, status, controls, children }: {
  title: string; status?: ReactNode; controls?: ReactNode; children: ReactNode;
}) {
  return <section className="activity-panel" aria-label={title}>
    <details open>
      <summary><strong>{title}</strong>{status && <span>{status}</span>}</summary>
      {controls && <div className="activity-controls">{controls}</div>}
      {children}
    </details>
  </section>;
}

export type BookLevel = { price: number; size: number };

const formatLevel = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 });

export function OrderBook({ bids, asks, priceUnit, sizeUnit }: {
  bids: BookLevel[]; asks: BookLevel[]; priceUnit: string; sizeUnit: string;
}) {
  const sides = [
    { name: "Bids", color: "up", levels: bids.toSorted((a, b) => b.price - a.price).slice(0, 8) },
    { name: "Asks", color: "down", levels: asks.toSorted((a, b) => a.price - b.price).slice(0, 8) },
  ];
  const maxDepth = Math.max(...sides.map(side => side.levels.reduce((total, level) => total + level.size, 0)));
  return <div className="order-book">
    {sides.map(({ name, color, levels }) => {
      let depth = 0;
      return <table key={name}>
        <caption>{name}</caption>
        <thead><tr><th scope="col">Price ({priceUnit})</th><th scope="col">Size ({sizeUnit})</th><th scope="col">Total</th></tr></thead>
        <tbody>{levels.map(({ price, size }) => {
          depth += size;
          return <tr key={price} style={{ "--depth": depth / maxDepth * 100 + "%" } as CSSProperties} data-side={color}>
            <td className={color}>{formatLevel.format(price)}</td><td>{formatLevel.format(size)}</td><td>{formatLevel.format(depth)}</td>
          </tr>;
        })}</tbody>
      </table>;
    })}
    <p className="muted">Spread {formatLevel.format(Math.min(...asks.map(level => level.price)) - Math.max(...bids.map(level => level.price)))} {priceUnit}</p>
  </div>;
}
