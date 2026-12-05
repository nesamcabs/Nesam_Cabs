import { useEffect, useRef, useState } from "react";
import { NOTICE_ANIMATIONS, drawNoticeAnimation, noticeAnimation, titleBox, type AnimatedPicture, type NoticeAnimation } from "../../domain/noticeAnimations";
import { Modal } from "../Feedback";
import { Button } from "../ui";
import "../../styles/noticeDesigns.css";

const PER_PAGE = 12;
const GROUPS = ["Festival", "Offer", "Travel", "Notice", "Warning"] as const;

/** A design banner with one animation playing over it, looping. */
export function AnimatedBanner({ src, animation, layout, width = 600 }: { src: string; animation: number; layout?: string; width?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const anim = noticeAnimation(animation);
    const g = canvas.current?.getContext("2d");
    if (!anim || !g) return;
    g.setTransform(width / 1200, 0, 0, width / 1200, 0, 0);
    const picture: AnimatedPicture = new Image();
    picture.quiet = titleBox(layout);
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      drawNoticeAnimation(g, anim, picture, (Math.max(0, now - start) / 1000) % 9);
      frame = requestAnimationFrame(tick);
    };
    picture.onload = () => { frame = requestAnimationFrame(tick); };
    picture.src = src;
    return () => { picture.onload = null; cancelAnimationFrame(frame); };
  }, [src, animation, layout, width]);
  return <canvas ref={canvas} width={width} height={width / 2} className="nd-moving" role="img" aria-label={`Animation: ${noticeAnimation(animation)?.name ?? ""}`} />;
}

/** The 200 animations a page at a time, each playing over the chosen design. */
export default function NoticeAnimationPicker({ src, layout, selected, onPick, onClose }: { src: string; layout?: string; selected: number; onPick: (no: number) => void; onClose: () => void }) {
  const [group, setGroup] = useState<NoticeAnimation["group"] | "All">("All");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(() => Math.ceil((selected || 1) / PER_PAGE));

  const term = search.trim().toLowerCase();
  const found = NOTICE_ANIMATIONS.filter((x) => (group === "All" || x.group === group) && (!term || (/^\d+$/.test(term) ? String(x.no) === term : x.name.toLowerCase().includes(term))));
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const current = Math.min(page, pages);

  return (
    <Modal title="Choose an animation" onClose={onClose} size="xl">
      <div className="nd">
        <div className="nd-tabs" role="group" aria-label="Animation type">
          {(["All", ...GROUPS] as const).map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setPage(1); }}>
              {g}<em>{NOTICE_ANIMATIONS.filter((x) => g === "All" || x.group === g).length}</em>
            </button>
          ))}
        </div>
        <input type="search" className="ds-input nd-search" aria-label="Search animations" placeholder="Search: number or name (diya, rain, cab…)" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        {found.length ? (
          <div className="nd-grid">
            {found.slice((current - 1) * PER_PAGE, current * PER_PAGE).map((x) => (
              <button key={x.no} type="button" className="nd-card" aria-pressed={selected === x.no} onClick={() => onPick(x.no)}>
                <AnimatedBanner src={src} animation={x.no} layout={layout} width={400} />
                <span><b>{x.no}</b>{x.name}</span>
              </button>
            ))}
          </div>
        ) : <p className="nd-none">No animation matches.</p>}
        {pages > 1 && (
          <nav className="nd-pages" aria-label="Animation pages">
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
