/**
 * Designs 51–500. Twelve more layouts, drawn with curated colour sets: every design is its own picture + layout
 * pair (never the same banner in another colour), the art always sits on a light "plate" so it stays readable,
 * and a quiet background pattern gives each one its own texture.
 */
import { H, W, WHITE, art, box, brand, circle, isLight, line, oval, poly, ring, star, title, type ArtName, type Ctx, type Deco, type DesignGroup, type NoticeDesign, type Palette } from "./noticeDesignKit";

export const EXTRA_LAYOUTS = ["orbit", "mirror", "arch", "corner", "poster", "crown", "floor", "tile", "stub", "diamond", "slant", "medal"] as const;
export type ExtraLayout = (typeof EXTRA_LAYOUTS)[number];
const LAYOUT_NAME: Record<ExtraLayout, string> = {
  orbit: "Orbit", mirror: "Mirror", arch: "Arch", corner: "Corner", poster: "Poster", crown: "Crown",
  floor: "Floor", tile: "Tile", stub: "Stub", diamond: "Diamond", slant: "Slant", medal: "Medal",
};
const DECOS: Deco[] = ["dots", "rings", "waves", "sparks", "stripes", "bubbles", "plain"];

// ── Colour sets: background (c1 → c2), title ink, art colours (a, b), plate under the art, deep ink for white areas ──

const t = (c1: string, c2: string, ink: string, a: string, b: string, plate: string, deep: string): Palette => ({ c1, c2, ink, a, b, plate, deep });
const CREAM_INK = "#fff4d6";
const THEMES = {
  crimson: t("#e0253a", "#a50e21", WHITE, "#d6162a", "#ffb020", "#fff1ee", "#8f0f1e"),
  wine: t("#8e1230", "#52081c", CREAM_INK, "#b3162b", "#e8950c", "#fff2e2", "#6b0d22"),
  blush: t("#fff7f7", "#ffe0e4", "#8f0f1e", "#d6162a", "#f59f00", "#ffffff", "#8f0f1e"),
  saffron: t("#ff8c1a", "#e5530a", WHITE, "#c92a2a", "#2f7a36", "#fff5e6", "#7a2e0e"),
  turmeric: t("#fff3bf", "#ffd43b", "#6b2d00", "#c92a2a", "#e8590c", "#fffdf2", "#6b2d00"),
  ivory: t("#fffdf6", "#f6ead2", "#6b1220", "#b3162b", "#c8860d", "#fff6e0", "#6b1220"),
  leaf: t("#1f8a5b", "#0d5636", WHITE, "#1f7a4d", "#e8950c", "#effaf1", "#0f5233"),
  mint: t("#f0fbf5", "#cfeedd", "#0f5233", "#1f7a4d", "#e8590c", "#ffffff", "#0f5233"),
  peacock: t("#0d8794", "#06535e", WHITE, "#0b6e79", "#f08c00", "#eafafb", "#06535e"),
  royal: t("#3346ab", "#1a2565", WHITE, "#2b3a8f", "#f08c00", "#eef1ff", "#1a2565"),
  azure: t("#f1f8ff", "#cfe7ff", "#123a63", "#1864ab", "#e8590c", "#ffffff", "#123a63"),
  plum: t("#6a2c91", "#3d1560", CREAM_INK, "#6a2c91", "#f08c00", "#f7efff", "#46186b"),
  lilac: t("#f8f2ff", "#e5d4fb", "#46186b", "#7048a8", "#e8590c", "#ffffff", "#46186b"),
  rose: t("#ef476f", "#c2255c", WHITE, "#c2255c", "#f59f00", "#fff0f5", "#8a1348"),
  petal: t("#fff2f8", "#ffd3e5", "#8a1348", "#d6336c", "#f59f00", "#ffffff", "#8a1348"),
  peach: t("#fff4ec", "#ffd5bd", "#7a2e0e", "#d9480f", "#e0253a", "#ffffff", "#7a2e0e"),
  terracotta: t("#c8511f", "#8f3310", CREAM_INK, "#a23c12", "#e8950c", "#fff1e8", "#7a2e0e"),
  pearl: t("#fbfcfd", "#e6eaf1", "#1f2937", "#d6162a", "#f59f00", "#ffffff", "#1f2937"),
  slate: t("#4b5b76", "#2c374b", WHITE, "#3c4a63", "#f08c00", "#f2f4f8", "#2c374b"),
  brick: t("#b02a1f", "#74130d", WHITE, "#b02a1f", "#e8950c", "#fff0ea", "#74130d"),
} satisfies Record<string, Palette>;
type ThemeName = keyof typeof THEMES;

