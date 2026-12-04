/**
 * Communication › Create notification: the 50 ready designs. Each one is drawn on a canvas as a 1200×600
 * banner carrying the notification title, then uploaded as the campaign image, so every app shows the same
 * picture without having to know anything about designs.
 */

export const DESIGN_GROUPS = ["Festival", "Offer", "Travel", "Notice", "Warning"] as const;
export type DesignGroup = (typeof DESIGN_GROUPS)[number];

type Layout = "side" | "centre" | "band" | "card" | "split" | "ticket" | "frame";
type Ctx = CanvasRenderingContext2D;
/** a = main art colour, b = second art colour, ink = title colour, c1 → c2 = background. */
interface Palette { c1: string; c2: string; ink: string; a: string; b: string }
export interface NoticeDesign { id: string; name: string; group: DesignGroup; layout: Layout; art: ArtName; pal: Palette }

const W = 1200;
const H = 600;
const FONT = `"Poppins", "Admin Tamil", "Nirmala UI", sans-serif`;
const WHITE = "#ffffff";

// ── Shapes ────────────────────────────────────────────────────────────────

const circle = (g: Ctx, x: number, y: number, r: number, fill: string) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); };
const ring = (g: Ctx, x: number, y: number, r: number, stroke: string, w: number) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.strokeStyle = stroke; g.lineWidth = w; g.stroke(); };
const box = (g: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = fill; g.fill(); };
function poly(g: Ctx, points: [number, number][], fill: string) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}
function line(g: Ctx, points: [number, number][], stroke: string, w: number, dash: number[] = []) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.strokeStyle = stroke;
  g.lineWidth = w;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.setLineDash(dash);
  g.stroke();
  g.setLineDash([]);
}
function oval(g: Ctx, x: number, y: number, rx: number, ry: number, fill: string, turn = 0) { g.beginPath(); g.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); }
function star(g: Ctx, x: number, y: number, outer: number, inner: number, points: number, fill: string) {
  poly(g, Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const t = (Math.PI * i) / points - Math.PI / 2;
    return [x + r * Math.cos(t), y + r * Math.sin(t)] as [number, number];
  }), fill);
}
function label(g: Ctx, text: string, x: number, y: number, size: number, fill: string) {
  g.fillStyle = fill;
  g.font = `800 ${size}px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, x, y);
}

// ── Art: each is drawn around (0, 0) inside a 400 × 400 box ───────────────

type Art = (g: Ctx, p: Palette) => void;

const firework = (g: Ctx, x: number, y: number, r: number, colour: string) => {
  for (let i = 0; i < 14; i++) {
    const t = (Math.PI * 2 * i) / 14;
    line(g, [[x + Math.cos(t) * r * 0.35, y + Math.sin(t) * r * 0.35], [x + Math.cos(t) * r * 0.82, y + Math.sin(t) * r * 0.82]], colour, Math.max(4, r * 0.06));
    circle(g, x + Math.cos(t) * r, y + Math.sin(t) * r, Math.max(3, r * 0.05), colour);
  }
};
const lamp = (g: Ctx, x: number, y: number, s: number, p: Palette) => {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  oval(g, 0, -75, 62, 92, "rgba(255,214,102,0.22)");
  g.beginPath();
  g.moveTo(0, -135);
  g.bezierCurveTo(46, -80, 38, -24, 0, -18);
  g.bezierCurveTo(-38, -24, -46, -80, 0, -135);
  g.fillStyle = "#ffb020";
  g.fill();
  oval(g, 0, -46, 13, 27, "#fff1b8");
  g.beginPath();
  g.moveTo(-125, 0);
  g.quadraticCurveTo(0, 120, 125, 0);
  g.closePath();
  g.fillStyle = p.a;
  g.fill();
  oval(g, 0, 0, 125, 20, p.b);
  for (let i = -3; i <= 3; i++) circle(g, i * 25, 32 + (9 - i * i) * 2, 7, p.b);
  g.restore();
};
const caneStalk = (g: Ctx, x: number, lean: number) => {
  line(g, [[x, 190], [x + lean, -150]], "#6f9f2f", 24);
  for (let i = 1; i < 6; i++) {
    const k = i / 6;
    line(g, [[x + lean * k - 14, 190 - 340 * k], [x + lean * k + 14, 190 - 340 * k]], "#d8e8a8", 6);
  }
  for (const d of [-1, 1]) {
    g.beginPath();
    g.moveTo(x + lean, -150);
    g.quadraticCurveTo(x + lean + d * 60, -215, x + lean + d * 110, -150);
    g.quadraticCurveTo(x + lean + d * 52, -178, x + lean, -150);
    g.fillStyle = "#4f8a2a";
    g.fill();
  }
};
const pot = (g: Ctx, p: Palette) => {
  oval(g, 0, 55, 128, 112, p.a);
  box(g, -78, -78, 156, 48, 14, p.a);
  box(g, -94, -92, 188, 24, 12, p.b);
  oval(g, 0, -96, 74, 22, "#fffdf4");
  for (const [x, r] of [[-70, 24], [-34, 34], [8, 30], [48, 34], [80, 20]]) circle(g, x, -104, r, "#fffdf4");
  line(g, [[-122, 26], [-60, 48], [0, 26], [60, 48], [122, 26]], p.b, 11);
  line(g, [[-118, 82], [118, 82]], p.b, 9);
  for (let i = -3; i <= 3; i++) circle(g, i * 30, 106, 7, WHITE);
};
const kolam = (g: Ctx, p: Palette) => {
  for (let i = 0; i < 8; i++) {
    g.save();
    g.rotate((Math.PI / 4) * i);
    oval(g, 0, -104, 38, 78, i % 2 ? p.b : p.a);
    circle(g, 0, -192, 11, p.a);
    g.restore();
  }
  ring(g, 0, 0, 62, p.b, 10);
  circle(g, 0, 0, 38, p.a);
  circle(g, 0, 0, 15, WHITE);
  for (let i = 0; i < 16; i++) { const t = (Math.PI * 2 * i) / 16; circle(g, Math.cos(t) * 165, Math.sin(t) * 165, 6, p.b); }
};
const car = (g: Ctx, p: Palette) => {
  poly(g, [[-110, -20], [-62, -96], [66, -96], [122, -20]], p.a);
  poly(g, [[-82, -26], [-48, -78], [-8, -78], [-8, -26]], WHITE);
  poly(g, [[12, -26], [12, -78], [52, -78], [90, -26]], WHITE);
  box(g, -180, -30, 360, 92, 34, p.a);
  box(g, 148, 0, 28, 22, 8, "#ffd666");
  box(g, -176, 0, 22, 22, 8, p.b);
  for (const x of [-104, 108]) { circle(g, x, 66, 46, "#43303a"); circle(g, x, 66, 19, "#e8e1e4"); }
  line(g, [[-200, 122], [200, 122]], p.b, 9);
};
const bell = (g: Ctx, p: Palette) => {
  circle(g, 0, -140, 24, p.a);
  g.beginPath();
  g.moveTo(-150, 90);
  g.bezierCurveTo(-92, 40, -122, -130, 0, -135);
  g.bezierCurveTo(122, -130, 92, 40, 150, 90);
  g.closePath();
  g.fillStyle = p.a;
  g.fill();
  box(g, -168, 82, 336, 34, 17, p.a);
  circle(g, 0, 142, 32, p.b);
  for (const d of [-1, 1]) { line(g, [[d * 158, -92], [d * 188, -48]], p.b, 13); line(g, [[d * 124, -128], [d * 144, -164]], p.b, 13); }
};
const shield = (g: Ctx, p: Palette, mark: string) => {
  g.beginPath();
  g.moveTo(0, -170);
  g.quadraticCurveTo(70, -122, 148, -118);
  g.quadraticCurveTo(160, 92, 0, 180);
  g.quadraticCurveTo(-160, 92, -148, -118);
  g.quadraticCurveTo(-70, -122, 0, -170);
  g.fillStyle = p.a;
  g.fill();
  if (mark === "tick") line(g, [[-64, 2], [-16, 52], [72, -50]], WHITE, 32);
  else label(g, mark, 0, 6, 170, WHITE);
};
const pin = (g: Ctx, x: number, y: number, r: number, colour: string) => {
  poly(g, [[x - r * 0.86, y + r * 0.5], [x, y + r * 2], [x + r * 0.86, y + r * 0.5]], colour);
  circle(g, x, y, r, colour);
  circle(g, x, y, r * 0.42, WHITE);
};

const ART = {
  pongal: (g, p) => { circle(g, 0, -120, 82, "rgba(255,196,61,0.55)"); pot(g, p); for (const x of [-60, 0, 60]) poly(g, [[x - 26, 182], [x, 142], [x + 26, 182]], "#ff9f1c"); },
  sunpot: (g, p) => { for (let i = 0; i < 18; i++) { const t = (Math.PI * 2 * i) / 18; line(g, [[Math.cos(t) * 160, Math.sin(t) * 160 - 20], [Math.cos(t) * 196, Math.sin(t) * 196 - 20]], "#ffb020", 12); } circle(g, 0, -20, 145, "#ffd666"); g.save(); g.translate(0, 18); g.scale(0.82, 0.82); pot(g, p); g.restore(); },
  cane: (g, p) => { caneStalk(g, -130, -26); caneStalk(g, 130, 26); g.save(); g.translate(0, 62); g.scale(0.72, 0.72); pot(g, p); g.restore(); },
  kolam,
  diya: (g, p) => { lamp(g, 0, 70, 1.35, p); for (const [x, y] of [[-170, -100], [160, -140], [180, 10]]) star(g, x, y, 22, 7, 4, p.b); },
  diyas: (g, p) => { lamp(g, -128, 60, 0.7, p); lamp(g, 128, 60, 0.7, p); lamp(g, 0, 105, 0.92, p); },
  fireworks: (g, p) => { firework(g, -70, -50, 120, p.a); firework(g, 105, 40, 92, p.b); firework(g, 80, -130, 60, WHITE); firework(g, -110, 120, 52, p.b); },
  confetti: (g, p) => {
    const colours = [p.a, p.b, "#ffb020", "#2f9e6e"];
    for (let i = 0; i < 60; i++) {
      g.save();
      g.translate(((i * 137) % 390) - 195, ((i * 89) % 390) - 195);
      g.rotate((i * 47) % 6);
      if (i % 3) box(g, -13, -6, 26, 12, 3, colours[i % 4]);
      else circle(g, 0, 0, 9, colours[i % 4]);
      g.restore();
    }
    star(g, 0, 0, 96, 42, 5, p.a);
  },
  tree: (g, p) => {
    box(g, -22, 130, 44, 55, 8, "#8a5a3b");
    for (const [top, half] of [[-70, 150], [-130, 120], [-182, 88]]) poly(g, [[0, top - 4], [half, top + 118 + (half === 150 ? 82 : 40)], [-half, top + 118 + (half === 150 ? 82 : 40)]], p.a);
    for (const [x, y] of [[-40, -40], [45, 20], [-60, 80], [20, 110], [10, -90], [75, 100]]) circle(g, x, y, 14, p.b);
    star(g, 0, -178, 34, 14, 5, "#ffd666");
  },
  crescent: (g, p) => {
    g.save();
    g.beginPath();
    g.arc(-20, 0, 155, 0, Math.PI * 2);
    g.arc(42, -34, 132, 0, Math.PI * 2, true);
    g.fillStyle = p.a;
    g.fill("evenodd");
    g.restore();
    star(g, 90, -30, 52, 22, 5, p.b);
    for (const [x, y, r] of [[140, -140, 18], [160, 90, 14], [-160, -150, 12]]) star(g, x, y, r, r * 0.4, 4, p.b);
  },
  flag: (g) => {
    line(g, [[-150, -180], [-150, 180]], "#8a6d3b", 16);
    circle(g, -150, -190, 16, "#d4a017");
    for (const [y, colour] of [[-160, "#ff9933"], [-90, WHITE], [-20, "#138808"]] as const) {
      g.beginPath();
      g.moveTo(-142, y);
      g.bezierCurveTo(-40, y - 38, 60, y + 38, 170, y);
      g.lineTo(170, y + 70);
      g.bezierCurveTo(60, y + 108, -40, y + 32, -142, y + 70);
      g.closePath();
      g.fillStyle = colour;
      g.fill();
    }
    ring(g, 10, -55, 27, "#0b3d91", 5);
    for (let i = 0; i < 12; i++) { const t = (Math.PI * i) / 12; line(g, [[10 - Math.cos(t) * 27, -55 - Math.sin(t) * 27], [10 + Math.cos(t) * 27, -55 + Math.sin(t) * 27]], "#0b3d91", 2); }
  },
  garland: (g, p) => {
    for (const [drop, shift] of [[190, 0], [70, -20]]) {
      for (let i = 0; i <= 14; i++) {
        const k = i / 14;
        const x = -190 + 380 * k;
        const y = -150 + shift + drop * 4 * k * (1 - k) * 0.9;
        circle(g, x, y, 24, i % 2 ? p.a : p.b);
        circle(g, x, y, 9, "#fff3c4");
      }
    }
    for (const x of [-150, -75, 0, 75, 150]) oval(g, x, 112, 24, 66, "#3f8f3f", x / 900);
  },
  leaves: (g, p) => {
    line(g, [[-195, -150], [195, -150]], "#b8860b", 12);
    for (let i = 0; i < 6; i++) oval(g, -165 + i * 66, -70 + (i % 2) * 14, 28, 86, i % 2 ? "#3f8f3f" : "#2f7a36");
    for (let i = 0; i < 7; i++) circle(g, -190 + i * 64, -150, 24, i % 2 ? p.a : p.b);
    g.save(); g.translate(0, 112); g.scale(0.55, 0.55); pot(g, p); g.restore();
  },
  balloons: (g, p) => {
    for (const [x, y, colour] of [[-95, -45, p.a], [90, -70, p.b], [0, -120, "#ffb020"]] as const) {
      line(g, [[x, y + 92], [x * 0.25, 180]], "rgba(120,90,100,0.6)", 4);
      oval(g, x, y, 72, 90, colour);
      oval(g, x - 24, y - 32, 14, 24, "rgba(255,255,255,0.45)", 0.5);
      poly(g, [[x - 13, y + 100], [x, y + 86], [x + 13, y + 100]], colour);
    }
  },
  percent: (g, p) => { star(g, 0, 0, 190, 158, 18, p.a); ring(g, 0, 0, 128, p.b, 8); label(g, "%", 0, 6, 170, WHITE); },
  burst: (g, p) => { star(g, 0, 0, 195, 130, 14, p.b); star(g, 0, 0, 160, 120, 14, p.a); label(g, "OFFER", 0, 4, 64, WHITE); },
  gift: (g, p) => {
    box(g, -140, -30, 280, 200, 16, p.a);
    box(g, -165, -82, 330, 66, 14, p.a);
    box(g, -28, -82, 56, 252, 4, p.b);
    box(g, -165, -22, 330, 8, 2, "rgba(0,0,0,0.12)");
    for (const d of [-1, 1]) { oval(g, d * 52, -120, 58, 32, p.b, d * 0.45); oval(g, d * 50, -118, 28, 13, p.a, d * 0.45); }
    circle(g, 0, -92, 26, p.b);
  },
  coins: (g, p) => {
    for (const [x, n] of [[-110, 3], [10, 6], [130, 4]]) for (let i = 0; i < n; i++) { oval(g, x, 150 - i * 36, 66, 24, "#c8860d"); oval(g, x, 140 - i * 36, 66, 24, "#ffc53d"); }
    circle(g, -80, -100, 74, "#ffc53d"); ring(g, -80, -100, 54, "#c8860d", 8); label(g, "₹", -80, -96, 76, p.a);
  },
  tag: (g, p) => {
    g.save(); g.rotate(-0.28);
    poly(g, [[-185, 0], [-90, -105], [175, -105], [175, 105], [-90, 105]], p.a);
    circle(g, -108, 0, 26, WHITE);
    label(g, "₹", 50, 4, 138, WHITE);
    g.restore();
    line(g, [[-150, 50], [-190, 150], [-120, 185]], p.b, 9);
  },
  ribbon: (g, p) => {
    poly(g, [[-90, 20], [-150, 190], [-92, 160], [-58, 195], [-10, 60]], p.b);
    poly(g, [[90, 20], [150, 190], [92, 160], [58, 195], [10, 60]], p.b);
    star(g, 0, -40, 150, 128, 24, p.a); circle(g, 0, -40, 95, WHITE); star(g, 0, -40, 64, 28, 5, p.a);
  },
  bolt: (g, p) => { circle(g, 0, 0, 180, p.b); poly(g, [[34, -165], [-92, 22], [-8, 22], [-38, 165], [96, -34], [8, -34]], p.a); },
  road: (g, p) => {
    circle(g, 0, -95, 70, "#ffc53d");
    poly(g, [[-190, 180], [-34, -40], [34, -40], [190, 180]], "#6b5560");
    for (const [y, w, len] of [[-24, 5, 20], [22, 9, 34], [92, 14, 52]]) line(g, [[0, y], [0, y + len]], WHITE, w);
    poly(g, [[-200, -40], [-110, -105], [-36, -40]], "#3aa675");
    poly(g, [[200, -40], [100, -120], [36, -40]], "#1f7a4d");
  },
  skyline: (g, p) => {
    for (const [x, w, h] of [[-190, 62, 170], [-122, 78, 260], [-38, 66, 205], [34, 82, 310], [124, 66, 190]]) {
      box(g, x, 160 - h, w, h, 8, x % 4 ? p.a : p.b);
      for (let y = 185 - h; y < 120; y += 42) for (let k = x + 14; k < x + w - 14; k += 26) box(g, k, y, 12, 18, 3, "rgba(255,255,255,0.75)");
    }
    line(g, [[-200, 166], [200, 166]], p.b, 11);
  },
  hills: (g, p) => {
    circle(g, 85, -90, 52, "#ffc53d");
    poly(g, [[-200, 150], [-60, -80], [80, 150]], p.a);
    poly(g, [[-88, -34], [-60, -80], [-32, -34], [-48, -46], [-60, -30], [-72, -46]], WHITE);
    poly(g, [[-60, 150], [90, -20], [200, 150]], p.b);
    line(g, [[-200, 154], [200, 154]], p.b, 10);
    line(g, [[-140, 190], [-30, 160], [60, 190], [150, 165]], p.a, 8, [22, 20]);
  },
  gopuram: (g, p) => {
    const tiers = [[300, 110], [252, 56], [206, 6], [162, -42], [120, -88]];
    tiers.forEach(([w, y], i) => { box(g, -w / 2, y, w, 52, 6, i % 2 ? p.b : p.a); for (let x = -w / 2 + 24; x < w / 2 - 10; x += 40) box(g, x, y + 14, 14, 24, 7, "rgba(255,255,255,0.7)"); });
    box(g, -62, -118, 124, 32, 16, p.b);
    for (const x of [-40, 0, 40]) { circle(g, x, -130, 12, "#ffc53d"); line(g, [[x, -140], [x, -166]], "#ffc53d", 6); }
    g.beginPath(); g.roundRect(-26, 114, 52, 66, [26, 26, 0, 0]); g.fillStyle = "#5c1a22"; g.fill();
    line(g, [[-190, 182], [190, 182]], p.b, 10);
  },
  car,
  pins: (g, p) => { line(g, [[-125, 75], [-40, 160], [60, 30], [128, 5]], p.b, 10, [18, 20]); pin(g, -128, -45, 58, p.a); pin(g, 122, -135, 70, p.b); },
  route: (g, p) => {
    g.beginPath(); g.moveTo(-140, 140); g.bezierCurveTo(60, 150, -170, -50, 20, -40); g.bezierCurveTo(190, -30, 60, -140, 140, -140);
    g.strokeStyle = p.b; g.lineWidth = 22; g.lineCap = "round"; g.stroke();
    g.setLineDash([2, 28]); g.strokeStyle = WHITE; g.lineWidth = 8; g.stroke(); g.setLineDash([]);
    circle(g, -150, 140, 32, p.a); circle(g, -150, 140, 12, WHITE); pin(g, 142, -185, 46, p.a);
  },
  sunrise: (g, p) => {
    for (let i = 0; i <= 10; i++) { const t = Math.PI + (Math.PI * i) / 10; line(g, [[Math.cos(t) * 145, 30 + Math.sin(t) * 145], [Math.cos(t) * 190, 30 + Math.sin(t) * 190]], p.b, 12); }
    g.beginPath(); g.arc(0, 30, 120, Math.PI, 0); g.fillStyle = p.a; g.fill();
    for (const [y, half] of [[46, 190], [86, 140], [126, 90], [166, 46]]) line(g, [[-half, y], [half, y]], p.b, 13);
  },
  plane: (g, p) => {
    g.save(); g.rotate(-0.4);
    poly(g, [[-30, -18], [10, -150], [52, -150], [38, -18]], p.b);
    poly(g, [[-30, 18], [10, 150], [52, 150], [38, 18]], p.b);
    poly(g, [[-140, -14], [-122, -76], [-96, -76], [-88, -14]], p.b);
    box(g, -165, -30, 330, 60, 30, p.a);
    for (let x = -60; x <= 100; x += 32) circle(g, x, -6, 8, WHITE);
    g.restore();
    line(g, [[-190, 175], [-40, 120]], p.b, 8, [16, 20]);
  },
  megaphone: (g, p) => {
    poly(g, [[-90, -48], [90, -150], [90, 130], [-90, 48]], p.a);
    box(g, -165, -52, 82, 104, 18, p.b);
    box(g, 84, -160, 36, 300, 18, p.b);
    box(g, -110, 44, 46, 112, 14, p.a);
    for (const [y, dy] of [[-80, -34], [-10, 0], [60, 34]]) line(g, [[148, y], [192, y + dy]], p.a, 14);
  },
  bell,
  calendar: (g, p) => {
    box(g, -160, -130, 320, 300, 30, WHITE);
    g.beginPath(); g.roundRect(-160, -130, 320, 84, [30, 30, 0, 0]); g.fillStyle = p.a; g.fill();
    for (const x of [-84, 84]) box(g, x - 13, -168, 26, 72, 13, p.b);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) box(g, -126 + c * 68, -14 + r * 56, 44, 36, 9, r === 1 && c === 2 ? p.a : "#eee3e6");
    ring(g, 0, 20, 188, "rgba(0,0,0,0.05)", 6);
  },
  document: (g, p) => {
    g.save(); g.rotate(-0.07);
    box(g, -125, -170, 250, 330, 20, WHITE);
    poly(g, [[55, -170], [125, -100], [55, -100]], p.b);
    for (let i = 0; i < 5; i++) box(g, -88, -64 + i * 40, i % 2 ? 140 : 176, 17, 8, "#e7dade");
    box(g, -88, -128, 100, 26, 10, p.a);
    g.restore();
    circle(g, 100, 112, 62, p.a); line(g, [[72, 112], [94, 134], [130, 92]], WHITE, 18);
  },
  envelope: (g, p) => {
    box(g, -125, -165, 250, 220, 14, WHITE);
    for (let i = 0; i < 3; i++) box(g, -90, -128 + i * 36, i === 2 ? 110 : 180, 15, 7, "#e7dade");
    box(g, -175, -45, 350, 220, 22, p.a);
    poly(g, [[-172, -40], [0, 82], [172, -40]], p.b);
    line(g, [[-170, 168], [-40, 62]], p.b, 8); line(g, [[170, 168], [40, 62]], p.b, 8);
  },
  clock: (g, p) => {
    circle(g, 0, 0, 180, p.a); circle(g, 0, 0, 146, WHITE);
    for (let i = 0; i < 12; i++) { const t = (Math.PI * i) / 6; line(g, [[Math.cos(t) * 114, Math.sin(t) * 114], [Math.cos(t) * 130, Math.sin(t) * 130]], p.b, i % 3 ? 7 : 13); }
    line(g, [[0, -92], [0, 0], [66, 38]], p.b, 18); circle(g, 0, 0, 18, p.a);
  },
  info: (g, p) => { circle(g, 0, 0, 180, "rgba(255,255,255,0.35)"); circle(g, 0, 0, 145, p.a); circle(g, 0, -68, 24, WHITE); box(g, -23, -24, 46, 116, 23, WHITE); },
  tick: (g, p) => shield(g, p, "tick"),
  star: (g, p) => { star(g, 0, 0, 170, 74, 5, p.a); for (const [x, y, r] of [[-150, -130, 38], [155, -100, 28], [135, 135, 34], [-140, 125, 22]]) star(g, x, y, r, r * 0.42, 5, p.b); },
  chat: (g, p) => {
    box(g, -180, -140, 280, 180, 40, p.a);
    poly(g, [[-130, 30], [-140, 100], [-60, 34]], p.a);
    for (const x of [-100, -40, 20]) circle(g, x, -50, 19, WHITE);
    box(g, -30, 10, 210, 130, 36, p.b);
    poly(g, [[110, 130], [146, 188], [64, 136]], p.b);
    for (let i = 0; i < 2; i++) box(g, 8, 48 + i * 40, i ? 90 : 134, 17, 8, WHITE);
  },
  alert: (g, p) => {
    g.beginPath(); g.moveTo(0, -160); g.lineTo(178, 145); g.lineTo(-178, 145); g.closePath();
    g.lineJoin = "round"; g.lineWidth = 46; g.strokeStyle = p.a; g.stroke(); g.fillStyle = p.a; g.fill();
    box(g, -22, -72, 44, 128, 22, p.b); circle(g, 0, 100, 25, p.b);
  },
  stop: (g, p) => {
    const oct = (r: number): [number, number][] => Array.from({ length: 8 }, (_, i) => [Math.cos(Math.PI / 8 + (Math.PI / 4) * i) * r, Math.sin(Math.PI / 8 + (Math.PI / 4) * i) * r]);
    poly(g, oct(190), p.a); poly(g, oct(166), WHITE); poly(g, oct(148), p.a); label(g, "STOP", 0, 5, 82, WHITE);
  },
  warnshield: (g, p) => shield(g, p, "!"),
  speed: (g, p) => {
    circle(g, 0, 0, 185, WHITE); ring(g, 0, 0, 160, p.a, 40);
    label(g, "60", 0, 4, 130, "#43303a");
    for (const y of [-60, 0, 60]) line(g, [[-215, y], [-196, y]], p.b, 12);
  },
  wallet: (g, p) => {
    box(g, -140, -150, 250, 120, 16, "#ffc53d");
    box(g, -175, -90, 350, 245, 36, p.a);
    box(g, 40, -15, 150, 96, 28, p.b);
    circle(g, 88, 33, 21, WHITE);
    label(g, "₹", -76, 40, 110, WHITE);
  },
  lock: (g, p) => {
    g.beginPath(); g.arc(0, -55, 88, Math.PI, 0); g.lineTo(88, 10); g.moveTo(-88, -55); g.lineTo(-88, 10);
    g.strokeStyle = p.b; g.lineWidth = 40; g.lineCap = "butt"; g.stroke();
    box(g, -140, -15, 280, 195, 36, p.a);
    circle(g, 0, 62, 31, WHITE); box(g, -13, 66, 26, 66, 12, WHITE);
  },
} satisfies Record<string, Art>;
type ArtName = keyof typeof ART;

// ── The 50 designs ────────────────────────────────────────────────────────

const pal = (c1: string, c2: string, ink: string, a: string, b: string): Palette => ({ c1, c2, ink, a, b });
const RED = pal("#e0253a", "#a80f22", WHITE, "#ffffff", "#ffd666");
const SOFT = pal("#fff6f6", "#ffe3e6", "#8f0f1e", "#d6162a", "#ff9f1c");
const GOLD = pal("#fff8e1", "#ffe6a8", "#8a3b00", "#e8590c", "#c92a2a");
const MAROON = pal("#8e1230", "#560a1e", "#fff4d6", "#e8590c", "#ffc53d");
const GREEN = pal("#f1faf0", "#d6efd2", "#1f5c26", "#c92a2a", "#2f7a36");
const FOREST = pal("#1f7a4d", "#0f5233", WHITE, "#e0253a", "#ffd666");
const VIOLET = pal("#5b2a86", "#3a1560", "#fff4d6", "#ff7a1a", "#ffc53d");
const INDIGO = pal("#2b3a8f", "#18235c", WHITE, "#ff6b6b", "#ffd666");
const TEAL = pal("#0d7f8c", "#075862", WHITE, "#ff8a3d", "#ffe08a");
const SKY = pal("#eef7ff", "#d3e9ff", "#123a63", "#d6162a", "#2b7bd4");
const PEACH = pal("#fff1e8", "#ffd8c2", "#7a2e0e", "#d9480f", "#e0253a");
const ROSE = pal("#fff0f6", "#ffd6e7", "#8a1348", "#d6336c", "#f59f00");
const SUN = pal("#ffd43b", "#ffab0f", "#5c2600", "#c92a2a", "#ffffff");
const ORANGE = pal("#ff7a1a", "#e8470a", WHITE, "#8e1230", "#ffe08a");
const CREAM = pal("#fffdf7", "#f7efdc", "#6b1220", "#b3162b", "#c8860d");
const GREY = pal("#f7f8fa", "#e7eaf0", "#1f2937", "#d6162a", "#8b97a8");

const d = (id: string, name: string, group: DesignGroup, layout: Layout, art: ArtName, colours: Palette): NoticeDesign => ({ id, name, group, layout, art, pal: colours });

export const NOTICE_DESIGNS: NoticeDesign[] = [
  d("pongal-pot", "Pongal pot", "Festival", "side", "pongal", GOLD),
  d("pongal-sun", "Pongal sunrise", "Festival", "split", "sunpot", pal("#d9480f", "#a83000", WHITE, "#c92a2a", "#8a3b00")),
  d("pongal-cane", "Sugarcane", "Festival", "band", "cane", GREEN),
  d("pongal-kolam", "Kolam", "Festival", "frame", "kolam", CREAM),
  d("diwali-lamp", "Deepavali lamp", "Festival", "side", "diya", MAROON),
  d("diwali-row", "Three lamps", "Festival", "centre", "diyas", VIOLET),
  d("diwali-crackers", "Crackers", "Festival", "split", "fireworks", pal("#7a1030", "#4a0820", "#fff4d6", "#d6162a", "#e8890c")),
  d("newyear-sky", "New Year sky", "Festival", "side", "fireworks", INDIGO),
  d("newyear-party", "New Year party", "Festival", "card", "confetti", RED),
  d("christmas", "Christmas tree", "Festival", "side", "tree", pal("#b51f2e", "#7d0f1c", WHITE, "#1f7a4d", "#ffd666")),
  d("ramzan", "Ramzan moon", "Festival", "side", "crescent", { ...FOREST, a: "#ffd666", b: "#ffffff" }),
  d("independence", "Tricolour", "Festival", "card", "flag", pal("#ff9933", "#138808", "#0b3d91", "#ff9933", "#138808")),
  d("pooja-flowers", "Flower garland", "Festival", "band", "garland", PEACH),
  d("tamil-newyear", "Mango leaves", "Festival", "frame", "leaves", pal("#fffbea", "#fff0b8", "#5c3a00", "#e8590c", "#f59f00")),

  d("offer-percent", "Big percent", "Offer", "side", "percent", pal("#e0253a", "#a80f22", WHITE, "#ff9f1c", "#fff4d6")),
  d("offer-burst", "Offer burst", "Offer", "split", "burst", pal("#a80f22", "#7d0716", WHITE, "#d6162a", "#ffc53d")),
  d("offer-gift", "Gift box", "Offer", "card", "gift", pal("#ff6b81", "#d6336c", "#7a0f2b", "#d6162a", "#ffc53d")),
  d("offer-ticket", "Coupon ticket", "Offer", "ticket", "percent", SOFT),
  d("offer-coins", "Save money", "Offer", "side", "coins", SOFT),
  d("offer-tag", "Price tag", "Offer", "side", "tag", SUN),
  d("offer-ribbon", "Prize ribbon", "Offer", "centre", "ribbon", RED),
  d("offer-flash", "Flash deal", "Offer", "side", "bolt", pal("#c9152b", "#8f0a1b", WHITE, "#d6162a", "#ffd43b")),
  d("offer-party", "Celebration", "Offer", "frame", "balloons", ROSE),
  d("offer-pass", "Ride voucher", "Offer", "ticket", "car", GOLD),

  d("travel-road", "Open road", "Travel", "side", "road", SKY),
  d("travel-city", "City ride", "Travel", "band", "skyline", pal("#fff1f2", "#ffd5da", "#8f0f1e", "#d6162a", "#8e1230")),
  d("travel-hills", "Hill station", "Travel", "side", "hills", pal("#e9f8f3", "#cdeee2", "#0f5233", "#1f7a4d", "#3aa675")),
  d("travel-temple", "Temple tour", "Travel", "card", "gopuram", pal("#ff9f1c", "#e8590c", "#6b1220", "#c92a2a", "#e8890c")),
  d("travel-cab", "NESAM cab", "Travel", "split", "car", pal("#d6162a", "#a80f22", WHITE, "#d6162a", "#43303a")),
  d("travel-pins", "Pickup to drop", "Travel", "side", "pins", TEAL),
  d("travel-route", "Route map", "Travel", "band", "route", SKY),
  d("travel-sunrise", "Early start", "Travel", "centre", "sunrise", ORANGE),
  d("travel-airport", "Airport ride", "Travel", "ticket", "plane", SKY),
  d("travel-boarding", "Boarding pass", "Travel", "ticket", "route", CREAM),

  d("notice-announce", "Announcement", "Notice", "side", "megaphone", RED),
  d("notice-bell", "Red bell", "Notice", "card", "bell", RED),
  d("notice-bell-soft", "Soft bell", "Notice", "centre", "bell", SOFT),
  d("notice-date", "Save the date", "Notice", "side", "calendar", PEACH),
  d("notice-document", "Documents", "Notice", "side", "document", GREY),
  d("notice-letter", "Office letter", "Notice", "frame", "envelope", CREAM),
  d("notice-time", "Timing change", "Notice", "split", "clock", pal("#18235c", "#0f1740", WHITE, "#d6162a", "#18235c")),
  d("notice-info", "Information", "Notice", "side", "info", pal("#2b7bd4", "#1557a8", WHITE, "#18235c", "#ffd666")),
  d("notice-verified", "Verified", "Notice", "card", "tick", pal("#2f9e6e", "#1a7a50", "#0f5233", "#1f8a5b", "#ffc53d")),
  d("notice-chat", "Message", "Notice", "band", "chat", ROSE),

  d("warn-triangle", "Warning sign", "Warning", "side", "alert", pal("#ffd43b", "#ffbf00", "#5c1000", "#c92a2a", "#ffffff")),
  d("warn-stop", "Stop", "Warning", "split", "stop", pal("#8f0a1b", "#640512", WHITE, "#d6162a", "#8f0a1b")),
  d("warn-shield", "Safety first", "Warning", "card", "warnshield", pal("#e8590c", "#c43e00", "#7a1f00", "#e8590c", "#ffc53d")),
  d("warn-speed", "Speed limit", "Warning", "side", "speed", SOFT),
  d("warn-wallet", "Payment due", "Warning", "side", "wallet", pal("#fff4e6", "#ffe0bd", "#7a2e0e", "#c92a2a", "#8e1230")),
  d("warn-block", "Account notice", "Warning", "centre", "lock", pal("#a80f22", "#6e0714", WHITE, "#ffd666", "#ffffff")),
];

export const noticeDesign = (id: string) => NOTICE_DESIGNS.find((x) => x.id === id);

// ── Layouts ───────────────────────────────────────────────────────────────

function art(g: Ctx, name: ArtName, p: Palette, x: number, y: number, size: number) {
  g.save();
  g.translate(x, y);
  g.scale(size / 400, size / 400);
  ART[name](g, p);
  g.restore();
}

/** Word wrap at the largest size that fits the box; a very long title ends with "…". */
function title(g: Ctx, text: string, x: number, midY: number, maxW: number, maxH: number, colour: string, align: CanvasTextAlign) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  let size = 78;
  let lines: string[] = [];
  for (; size >= 34; size -= 2) {
    g.font = `800 ${size}px ${FONT}`;
    lines = [];
    for (const word of words) {
      const next = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length && g.measureText(next).width <= maxW) lines[lines.length - 1] = next;
      else lines.push(word);
    }
    if (lines.length * size * 1.32 <= maxH && lines.every((l) => g.measureText(l).width <= maxW)) break;
  }
  size = Math.max(size, 34);
  g.font = `800 ${size}px ${FONT}`;
  const room = Math.max(1, Math.floor(maxH / (size * 1.32)));
  if (lines.length > room) {
    lines = lines.slice(0, room);
    lines[room - 1] += "…";
  }
  g.fillStyle = colour;
  g.textAlign = align;
  g.textBaseline = "middle";
  const step = size * 1.32;
  lines.forEach((l, i) => g.fillText(l, x, midY - ((lines.length - 1) * step) / 2 + i * step, maxW));
}

/** The small NESAM name tag. `x` is its left edge, or its middle when centred. */
function brand(g: Ctx, x: number, y: number, fill: string, ink: string, centred = false) {
  g.font = `800 24px ${FONT}`;
  const text = "NESAM CABS";
  const w = g.measureText(text).width + 40;
  const left = centred ? x - w / 2 : x;
  box(g, left, y, w, 46, 23, fill);
  g.fillStyle = ink;
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText(text, left + 20, y + 25);
}

const isLight = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 165;
};

function paint(g: Ctx, design: NoticeDesign, text: string) {
  const { pal: p, art: name, layout } = design;
  const back = g.createLinearGradient(0, 0, W, H);
  back.addColorStop(0, p.c1);
  back.addColorStop(1, p.c2);
  g.fillStyle = back;
  g.fillRect(0, 0, W, H);
  const light = isLight(p.c2);
  const tagFill = light ? "#d6162a" : WHITE;
  const tagInk = light ? WHITE : "#b30f20";
  /** On a strong background a white or same-toned art colour gets a soft disc behind it. */
  const halo = light ? "rgba(255,255,255,0.65)" : "rgba(255,255,255,0.13)";

  if (layout === "side") {
    circle(g, 920, 300, 262, halo);
    circle(g, 1180, 20, 120, halo);
    art(g, name, p, 920, 300, 380);
    brand(g, 70, 56, tagFill, tagInk);
    title(g, text, 70, 320, 560, 340, p.ink, "left");
    box(g, 70, 522, 120, 12, 6, p.b);
  } else if (layout === "centre") {
    for (const [x, y, r] of [[70, 90, 150], [1140, 520, 180], [1060, 70, 60], [150, 540, 40]]) circle(g, x, y, r, halo);
    art(g, name, p, 600, 195, 285);
    title(g, text, 600, 430, 1040, 170, p.ink, "center");
    brand(g, 600, 528, tagFill, tagInk, true);
  } else if (layout === "band") {
    for (let i = 0; i < 9; i++) circle(g, 70 + i * 135, i % 2 ? 90 : 220, 14, halo);
    circle(g, 600, 205, 190, halo);
    art(g, name, p, 600, 200, 330);
    g.fillStyle = WHITE;
    g.beginPath();
    g.moveTo(0, 420);
    g.quadraticCurveTo(600, 370, 1200, 420);
    g.lineTo(1200, 600);
    g.lineTo(0, 600);
    g.fill();
    title(g, text, 600, 480, 1080, 120, isLight(p.ink) ? "#8f0f1e" : p.ink, "center");
    brand(g, 600, 545, "#d6162a", WHITE, true);
  } else if (layout === "card") {
    circle(g, 40, 40, 110, "rgba(255,255,255,0.18)");
    circle(g, 1170, 570, 150, "rgba(255,255,255,0.18)");
    box(g, 54, 54, 1092, 492, 40, WHITE);
    circle(g, 905, 300, 200, "#f7f1f3");
    const ink = isLight(p.ink) ? "#8f0f1e" : p.ink;
    art(g, name, { ...p, a: isLight(p.a) ? "#d6162a" : p.a, b: p.b === WHITE ? "#ffc53d" : p.b }, 905, 300, 320);
    brand(g, 108, 104, "#d6162a", WHITE);
    title(g, text, 108, 324, 540, 290, ink, "left");
    box(g, 108, 490, 120, 12, 6, "#d6162a");
  } else if (layout === "split") {
    g.fillStyle = light ? p.c1 : "#fff4e8";
    g.beginPath();
    g.moveTo(790, 0);
    g.lineTo(1200, 0);
    g.lineTo(1200, 600);
    g.lineTo(690, 600);
    g.fill();
    line(g, [[790, -10], [690, 610]], "#ffc53d", 12);
    art(g, name, p, 970, 300, 350);
    brand(g, 70, 56, WHITE, "#b30f20");
    title(g, text, 70, 325, 600, 340, p.ink, "left");
    box(g, 70, 522, 120, 12, 6, "#ffc53d");
  } else if (layout === "ticket") {
    box(g, 50, 70, 1100, 460, 34, WHITE);
    g.save();
    g.beginPath();
    g.roundRect(50, 70, 1100, 460, 34);
    g.clip();
    g.fillStyle = "#d6162a";
    g.fillRect(790, 70, 360, 460);
    g.restore();
    for (const y of [70, 530]) circle(g, 790, y, 34, p.c1);
    line(g, [[790, 118], [790, 482]], "#e9c4c9", 6, [4, 20]);
    circle(g, 970, 300, 142, "#fff4f4");
    art(g, name, { ...p, a: "#d6162a", b: "#ff9f1c" }, 970, 300, 240);
    brand(g, 106, 116, "#d6162a", WHITE);
    title(g, text, 106, 322, 620, 260, isLight(p.ink) ? "#8f0f1e" : p.ink, "left");
    for (let i = 0; i < 34; i++) box(g, 106 + i * 12, 458, i % 3 ? 4 : 7, 34, 1, "#5c4a52");
  } else {
    g.strokeStyle = p.a;
    g.lineWidth = 6;
    g.beginPath();
    g.roundRect(28, 28, W - 56, H - 56, 28);
    g.stroke();
    g.beginPath();
    g.roundRect(46, 46, W - 92, H - 92, 18);
    g.lineWidth = 2;
    g.stroke();
    for (const [x, y] of [[28, 28], [1172, 28], [28, 572], [1172, 572]]) { circle(g, x, y, 22, p.b); circle(g, x, y, 9, WHITE); }
    art(g, name, p, 600, 200, 270);
    title(g, text, 600, 425, 1000, 160, p.ink, "center");
    brand(g, 600, 515, "#d6162a", WHITE, true);
  }
}

/** The design with this title, `width` pixels wide, as a canvas. */
export function drawNoticeDesign(design: NoticeDesign, text: string, width = W): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * H) / W);
  const g = canvas.getContext("2d");
  if (g) {
    g.scale(width / W, width / W);
    paint(g, design, text.trim() || "Notification title");
  }
  return canvas;
}

export const noticeDesignDataUrl = (design: NoticeDesign, text: string, width = W) => drawNoticeDesign(design, text, width).toDataURL("image/jpeg", 0.88);

/** Waits for the fonts the title needs, so a Tamil title is not drawn in a fallback face. */
export async function loadDesignFonts(text: string): Promise<void> {
  await document.fonts?.load(`800 60px ${FONT}`, text || "NESAM").catch(() => undefined);
}

/** The finished banner as an upload-ready JPG (well under the 2 MB limit). */
export async function noticeDesignFile(id: string, text: string): Promise<File> {
  const design = noticeDesign(id);
  if (!design) throw new Error("Choose a design again.");
  await loadDesignFonts(text);
  const blob = await new Promise<Blob | null>((resolve) => drawNoticeDesign(design, text).toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("The design picture could not be made. Try again.");
  return new File([blob], `design-${id}.jpg`, { type: "image/jpeg" });
}
