import type { ReactNode } from "react";

export function AlphaSources({ id, children }: { id: string; children: ReactNode }) {
  return <div id={id} className="alpha-source-panel" popover="auto" role="dialog" aria-label="Sources">
    <div className="alpha-source-heading">
      <strong>Sources</strong>
      <button type="button" className="surface-picker" popoverTarget={id} popoverTargetAction="hide">Done</button>
    </div>
    <ul>{children}</ul>
  </div>;
}
