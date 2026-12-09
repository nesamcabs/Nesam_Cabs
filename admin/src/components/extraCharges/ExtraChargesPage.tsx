import { useState, type ReactNode } from "react";
import { Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import "./extraCharges.css";

export type ExtraKey = "night" | "base" | "strike" | "other";

const SECTIONS: { key: ExtraKey; title: string; line: string; icon: IconName }[] = [
  { key: "night", title: "Night allowance", line: "11 PM to 6 AM pickups", icon: "alarm-clock" },
  { key: "base", title: "Base fare", line: "Covers the first km", icon: "badge-indian-rupee" },
  { key: "strike", title: "Strike out price", line: "Crossed-out price shown", icon: "indian-rupee" },
  { key: "other", title: "Trip add-ons", line: "Carrier, pet, waiting, hill", icon: "car" },
];

/**
 * The Extra charges page: the settings as equal tiles in one row, the chosen one full width underneath, so each fits the screen.
 * All three stay mounted, so what is typed in one is still there after looking at another.
 */
export default function ExtraChargesPage({ status, children }: {
  /** Saved on / off state shown beside a setting; absent = no state to show. */
  status: Partial<Record<ExtraKey, boolean>>;
  children: Record<ExtraKey, ReactNode>;
}) {
  const [open, setOpen] = useState<ExtraKey>("night");
  return (
    <div className="xc-page">
      <nav className="xc-tabs" aria-label="Extra charges">
        {SECTIONS.map((s) => (
          <button key={s.key} type="button" className={`xc-tab ${open === s.key ? "is-open" : ""}`} aria-current={open === s.key ? "page" : undefined} onClick={() => setOpen(s.key)}>
            <span className="xc-tab__icon" aria-hidden="true"><Icon name={s.icon} size={17} /></span>
            <span className="xc-tab__text"><strong>{s.title}</strong><small>{s.line}</small></span>
            {status[s.key] === undefined ? null : <em className={`xc-state ${status[s.key] ? "is-on" : ""}`}>{status[s.key] ? "On" : "Off"}</em>}
          </button>
        ))}
      </nav>
      <div className="xc-panel">
        {SECTIONS.map((s) => <div key={s.key} hidden={open !== s.key}>{children[s.key]}</div>)}
      </div>
    </div>
  );
}
