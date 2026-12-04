const fs = require('fs');
const edit = require('../notice-designs-2026-12-04/edit.cjs');
const one = (s, a, b) => { if (s.split(a).length !== 2) throw new Error('expected once: ' + a.slice(0, 80)); return s.replace(a, () => b); };

// 1. The animation engine, from the preview the user saw.
let js = fs.readFileSync('../../_notice-animation/animations.js', 'utf8').replace(/\r\n/g, '\n');
let body = js.slice(js.indexOf('(function () {\n') + '(function () {\n'.length, js.indexOf('  window.NesamAnim = '));
body = body.replace(/^  /gm, '');
fs.writeFileSync('src/domain/noticeAnimations.ts', `// @ts-nocheck — plain canvas drawing carried over from _notice-animation/animations.js; the typed surface is at the end.
/**
 * Communication › Create notification: 200 animations drawn over a design banner, each a different
 * (object, movement) pair. Numbers are list positions: add new ones at the end only.
 */
${body}
export interface NoticeAnimation { no: number; name: string; group: "Festival" | "Offer" | "Travel" | "Notice" | "Warning"; thing: string; move: string; entry: number }
/** The banner picture, with the box (x1, y1, x2, y2 on 1200 × 600) where its title sits. */
export type AnimatedPicture = HTMLImageElement & { quiet?: number[] };
export const NOTICE_ANIMATIONS: NoticeAnimation[] = LIST;
export const noticeAnimation = (no: number): NoticeAnimation | undefined => LIST[no - 1];
export const drawNoticeAnimation: (g: CanvasRenderingContext2D, anim: NoticeAnimation, picture: AnimatedPicture, seconds: number) => void = draw;

const TITLE_BOX = {
  side: [60, 150, 640, 490], centre: [80, 350, 1120, 515], band: [60, 430, 1140, 540], card: [100, 180, 660, 470], split: [60, 150, 680, 490],
  ticket: [96, 190, 740, 455], frame: [90, 350, 1110, 505], orbit: [66, 160, 620, 470], mirror: [580, 150, 1140, 490], arch: [70, 160, 680, 490],
  corner: [66, 300, 780, 550], poster: [525, 160, 1135, 490], crown: [80, 365, 1120, 525], floor: [90, 400, 1110, 530], tile: [95, 180, 695, 480],
  stub: [470, 185, 1095, 460], diamond: [64, 160, 620, 470], slant: [58, 150, 590, 490], medal: [66, 150, 605, 475],
};
/** Where the title sits on a design of this layout: the moving objects turn faint there. */
export const titleBox = (layout?: string): number[] | undefined => TITLE_BOX[layout ?? ""];
`);

// 2. Form and review screen.
edit('src/components/communication/Messages.tsx', [
['import NoticeDesignPicker from "./NoticeDesignPicker";\n', 'import NoticeDesignPicker from "./NoticeDesignPicker";\nimport NoticeAnimationPicker, { AnimatedBanner } from "./NoticeAnimationPicker";\nimport { noticeAnimation } from "../../domain/noticeAnimations";\n'],
['  const [picking, setPicking] = useState(false);\n', '  const [picking, setPicking] = useState(false);\n  // 0 = still picture. An animation moves over the design, so it goes when the design goes.\n  const [animation, setAnimation] = useState(editing?.animation ?? 0);\n  const [animating, setAnimating] = useState(false);\n  const motion = design ? noticeAnimation(animation) : undefined;\n'],
['image: img ?? null, design, channels, push, recipients,', 'image: img ?? null, design, animation: design ? animation : 0, channels, push, recipients,'],
['            {designUrl && <img src={designUrl} alt={`Design: ${noticeDesign(design)?.name}`} />}\n', '            {designUrl && (motion ? <AnimatedBanner src={designUrl} animation={motion.no} layout={noticeDesign(design)?.layout} /> : <img src={designUrl} alt={`Design: ${noticeDesign(design)?.name}`} />)}\n'],
['              {design && <Button size="sm" variant="ghost" icon="x" onClick={() => { setDesign(""); setImage(null); }}>No design</Button>}\n            </div>\n',
 '              {design && <Button size="sm" variant="ghost" icon="x" onClick={() => { setDesign(""); setImage(null); }}>No design</Button>}\n            </div>\n            {design && (\n              <div>\n                <Button size="sm" icon="eye" onClick={() => setAnimating(true)}>{motion ? `Animation ${motion.no} · ${motion.name}` : "Choose from 200 animations"}</Button>\n                {motion && <Button size="sm" variant="ghost" icon="x" onClick={() => setAnimation(0)}>No animation</Button>}\n              </div>\n            )}\n            {motion && <small className="nd-still">Recipients get the still picture for now: the apps cannot play animations yet.</small>}\n'],
['        onPick={(id) => { setDesign(id); setFile(null); setImage(null); setPreview(""); setPicking(false); }}\n      />\n    )}\n',
 '        onPick={(id) => { setDesign(id); setFile(null); setImage(null); setPreview(""); setPicking(false); }}\n      />\n    )}\n    {animating && designUrl && (\n      <NoticeAnimationPicker\n        src={designUrl} layout={noticeDesign(design)?.layout} selected={animation} onClose={() => setAnimating(false)}\n        onPick={(no) => { setAnimation(no); setAnimating(false); }}\n      />\n    )}\n'],
['        <NoticePreview title={m.title} body={m.body} image={m.image?.url} label=', '        {m.image && m.design && !!m.animation && (\n          <div className="nd-chosen">\n            <AnimatedBanner src={m.image.url} animation={m.animation} layout={noticeDesign(m.design)?.layout} />\n            <small className="nd-still">Animation {m.animation} · recipients get the still picture for now.</small>\n          </div>\n        )}\n        <NoticePreview title={m.title} body={m.body} image={m.image?.url} label='],
]);
edit('src/services/noticeService.ts', [
['  design?: string;\n', '  design?: string;\n  /** Animation over that design (domain/noticeAnimations), 0 = none. Shown in the console only: apps send the still picture. */\n  animation?: number;\n'],
]);
