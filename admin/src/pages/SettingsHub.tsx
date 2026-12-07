import { Tabs } from "../components/ui";
import Icon from "../components/ui/Icon";
import { canAccessPage, type AdminAccess } from "../config/permissions";
import { pagesOfTab, type HubDef } from "../config/hubs";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
  const tabs = hub.tabs.filter((t) => pagesOfTab(t).some((id) => canAccessPage(access, id)));
  const shown = tabs.find((t) => t.id === tab || pagesOfTab(t).includes(tab ?? "")) ?? tabs[0];
  const current = shown?.id;
  const parts = shown?.parts?.filter((p) => canAccessPage(access, p.id));
  /** One page of a shared tab asked for by its own id (Find a Setting, an old shortcut). */
  const asked = parts?.some((p) => p.id === tab) ? tab : undefined;
  // The card row stays under the top bar, like Fare Settings: tell the CSS how tall the top bar is, and how tall
  // the pinned row is so a page with its own pinned menu (Fare Settings) sits under it, not over it.
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".ds-header");
    if (!header) return;
    const root = document.documentElement;
    const bar = barRef.current;
    const apply = () => {
      root.style.setProperty("--hub-head", `${header.offsetHeight}px`);
      root.style.setProperty("--hub-bar", `${bar && getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0}px`);
    };
    const watch = new ResizeObserver(apply);
    watch.observe(header);
    if (bar) watch.observe(bar);
    window.addEventListener("resize", apply);
    apply();
    return () => { watch.disconnect(); window.removeEventListener("resize", apply); root.style.removeProperty("--hub-head"); root.style.removeProperty("--hub-bar"); };
  }, [hub.id]);
  // Bring the asked page into view, below the pinned rows (a frame later, once their height is known).
  useEffect(() => {
    if (!asked) return;
    const frame = requestAnimationFrame(() => document.getElementById(`hubpart-${asked}`)?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [asked]);
  // The open drop-down lies over the page, so Escape or a press outside it closes it.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!barRef.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  // The quick row of a hub with many tabs is one line: tabs that do not fit are left to the drop-down, never scrolled
  // or cut in half. The open tab is moved to the front when it would be one of those.
  const quickRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = quickRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    if (!row) return;
    const chips = Array.from(row.children) as HTMLElement[];
    const fit = () => {
      chips.forEach((c) => { c.style.order = ""; c.style.visibility = ""; });
      const selected = row.querySelector<HTMLElement>('[aria-selected="true"]');
      if (selected && selected.offsetTop > chips[0].offsetTop) selected.style.order = "-1";
      const line = Math.min(...chips.map((c) => c.offsetTop));
      chips.forEach((c) => { if (c.offsetTop > line) c.style.visibility = "hidden"; });
      // Arrow keys can pick a tab that was out of sight; keep the keyboard on it once it shows.
      if (row.contains(document.activeElement)) selected?.focus();
    };
    // The chips are watched too: their width changes with the font and the language.
    const watch = new ResizeObserver(fit);
    [row, ...chips].forEach((el) => watch.observe(el));
    fit();
    return () => watch.disconnect();
  }, [current, tabs.length]);
  if (!current) return null;
  // Up to 6 cards on one row; more are split into two even rows (6 + 2 or 4 + 4), never one card alone.
  const cols = tabs.length <= 6 ? tabs.length : Math.ceil(tabs.length / 2);
  // A hub with many tabs (Nesam Cabs): the hub's name opens all the cards; the first tabs that fit sit beside it.
  const many = tabs.length > 8;
  const items = tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon }));
  const pick = (id: string) => { setOpen(false); onTab(id); };
  const cards = <Tabs label={hub.label} tabs={items} value={current} onChange={pick} className="ds-tabs-hub" />;
  // The first word of the name is red and the rest black, as the NESAM CABS lettering is.
  const [firstWord, ...otherWords] = (hub.barTitle ?? hub.label).split(" ");
  return (
    <div className="space-y-3">
      {many ? (
        <div ref={barRef} className={open ? "hubbar hubbar-many is-open" : "hubbar hubbar-many"}>
          <div className="hubline">
            <button type="button" className="hubfold" aria-expanded={open} onClick={() => setOpen(!open)}>
              <span className="hubfold-name"><b>{firstWord}</b> {otherWords.join(" ")}</span>
              <Icon name="chevron-down" className="hubfold-arrow" />
            </button>
            <div className="hubquick" ref={quickRef}>
              <Tabs label={`${hub.label} quick tabs`} tabs={items} value={current} onChange={pick} className="ds-tabs-quick" />
            </div>
          </div>
          {open ? cards : null}
        </div>
      ) : tabs.length > 1 ? <div ref={barRef} className="hubbar" style={{ ["--hub-cols" as string]: cols }}>{cards}</div> : null}
      {parts ? (
        <div key={current} className="hubparts">
          {parts.map((p) => <section key={p.id} id={`hubpart-${p.id}`} aria-label={p.label}>{render(p.id)}</section>)}
        </div>
      ) : <div key={current}>{render(current)}</div>}
    </div>
  );
}
