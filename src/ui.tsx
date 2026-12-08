// src/ui.tsx
import type { ReactNode } from "react";

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>{props.label}</label>
      {props.children}
      {props.hint !== undefined && <div className="hint">{props.hint}</div>}
    </div>
  );
}

export function Stat(props: { label: string; value: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{props.label}</div>
      <div className="stat-value">{props.value}</div>
    </div>
  );
}