// ── Background patterns ───────────────────────────────────────────────────

function deco(g: Ctx, kind: Deco, colour: string) {
  g.save();
  g.globalAlpha = 0.14;
  if (kind === "dots") for (let r = 0; r < 5; r++) for (let c = 0; c < 9; c++) { circle(g, 30 + c * 34, 440 + r * 34, 6, colour); circle(g, 1170 - c * 34, 26 + r * 34, 6, colour); }
  else if (kind === "rings") for (const r of [90, 150, 210, 270]) { ring(g, 0, 0, r, colour, 10); ring(g, 1200, 600, r * 0.75, colour, 8); }
  else if (kind === "waves") for (let i = 0; i < 4; i++) {
    g.beginPath();
    g.moveTo(0, 500 + i * 32);
    for (let x = 0; x < 1200; x += 200) g.quadraticCurveTo(x + 100, 455 + i * 32 + ((x / 200) % 2) * 90, x + 200, 500 + i * 32);
    g.strokeStyle = colour; g.lineWidth = 7; g.stroke();
  }
  else if (kind === "sparks") for (let i = 0; i < 22; i++) star(g, (i * 397) % 1170 + 15, (i * 223) % 570 + 15, 10 + (i % 4) * 5, 3 + (i % 3), 4, colour);
  else if (kind === "stripes") for (let i = 0; i < 9; i++) { line(g, [[-20, 40 + i * 28], [40 + i * 28, -20]], colour, 9); line(g, [[1220, 560 - i * 28], [1160 - i * 28, 620]], colour, 9); }
  else if (kind === "bubbles") for (const [x, y, r] of [[40, 60, 120], [1160, 80, 70], [1120, 560, 150], [180, 580, 60], [640, -30, 80]]) circle(g, x, y, r, colour);
  g.restore();
}

// ── The twelve layouts ────────────────────────────────────────────────────

const rect = (g: Ctx, x: number, y: number, w: number, h: number, radii: number | number[], fill: string | CanvasGradient) => { g.beginPath(); g.roundRect(x, y, w, h, radii); g.fillStyle = fill; g.fill(); };

