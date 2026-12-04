import { useEffect, useMemo, useState } from "react";
import { DESIGN_GROUPS, NOTICE_DESIGNS, loadDesignFonts, noticeDesignDataUrl, type DesignGroup } from "../../domain/noticeDesigns";
import { Modal } from "../Feedback";
import "../../styles/noticeDesigns.css";

/** All 50 designs, each already carrying the title being written. */
export default function NoticeDesignPicker({ title, selected, onPick, onClose }: { title: string; selected: string; onPick: (id: string) => void; onClose: () => void }) {
  const [group, setGroup] = useState<DesignGroup | "All">("All");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void loadDesignFonts(title).then(() => live && setReady(true));
    return () => { live = false; };
  }, [title]);
  const thumbs = useMemo(() => (ready ? new Map(NOTICE_DESIGNS.map((x) => [x.id, noticeDesignDataUrl(x, title, 360)])) : null), [ready, title]);
  const shown = NOTICE_DESIGNS.filter((x) => group === "All" || x.group === group);

  return (
    <Modal title="Choose a design" onClose={onClose} size="xl">
      <div className="nd">
        <div className="nd-tabs" role="group" aria-label="Design type">
          {(["All", ...DESIGN_GROUPS] as const).map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>
              {g}<em>{NOTICE_DESIGNS.filter((x) => g === "All" || x.group === g).length}</em>
            </button>
          ))}
        </div>
        <div className="nd-grid">
          {shown.map((x) => (
            <button key={x.id} type="button" className="nd-card" aria-pressed={selected === x.id} onClick={() => onPick(x.id)}>
              {thumbs ? <img src={thumbs.get(x.id)} alt="" /> : <span className="nd-card__wait" />}
              <span><b>{NOTICE_DESIGNS.indexOf(x) + 1}</b>{x.name}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
