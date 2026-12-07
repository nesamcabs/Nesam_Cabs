import { useMemo, useState } from "react";
import { useAccess } from "../components/AccessContext";
import { canAccessPage } from "../config/permissions";
import { SETTINGS_INDEX, byFolder, findSettings, type SettingEntry } from "../domain/settingsIndex";
import { Icon, InfoTip } from "../components/ui";
import "../styles/settingsFinder.css";

/** Administration → Find a Setting (Master only): every rule and switch, by folder, with a search box. A row opens its page. */
export default function SettingsFinder({ onOpen }: { onOpen: (entry: SettingEntry) => void }) {
  const access = useAccess();
  const [typed, setTyped] = useState("");
  // Only what this admin may open.
  const mine = useMemo(() => SETTINGS_INDEX.filter((e) => canAccessPage(access, e.page)), [access]);
  const found = useMemo(() => (typed.trim() ? findSettings(mine, typed) : null), [mine, typed]);
  const folders = useMemo(() => byFolder(mine), [mine]);

  const row = (e: SettingEntry, i: number, trail = true) => (
    <li key={`${e.page}-${e.title}-${i}`} className="sfd-row">
      <div className="sfd-text">
        <strong>{e.title}</strong>
        {trail ? <em>{e.path.join(" › ")}</em> : <em>{e.path.slice(1).join(" › ")}</em>}
        <span>{e.what}</span>
        {e.then ? <small>{e.then}</small> : null}
      </div>
      <button type="button" className="sfd-open" onClick={() => onOpen(e)}>Open <Icon name="arrow-right" size={13} /></button>
    </li>
  );

  return (
    <div className="sfd">
      <div className="sfd-sheet">
        <div className="sfd-head">
          <h2>Find a Setting<InfoTip title="Find a Setting" what="Every rule, switch and setting the office can change, in the folder where it sits in the menu." how="Type a word (phone, fuel, penalty, password…) and press Open on the row. With nothing typed, the list is shown folder by folder." caution="Only you, the Master account, see this page, and only the pages your ID may open are listed." /></h2>
        </div>
        <div className="sfd-search">
          <Icon name="search" size={16} />
          <input type="search" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search a setting: phone, fuel, penalty, password…" aria-label="Search settings" />
          {typed ? <button type="button" onClick={() => setTyped("")} aria-label="Clear search"><Icon name="x" size={14} /></button> : null}
        </div>

        {found ? (
          found.length ? (
            <>
              <p className="sfd-count">{found.length} {found.length === 1 ? "setting" : "settings"} found</p>
              <ul className="sfd-list">{found.map((e, i) => row(e, i))}</ul>
            </>
          ) : <p className="sfd-empty">Nothing matches “{typed.trim()}”. Try one word, like “phone” or “fuel”.</p>
        ) : (
          folders.map((f) => (
            <details key={f.folder} className="sfd-folder" open={f.items.length <= 8}>
              <summary><b>{f.folder}</b><span>{f.items.length}</span></summary>
              <ul className="sfd-list">{f.items.map((e, i) => row(e, i, false))}</ul>
            </details>
          ))
        )}
      </div>
    </div>
  );
}