export function paintExtra(g: Ctx, design: NoticeDesign, text: string) {
  const { pal: p, art: name } = design;
  const plate = p.plate ?? WHITE;
  const deep = p.deep ?? "#8f0f1e";
  const pale = isLight(p.c2);
  /** Lines and trims that must show against the background. */
  const trim = pale ? p.a : "#ffd666";
  const tag: [string, string] = pale ? ["#d6162a", WHITE] : [WHITE, "#b30f20"];
  const back = g.createLinearGradient(0, 0, W, H);
  back.addColorStop(0, p.c1);
  back.addColorStop(1, p.c2);
  g.fillStyle = back;
  g.fillRect(0, 0, W, H);
  deco(g, design.deco ?? "plain", pale ? p.a : WHITE);
  /** The art is painted as if on the plate, whatever the background is. */
  const draw = (x: number, y: number, size: number) => art(g, name, { ...p, c1: plate, c2: plate }, x, y, size);

  switch (design.layout as ExtraLayout) {
    case "orbit":
      ring(g, 915, 300, 272, pale ? p.a : "rgba(255,255,255,0.35)", 2);
      circle(g, 915, 300, 232, plate);
      circle(g, 723, 107, 17, trim);
      circle(g, 1107, 493, 11, trim);
      draw(915, 300, 330);
      brand(g, 76, 62, ...tag);
      title(g, text, 76, 316, 530, 320, p.ink, "left");
      box(g, 76, 518, 64, 10, 5, trim);
      box(g, 152, 518, 14, 10, 5, trim);
      break;
    case "mirror":
      circle(g, 285, 300, 236, plate);
      ring(g, 285, 300, 214, trim, 4);
      draw(285, 300, 310);
      brand(g, 590, 62, ...tag);
      title(g, text, 590, 320, 540, 320, p.ink, "left");
      box(g, 590, 518, 120, 10, 5, trim);
      break;
    case "arch":
      rect(g, 738, 66, 394, 560, [197, 197, 0, 0], trim);
      rect(g, 752, 80, 366, 546, [183, 183, 0, 0], plate);
      draw(935, 345, 300);
      brand(g, 76, 62, ...tag);
      title(g, text, 76, 322, 590, 320, p.ink, "left");
      line(g, [[76, 522], [668, 522]], trim, 3, [2, 14]);
      break;
    case "corner":
      circle(g, 1200, 0, 450, trim);
      circle(g, 1200, 0, 426, plate);
      draw(1000, 190, 300);
      brand(g, 70, 58, ...tag);
      box(g, 70, 262, 90, 10, 5, trim);
      title(g, text, 70, 424, 700, 250, p.ink, "left");
      break;
    case "poster":
      rect(g, 0, 0, 440, 600, [0, 220, 220, 0], plate);
      g.beginPath();
      g.arc(220, 300, 246, -Math.PI / 2, Math.PI / 2);
      g.strokeStyle = trim; g.lineWidth = 5; g.stroke();
      draw(215, 300, 320);
      brand(g, 536, 62, ...tag);
      title(g, text, 536, 324, 590, 320, p.ink, "left");
      for (let i = 0; i < 3; i++) circle(g, 546 + i * 30, 522, 8, trim);
      break;
    case "crown":
      circle(g, 600, 40, 292, plate);
      ring(g, 600, 40, 312, trim, 4);
      draw(600, 172, 270);
      title(g, text, 600, 444, 1040, 160, p.ink, "center");
      brand(g, 600, 534, ...tag, true);
      break;
    case "floor":
      circle(g, 600, 190, 168, plate);
      for (const d of [-1, 1]) {
        line(g, [[600 + d * 205, 190], [600 + d * 380, 190]], trim, 4);
        circle(g, 600 + d * 400, 190, 9, trim);
      }
      draw(600, 190, 270);
      rect(g, 48, 380, 1104, 260, [40, 40, 0, 0], WHITE);
      title(g, text, 600, 462, 1000, 130, deep, "center");
      brand(g, 600, 536, "#d6162a", WHITE, true);
      break;
    case "tile":
      rect(g, 40, 40, 1120, 520, 36, WHITE);
      rect(g, 744, 68, 388, 464, 28, plate);
      draw(938, 300, 320);
      box(g, 40, 130, 16, 340, 8, p.a);
      brand(g, 100, 92, "#d6162a", WHITE);
      title(g, text, 100, 328, 590, 300, deep, "left");
      box(g, 100, 508, 120, 10, 5, p.b);
      break;
    case "stub":
      rect(g, 54, 66, 1092, 468, 30, WHITE);
      rect(g, 54, 66, 366, 468, [30, 0, 0, 30], plate);
      for (const y of [66, 534]) circle(g, 420, y, 30, p.c1);
      line(g, [[420, 112], [420, 488]], p.a, 4, [3, 17]);
      draw(236, 300, 270);
      brand(g, 478, 112, "#d6162a", WHITE);
      title(g, text, 478, 322, 610, 270, deep, "left");
      box(g, 478, 478, 610, 3, 1, plate);
      for (let i = 0; i < 6; i++) circle(g, 1080 - i * 26, 138, 6, i % 2 ? p.b : p.a);
      break;
    case "diamond": {
      g.strokeStyle = trim;
      g.lineWidth = 3;
      g.beginPath(); g.roundRect(26, 26, W - 52, H - 52, 24); g.stroke();
      const shape = (r: number, fill: string) => poly(g, [[900, 300 - r], [900 + r, 300], [900, 300 + r], [900 - r, 300]], fill);
      shape(258, trim);
      shape(240, plate);
      draw(900, 300, 270);
      brand(g, 74, 70, ...tag);
      title(g, text, 74, 316, 530, 300, p.ink, "left");
      for (const dx of [0, 34, 68]) poly(g, [[88 + dx, 500], [100 + dx, 512], [88 + dx, 524], [76 + dx, 512]], trim);
      break;
    }
    case "slant":
      poly(g, [[760, 0], [1200, 0], [1200, 600], [640, 600]], plate);
      poly(g, [[722, 0], [744, 0], [624, 600], [602, 600]], trim);
      draw(938, 300, 330);
      brand(g, 68, 60, ...tag);
      title(g, text, 68, 320, 510, 330, p.ink, "left");
      box(g, 68, 520, 120, 10, 5, trim);
      break;
    case "medal":
      for (const dx of [-1, 1]) poly(g, [[920 + dx * 40, 420], [920 + dx * 175, 600], [920 + dx * 105, 565], [920 + dx * 60, 600], [920 - dx * 20, 450]], trim);
      for (let i = 0; i < 24; i++) { const a = (Math.PI * i) / 12; circle(g, 920 + Math.cos(a) * 224, 285 + Math.sin(a) * 224, 31, plate); }
      circle(g, 920, 285, 226, plate);
      ring(g, 920, 285, 204, trim, 4);
      draw(920, 285, 290);
      brand(g, 76, 62, ...tag);
      oval(g, 88, 520, 10, 10, trim);
      box(g, 110, 515, 130, 10, 5, trim);
      title(g, text, 76, 312, 520, 320, p.ink, "left");
      break;
  }
}

