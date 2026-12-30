import type { ComponentProps, ReactNode } from "react";

export function DataTablePanel({ className = "", ...props }: ComponentProps<"section">) {
  return <section {...props} className={`panel terminal-data-panel ${className}`}/>;
}

export function DataTable({ className = "", ...props }: ComponentProps<"table">) {
  return <table {...props} className={`terminal-data-table ${className}`}/>;
}

export function ColumnPicker({ children, className = "", trigger, ...props }: ComponentProps<"select"> & { trigger: ReactNode }) {
  return <select {...props} className={`surface-picker terminal-column-picker ${className}`}>
    <button type="button">{trigger}</button>
    {children}
  </select>;
}

export function TableFilterIcon() {
  return <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M2.5 4.5h11M4.75 8h6.5M7 11.5h2" strokeLinecap="round"/>
  </svg>;
}
