import { useEffect, useMemo, useState } from "react";
import { DESIGN_GROUPS, NOTICE_DESIGNS, loadDesignFonts, noticeDesignDataUrl, type DesignGroup } from "../../domain/noticeDesigns";
import { Modal } from "../Feedback";
import { Button } from "../ui";
import "../../styles/noticeDesigns.css";

const PER_PAGE = 24;
const NUMBER = new Map(NOTICE_DESIGNS.map((x, i) => [x.id, i + 1]));

/** The 500 designs a page at a time, each already carrying the title being written. */
export default function NoticeDesignPicker({ title, selected, onPick, onClose }: { title: string; selected: string; onPick: (id: string) => void; onClose: () => void }) {
  const [group, setGroup] = useState<DesignGroup | "All">("All");
  const [search, setSearch] = useState("");
  // Opens on the page that holds the design already chosen.
  const [page, setPage] = useState(() => Math.ceil((NUMBER.get(selected) ?? 1) / PER_PAGE));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void loadDesignFonts(title).then(() => live && setReady(true));
    return () => { live = false; };
  }, [title]);

  const term = search.trim().toLowerCase();
  const found = NOTICE_DESIGNS.filter((x) => (group === "All" || x.group === group) && (!term || (/^\d+$/.test(term) ? String(NUMBER.get(x.id)) === term : x.name.toLowerCase().includes(term))));
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const current = Math.min(page, pages);
  const shown = found.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  // Only the page on screen is drawn.
  const ids = shown.map((x) => x.id).join();
  const thumbs = useMemo(() => (ready ? new Map(shown.map((x) => [x.id, noticeDesignDataUrl(x, title, 360)])) : null), [ready, title, ids]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal title="Choose a design" onClose={onClose} size="xl">
      <div className="nd">
        <div className="nd-tabs" role="group" aria-label="Design type">
          {(["All", ...DESIGN_GROUPS] as const).map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setPage(1); }}>
              {g}<em>{NOTICE_DESIGNS.filter((x) => g === "All" || x.group === g).length}</em>
            </button>
          ))}
        </div>
        <input type="search" className="ds-input nd-search" aria-label="Search designs" placeholder="Search: number or name (diya, cab, bell…)" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        {shown.length ? (
          <div className="nd-grid">
            {shown.map((x) => (
              <button key={x.id} type="button" className="nd-card" aria-pressed={selected === x.id} onClick={() => onPick(x.id)}>
                {thumbs?.get(x.id) ? <img src={thumbs.get(x.id)} alt="" /> : <span className="nd-card__wait" />}
                <span><b>{NUMBER.get(x.id)}</b>{x.name}</span>
              </button>
            ))}
          </div>
        ) : <p className="nd-none">No design matches.</p>}
        {pages > 1 && (
          <nav className="nd-pages" aria-label="Design pages">
            <Button size="sm" icon="chevron-left" disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</Button>
            <select className="ds-select" aria-label="Page" value={current} onChange={(e) => setPage(Number(e.target.value))}>
              {Array.from({ length: pages }, (_, i) => <option key={i} value={i + 1}>Page {i + 1} of {pages}</option>)}
            </select>
            <Button size="sm" disabled={current >= pages} onClick={() => setPage(current + 1)}>Next</Button>
          </nav>
        )}
      </div>
    </Modal>
  );
}
