import type { ReactNode } from "react";

export function AlphaSources({ id, title = "Sources", children }: { id: string; title?: string; children: ReactNode }) {
  return <div id={id} className="alpha-source-panel" popover="auto" role="dialog" aria-label={title}>
    <div className="alpha-source-heading">
      <strong>{title}</strong>
      <button type="button" className="surface-picker" popoverTarget={id} popoverTargetAction="hide">Done</button>
    </div>
    <ul>{children}</ul>
  </div>;
}