// ── The list ──────────────────────────────────────────────────────────────

interface Family { group: DesignGroup; count: number; themes: ThemeName[]; arts: [ArtName, string][] }
const FAMILIES: Family[] = [
  {
    group: "Festival", count: 126,
    themes: ["wine", "turmeric", "plum", "ivory", "crimson", "mint", "saffron", "petal", "royal", "peach", "leaf", "blush", "brick", "lilac"],
    arts: [["pongal", "Pongal pot"], ["sunpot", "Sun pot"], ["cane", "Sugarcane"], ["kolam", "Kolam"], ["diya", "Deepavali lamp"], ["diyas", "Three lamps"], ["fireworks", "Crackers"], ["confetti", "Confetti"], ["tree", "Christmas tree"], ["crescent", "Crescent moon"], ["flag", "Tricolour"], ["garland", "Garland"], ["leaves", "Mango leaves"], ["balloons", "Balloons"]],
  },
  {
    group: "Offer", count: 90,
    themes: ["crimson", "blush", "wine", "turmeric", "rose", "ivory", "plum", "peach", "peacock", "petal", "brick", "pearl"],
    arts: [["percent", "Percent"], ["burst", "Offer burst"], ["gift", "Gift box"], ["coins", "Coins"], ["tag", "Price tag"], ["ribbon", "Prize ribbon"], ["bolt", "Flash"], ["bag", "Shopping bag"], ["trophy", "Trophy"], ["piggy", "Piggy bank"]],
  },
  {
    group: "Travel", count: 90,
    themes: ["azure", "crimson", "peacock", "peach", "royal", "mint", "terracotta", "blush", "leaf", "ivory", "slate", "turmeric"],
    arts: [["road", "Open road"], ["skyline", "City"], ["hills", "Hills"], ["gopuram", "Temple"], ["car", "Cab"], ["pins", "Pickup to drop"], ["route", "Route"], ["sunrise", "Sunrise"], ["plane", "Airport"]],
  },
  {
    group: "Notice", count: 90,
    themes: ["blush", "crimson", "pearl", "royal", "ivory", "peacock", "azure", "wine", "lilac", "slate", "mint", "peach"],
    arts: [["megaphone", "Announcement"], ["bell", "Bell"], ["calendar", "Calendar"], ["document", "Documents"], ["envelope", "Letter"], ["clock", "Clock"], ["info", "Information"], ["tick", "Verified"], ["star", "Star"], ["chat", "Message"]],
  },
  {
    group: "Warning", count: 54,
    themes: ["turmeric", "brick", "peach", "crimson", "ivory", "terracotta", "blush", "wine", "pearl", "saffron"],
    arts: [["alert", "Warning sign"], ["stop", "Stop"], ["warnshield", "Safety"], ["speed", "Speed limit"], ["wallet", "Payment"], ["lock", "Locked"]],
  },
];

/** Round by round, art by art, so neighbours in the chooser differ in picture, layout and colour. */
export const EXTRA_DESIGNS: NoticeDesign[] = FAMILIES.flatMap((family) =>
  Array.from({ length: family.count }, (_, n) => {
    const i = n % family.arts.length;
    const round = Math.floor(n / family.arts.length);
    const [artName, label] = family.arts[i];
    const layout = EXTRA_LAYOUTS[(i + round) % EXTRA_LAYOUTS.length];
    return {
      id: `x-${artName}-${layout}`,
      name: `${label} · ${LAYOUT_NAME[layout]}`,
      group: family.group,
      layout,
      art: artName,
      pal: THEMES[family.themes[(i * 3 + round) % family.themes.length]],
      deco: DECOS[(i + round * 3) % DECOS.length],
    };
  }),
);
