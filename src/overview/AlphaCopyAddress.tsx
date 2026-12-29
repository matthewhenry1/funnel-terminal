import { useState } from "react";

export function AlphaCopyAddress({ address }: { address: string }) {
  const [result, setResult] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setResult("Address copied");
    } catch {
      setResult("Copy unavailable");
    }
  }

  return <>
    <button type="button" className="alpha-explorer-link" title={address} onClick={() => void copy()}>
      <span aria-hidden="true">⧉</span> {result === "Address copied" ? "Copied" : "Copy CA"}
    </button>
    <span className="visually-hidden" role="status">{result}</span>
  </>;
}
