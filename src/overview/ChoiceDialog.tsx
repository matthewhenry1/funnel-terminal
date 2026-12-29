import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { createPortal } from "react-dom";

export function ChoiceDialog({ title, triggerLabel, children, disabled, onDismiss, triggerClassName = "glass-control" }: {
  title: string; triggerLabel: ReactNode; children: (close: () => void) => ReactNode; disabled?: boolean;
  onDismiss?: () => void;
  triggerClassName?: string;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const modal = dialog.current;
    if (!open || !modal) return;
    const viewport = window.visualViewport;
    function syncViewport() {
      modal!.style.setProperty("--choice-viewport-height", viewport ? viewport.height + "px" : "100dvh");
      modal!.style.setProperty("--choice-viewport-top", (viewport?.offsetTop ?? 0) + "px");
    }
    syncViewport();
    viewport?.addEventListener("resize", syncViewport);
    viewport?.addEventListener("scroll", syncViewport);
    return () => {
      viewport?.removeEventListener("resize", syncViewport);
      viewport?.removeEventListener("scroll", syncViewport);
    };
  }, [open]);

  function show() {
    const modal = dialog.current;
    if (!modal || modal.open) return;
    modal.showModal();
    setOpen(true);
    const target = window.matchMedia("(pointer: coarse)").matches
      ? modal.querySelector<HTMLElement>("h3")
      : (modal.querySelector<HTMLElement>("[data-choice-focus]") ?? modal.querySelector<HTMLElement>("h3"));
    target?.focus({ preventScroll: true });
  }

  function close() {
    dialog.current?.close();
  }

  return <>
    <button ref={trigger} className={triggerClassName} type="button" aria-haspopup="dialog" disabled={disabled}
      onClick={show}>{triggerLabel}</button>
    {createPortal(<dialog ref={dialog} className="choice-dialog" aria-labelledby={titleId} onClose={() => {
      setOpen(false);
      onDismiss?.();
      trigger.current?.focus({ preventScroll: true });
    }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="choice-shell">
        <header className="choice-header">
          <h3 id={titleId} tabIndex={-1}>{title}</h3>
          <button className="choice-close" type="button" onClick={close} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </button>
        </header>
        {children(close)}
      </div>
    </dialog>, document.body)}
  </>;
}
