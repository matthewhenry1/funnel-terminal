import { useId, useRef, type ReactNode } from "react";

export function ChoiceDialog({ title, triggerLabel, children, disabled }: {
  title: string; triggerLabel: ReactNode; children: (close: () => void) => ReactNode; disabled?: boolean;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} className="glass-control" type="button" aria-haspopup="dialog" disabled={disabled}
      onClick={() => dialog.current?.showModal()}>{triggerLabel}</button>
    <dialog ref={dialog} className="choice-dialog" aria-labelledby={titleId} onClose={() => trigger.current?.focus()}>
      <header className="section-head"><h3 id={titleId}>{title}</h3>
        <button className="glass-control" type="button" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      {children(() => dialog.current?.close())}
    </dialog>
  </>;
}
