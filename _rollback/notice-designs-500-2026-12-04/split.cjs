const fs = require('fs');
let s = fs.readFileSync('src/domain/noticeDesigns.ts', 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => { const a = s.indexOf(from), b = s.indexOf(to); if (a < 0 || b < 0 || b <= a) throw new Error('marker ' + from + ' / ' + to); return s.slice(a, b); };
const one = (src, a, b) => { if (src.split(a).length !== 2) throw new Error('expected once: ' + a.slice(0, 80)); return src.replace(a, () => b); };

const head = cut('export const DESIGN_GROUPS', '// ── The 50 designs');
const helpers = cut('function art(g: Ctx', 'function paint(g: Ctx');
const list = cut('// ── The 50 designs', 'export const noticeDesign = ');
const lookup = cut('export const noticeDesign = ', '// ── Layouts');
const painting = s.slice(s.indexOf('function paint(g: Ctx'));

let kit = head;
kit = one(kit, 'type Layout = "side" | "centre" | "band" | "card" | "split" | "ticket" | "frame";\ntype Ctx = CanvasRenderingContext2D;', 'export type Deco = "dots" | "rings" | "waves" | "sparks" | "stripes" | "bubbles" | "plain";\nexport type Ctx = CanvasRenderingContext2D;');
kit = one(kit, 'interface Palette { c1: string; c2: string; ink: string; a: string; b: string }', 'export interface Palette { c1: string; c2: string; ink: string; a: string; b: string; plate?: string; deep?: string }');
kit = one(kit, 'export interface NoticeDesign { id: string; name: string; group: DesignGroup; layout: Layout; art: ArtName; pal: Palette }', 'export interface NoticeDesign { id: string; name: string; group: DesignGroup; layout: string; art: ArtName; pal: Palette; deco?: Deco }');
kit = one(kit, 'const W = 1200;\nconst H = 600;', 'export const W = 1200;\nexport const H = 600;');
kit = one(kit, 'const FONT = ', 'export const FONT = ');
kit = one(kit, 'const WHITE = "#ffffff";', 'export const WHITE = "#ffffff";');
for (const n of ['circle', 'ring', 'box']) kit = one(kit, `\nconst ${n} = (g: Ctx`, `\nexport const ${n} = (g: Ctx`);
for (const n of ['poly', 'line', 'oval', 'star']) kit = one(kit, `\nfunction ${n}(g: Ctx`, `\nexport function ${n}(g: Ctx`);
kit = one(kit, 'type ArtName = keyof typeof ART;', 'export type ArtName = keyof typeof ART;');
kit = one(kit, 'firework(g, 80, -130, 60, WHITE);', 'firework(g, 80, -130, 60, p.plate ? "#2f9e6e" : WHITE);');
kit = one(kit, '} satisfies Record<string, Art>;', `  bag: (g, p) => {
    g.beginPath(); g.arc(0, -75, 68, Math.PI, 0); g.strokeStyle = p.b; g.lineWidth = 24; g.lineCap = "round"; g.stroke();
    poly(g, [[-135, -70], [135, -70], [165, 175], [-165, 175]], p.a);
    for (const x of [-68, 68]) circle(g, x, -32, 15, WHITE);
    star(g, 0, 68, 66, 29, 5, p.b);
  },
  trophy: (g, p) => {
    for (const d of [-1, 1]) { g.beginPath(); g.arc(d * 112, -78, 54, 0, Math.PI * 2); g.strokeStyle = p.b; g.lineWidth = 22; g.stroke(); }
    g.beginPath(); g.moveTo(-115, -160); g.lineTo(115, -160); g.bezierCurveTo(115, 30, 40, 60, 0, 60); g.bezierCurveTo(-40, 60, -115, 30, -115, -160); g.fillStyle = p.a; g.fill();
    box(g, -22, 50, 44, 72, 6, p.a);
    box(g, -88, 112, 176, 36, 10, p.b);
    box(g, -118, 146, 236, 36, 10, p.a);
    star(g, 0, -72, 56, 24, 5, WHITE);
  },
  piggy: (g, p) => {
    circle(g, -20, -142, 40, p.b); label(g, "₹", -20, -139, 44, WHITE);
    for (const x of [-105, -45, 45, 95]) box(g, x - 18, 96, 36, 68, 14, p.a);
    oval(g, -10, 30, 160, 112, p.a);
    poly(g, [[48, -70], [112, -122], [112, -40]], p.a);
    box(g, 118, -4, 64, 76, 28, p.b);
    for (const y of [18, 48]) circle(g, 158, y, 8, p.a);
    circle(g, 78, -8, 13, WHITE);
    box(g, -56, -74, 76, 15, 7, "rgba(0,0,0,0.28)");
    line(g, [[-166, 6], [-190, -18], [-172, -34]], p.a, 12);
  },
} satisfies Record<string, Art>;`);

let h = helpers + painting.slice(0, 0);
const isLight = h.slice(h.indexOf('const isLight'));
for (const n of ['art', 'title', 'brand']) h = one(h, `function ${n}(g: Ctx`, `export function ${n}(g: Ctx`);
h = one(h, 'const isLight = ', 'export const isLight = ');

fs.writeFileSync('src/domain/noticeDesignKit.ts', `/** Shapes, pictures and text helpers shared by the notification designs (noticeDesigns, noticeDesignsExtra). */\n\n${kit}\n${h}`);

let main = `/**
 * Communication › Create notification: the 500 ready designs. Each one is drawn on a canvas as a 1200×600
 * banner carrying the notification title, then uploaded as the campaign image, so every app shows the same
 * picture without having to know anything about designs. 1–50 are drawn here, 51–500 in noticeDesignsExtra.
 */
import { EXTRA_DESIGNS, EXTRA_LAYOUTS, paintExtra } from "./noticeDesignsExtra";
import { DESIGN_GROUPS, FONT, H, W, WHITE, art, box, brand, circle, isLight, line, title, type ArtName, type Ctx, type DesignGroup, type NoticeDesign, type Palette } from "./noticeDesignKit";

export { DESIGN_GROUPS, type DesignGroup, type NoticeDesign };
type Layout = "side" | "centre" | "band" | "card" | "split" | "ticket" | "frame";

${list.replace('// ── The 50 designs', '// ── Designs 1–50')}${lookup}// ── Layouts of designs 1–50 ───────────────────────────────────────────────

${painting}`;
main = one(main, 'export const NOTICE_DESIGNS: NoticeDesign[] = [', 'const FIRST_DESIGNS: NoticeDesign[] = [');
main = one(main, '\n];\n\nexport const noticeDesign = ', '\n];\n\n/** The numbers shown in the chooser are positions in this list: add new designs at the end only. */\nexport const NOTICE_DESIGNS: NoticeDesign[] = [...FIRST_DESIGNS, ...EXTRA_DESIGNS];\n\nexport const noticeDesign = ');
main = one(main, 'function paint(g: Ctx, design: NoticeDesign, text: string) {\n', 'function paint(g: Ctx, design: NoticeDesign, text: string) {\n  if ((EXTRA_LAYOUTS as readonly string[]).includes(design.layout)) return paintExtra(g, design, text);\n');
fs.writeFileSync('src/domain/noticeDesigns.ts', main);

let ex = fs.readFileSync('src/domain/noticeDesignsExtra.ts', 'utf8').replace(/\r\n/g, '\n');
ex = one(ex, 'import { H, W, WHITE, art, box, brand, circle, line, oval, poly, ring, star, title, type ArtName, type Ctx, type DesignGroup, type NoticeDesign, type Palette } from "./noticeDesignKit";', 'import { H, W, WHITE, art, box, brand, circle, isLight, line, oval, poly, ring, star, title, type ArtName, type Ctx, type Deco, type DesignGroup, type NoticeDesign, type Palette } from "./noticeDesignKit";');
ex = one(ex, 'export const DECOS = ["dots", "rings", "waves", "sparks", "stripes", "bubbles", "plain"] as const;\nexport type Deco = (typeof DECOS)[number];', 'const DECOS: Deco[] = ["dots", "rings", "waves", "sparks", "stripes", "bubbles", "plain"];');
ex = one(ex, `const light = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 165;
};

`, '');
ex = one(ex, 'const pale = light(p.c2);', 'const pale = isLight(p.c2);');
ex = one(ex, '\nexport { H, W };\n', '');
fs.writeFileSync('src/domain/noticeDesignsExtra.ts', ex);
