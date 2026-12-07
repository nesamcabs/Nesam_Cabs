import { Tabs } from "../components/ui";
import Icon from "../components/ui/Icon";
import { canAccessPage, type AdminAccess } from "../config/permissions";
import { type HubDef } from "../config/hubs";
import { useEffect, useState, type ReactNode } from "react";
import "../styles/hubTabs.css";

/** A page that holds other pages as tabs (Nesam Cabs, the switch pages…). The tab is kept in the address, so a refresh stays on it. */
export default function SettingsHub({ hub, tab, access, onTab, render }: {
  hub: HubDef;
  tab: string | undefined;
  access: AdminAccess;
  onTab: (id: string) => void;
  /** Draws one of the pages that are the tabs. */
  render: (pageId: string) => ReactNode;
}) {
  /** A hub with many tabs keeps its cards folded away until they are asked for. */
  const [open, setOpen] = useState(false);
  // Only the tabs this admin may open.
  const tabs = hub.tabs.filter((t) => canAccessPage(access, t.id));
  const current = tabs.find((t) => t.id === tab)?.id ?? tabs[0]?.id;
  // The card row stays under the top bar, like Fare Settings: tell the CSS how tall the top bar is.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".ds-header");
    if (!header) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty("--hub-head", `${header.offsetHeight}px`);
    const watch = new ResizeObserver(apply);
    watch.observe(header);
    apply();
    return () => { watch.disconnect(); root.style.removeProperty("--hub-head"); };
  }, []);
  if (!current) return null;
  // Up to 6 cards on one row; more are split into two even rows (6 + 2 or 4 + 4), never one card alone.
  const cols = tabs.length <= 6 ? tabs.length : Math.ceil(tabs.length / 2);
  // A hub with many tabs (Nesam Cabs): the same cards, behind a drop-down bar with the hub's name in the middle.
  const many = tabs.length > 8;
  const cards = <Tabs label={hub.label} tabs={tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon }))} value={current} onChange={(id) => { setOpen(false); onTab(id); }} className="ds-tabs-hub" />;
  return (
    <div className="space-y-3">
      {many ? (
        <div className={open ? "hubbar hubbar-many is-open" : "hubbar hubbar-many"}>
          <button type="button" className="hubfold" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="hubfold-name">{hub.barTitle ?? hub.label}</span>
            <Icon name="chevron-down" className="hubfold-arrow" />
          </button>
          {open ? cards : null}
        </div>
      ) : tabs.length > 1 ? <div className="hubbar" style={{ ["--hub-cols" as string]: cols }}>{cards}</div> : null}
      <div key={current}>{render(current)}</div>
    </div>
  );
}
