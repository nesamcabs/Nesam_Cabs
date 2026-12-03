import { useState, type ReactNode } from "react";
import { Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import "./extraCharges.css";

export type ExtraKey = "night" | "strike" | "adjust" | "other";

const SECTIONS: { key: ExtraKey; title: string; line: string; icon: IconName }[] = [
  { key: "night", title: "Night allowance", line: "11 PM to 6 AM pickups", icon: "alarm-clock" },
  { key: "strike", title: "Strike out price", line: "Crossed-out price shown", icon: "indian-rupee" },
  { key: "adjust", title: "Global adjustment", line: "Raise or lower by %", icon: "arrow-left-right" },
  { key: "other", title: "Trip add-ons", line: "Carrier, pet, waiting, hill", icon: "car" },
];

/**
 * The Extra charges page: the four settings listed down the left, the chosen one on the right, so each fits the screen.
 * All four stay mounted, so what is typed in one is still there after looking at another.
 */
export default function ExtraChargesPage({ status, children }: {
  /** Saved on / off state shown beside a setting; absent = no state to show. */
  status: Partial<Record<ExtraKey, boolean>>;
  children: Record<ExtraKey, ReactNode>;
}) {
  const [open, setOpen] = useState<ExtraKey>("night");
  return (
    <div className="xc-page">
      <nav className="xc-rail" aria-label="Extra charges">
        <h2 className="xc-rail__title">Extra charges</h2>
        {SECTIONS.map((s) => (
          <button key={s.key} type="button" className={`xc-rail__item ${open === s.key ? "is-open" : ""}`} aria-current={open === s.key ? "page" : undefined} onClick={() => setOpen(s.key)}>
            <span className="xc-rail__icon" aria-hidden="true"><Icon name={s.icon} size={17} /></span>
            <span className="xc-rail__text"><strong>{s.title}</strong><small>{s.line}</small></span>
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
