// @ts-nocheck — plain canvas drawing carried over from _notice-animation/animations.js; the typed surface is at the end.
/**
 * Communication › Create notification: 200 animations drawn over a design banner, each a different
 * (object, movement) pair. Numbers are list positions: add new ones at the end only.
 */
const W = 1200, H = 600, TAU = Math.PI * 2;
const rnd = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7 + 17) * 43758.5453; return x - Math.floor(x); };
const frac = (v) => v - Math.floor(v);
const clamp = (v) => Math.max(0, Math.min(1, v));
const out = (k) => 1 - Math.pow(1 - clamp(k), 3);
const back = (k) => { k = clamp(k) - 1; return 1 + k * k * (2.7 * k + 1.7); };

// ── Objects: drawn around (0,0), about 40 units across ────────────────
const dot = (g, x, y, r, c) => { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = c; g.fill(); };
const ring = (g, x, y, r, c, w) => { g.beginPath(); g.arc(x, y, r, 0, TAU); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
const oval = (g, x, y, rx, ry, c, a = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, TAU); g.fillStyle = c; g.fill(); };
const box = (g, x, y, w, h, r, c) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = c; g.fill(); };
const poly = (g, pts, c) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fillStyle = c; g.fill(); };
const line = (g, pts, c, w) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokeStyle = c; g.lineWidth = w; g.lineCap = g.lineJoin = "round"; g.stroke(); };
const star = (g, r, r2, n, c) => poly(g, Array.from({ length: n * 2 }, (_, i) => { const d = i % 2 ? r2 : r, a = (Math.PI * i) / n - Math.PI / 2; return [Math.cos(a) * d, Math.sin(a) * d]; }), c);
const text = (g, s, size, c, y = 1) => { g.font = `800 ${size}px system-ui, "Nirmala UI", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = c; g.fillText(s, 0, y); };
const heartPath = (g, c) => { g.beginPath(); g.moveTo(0, 17); g.bezierCurveTo(-30, -2, -18, -26, 0, -10); g.bezierCurveTo(18, -26, 30, -2, 0, 17); g.fillStyle = c; g.fill(); };
const pick = (i, list) => list[i % list.length];

const THINGS = {
  diya: ["Diya", (g, i, t) => { const f = 1 + 0.16 * Math.sin(t * 11 + i); dot(g, 0, -9, 15, "rgba(255,200,70,.28)"); oval(g, 0, -9, 5, 11 * f, "#ffb020"); oval(g, 0, -6, 2.5, 5, "#fff1b8"); g.beginPath(); g.moveTo(-19, 3); g.quadraticCurveTo(0, 24, 19, 3); g.closePath(); g.fillStyle = "#e8590c"; g.fill(); oval(g, 0, 3, 19, 3.5, "#ffd666"); }],
  spark: ["Sparkle", (g, i) => { star(g, 21, 4, 4, pick(i, ["#ffd666", "#ffffff", "#ff9f1c"])); }],
  marigold: ["Marigold", (g, i) => { const c = pick(i, ["#ff9f1c", "#ffc53d", "#f76707"]); for (let k = 0; k < 10; k++) { const a = (TAU * k) / 10; dot(g, Math.cos(a) * 11, Math.sin(a) * 11, 7, c); } dot(g, 0, 0, 10, "#e8590c"); dot(g, 0, 0, 4, "#ffd666"); }],
  flower: ["Flower", (g, i) => { const c = pick(i, ["#ff6b9a", "#ffffff", "#ff4d6d"]); for (let k = 0; k < 5; k++) { const a = (TAU * k) / 5; oval(g, Math.cos(a) * 10, Math.sin(a) * 10, 10, 6.5, c, a); } dot(g, 0, 0, 5.5, "#ffc53d"); }],
  balloon: ["Balloon", (g, i) => { const c = pick(i, ["#e0253a", "#ffb020", "#2f9e6e", "#7048e8", "#1c7ed6"]); line(g, [[0, 20], [4, 28], [-3, 36], [1, 44]], "rgba(255,255,255,.85)", 1.6); oval(g, 0, -2, 15, 20, c); oval(g, -5, -10, 3, 6, "rgba(255,255,255,.55)", 0.5); poly(g, [[-4, 22], [0, 17], [4, 22]], c); }],
  confetti: ["Confetti", (g, i, t) => { g.rotate(t * 3 + i); g.scale(1, 0.25 + Math.abs(Math.cos(t * 4 + i))); box(g, -13, -7, 26, 14, 2, pick(i, ["#ffd666", "#ff4d6d", "#4dd4ac", "#74c0fc", "#ffffff"])); }],
  lantern: ["Sky lantern", (g, i, t) => { dot(g, 0, 4, 24, `rgba(255,180,50,${0.2 + 0.08 * Math.sin(t * 6 + i)})`); poly(g, [[-12, -18], [12, -18], [17, 14], [-17, 14]], "#ff7a1a"); box(g, -9, -21, 18, 5, 2, "#c92a2a"); box(g, -12, 13, 24, 5, 2, "#c92a2a"); oval(g, 0, 6, 6, 8, "#ffe08a"); }],
  snow: ["Snowflake", (g) => { for (let k = 0; k < 6; k++) { g.save(); g.rotate((TAU * k) / 6); line(g, [[0, 0], [0, -19]], "#ffffff", 3); line(g, [[-6, -17], [0, -11], [6, -17]], "#ffffff", 2.4); g.restore(); } }],
  moon: ["Crescent", (g, i) => { g.beginPath(); g.arc(0, 0, 18, 0, TAU); g.arc(8, -5, 15, 0, TAU, true); g.fillStyle = pick(i, ["#ffd666", "#fff4d6"]); g.fill("evenodd"); g.translate(9, -3); star(g, 7, 3, 5, "#ffd666"); }],
  kolam: ["Kolam", (g, i) => { const c = pick(i, ["#ffffff", "#ffd666", "#ff8fab"]); for (let k = 0; k < 8; k++) { g.save(); g.rotate((TAU * k) / 8); oval(g, 0, -12, 4, 9, c); dot(g, 0, -23, 2, c); g.restore(); } dot(g, 0, 0, 5, "#e0253a"); }],
  leaf: ["Mango leaf", (g, i) => { g.beginPath(); g.moveTo(0, -21); g.quadraticCurveTo(15, -4, 0, 21); g.quadraticCurveTo(-15, -4, 0, -21); g.fillStyle = pick(i, ["#2f9e44", "#51a351", "#94d82d"]); g.fill(); line(g, [[0, -16], [0, 18]], "rgba(255,255,255,.55)", 1.6); }],
  tricolour: ["Tricolour", (g, i, t) => { const w = Math.sin(t * 5 + i) * 3; line(g, [[-18, -17], [-18, 20]], "#c8860d", 3); [["#ff9933", -17], ["#ffffff", -8], ["#138808", 1]].forEach(([c, y]) => poly(g, [[-17, y], [0, y + w], [19, y], [19, y + 9], [0, y + 9 + w], [-17, y + 9]], c)); ring(g, 1, -3.5 + w, 3.6, "#0b3d91", 1.2); }],
  coin: ["Gold coin", (g, i, t) => { g.scale(0.2 + Math.abs(Math.cos(t * 3 + i)) * 0.8, 1); dot(g, 0, 0, 18, "#ffc53d"); ring(g, 0, 0, 13, "#c8860d", 3); text(g, "₹", 18, "#8a5300"); }],
  gift: ["Gift", (g, i) => { const c = pick(i, ["#e0253a", "#7048e8", "#2f9e6e"]); box(g, -17, -6, 34, 25, 3, c); box(g, -19, -13, 38, 9, 3, c); box(g, -4, -13, 8, 32, 1, "#ffd666"); oval(g, -7, -17, 8, 5, "#ffd666", -0.5); oval(g, 7, -17, 8, 5, "#ffd666", 0.5); }],
  percent: ["Percent", (g, i) => { star(g, 21, 17, 14, pick(i, ["#ffb020", "#e0253a", "#ffffff"])); text(g, "%", 22, i % 3 === 2 ? "#e0253a" : "#ffffff"); }],
  heart: ["Heart", (g, i) => heartPath(g, pick(i, ["#ff4d6d", "#ff8fab", "#ffffff", "#e0253a"]))],
  star: ["Gold star", (g, i) => { star(g, 20, 9, 5, pick(i, ["#ffd43b", "#ffe8a1"])); star(g, 9, 4, 5, "#fff9db"); }],
  bolt: ["Flash bolt", (g) => poly(g, [[5, -22], [-14, 3], [-2, 3], [-6, 22], [14, -5], [2, -5]], "#ffd43b")],
  bag: ["Shopping bag", (g, i) => { g.beginPath(); g.arc(0, -8, 8, Math.PI, 0); g.strokeStyle = "#ffd666"; g.lineWidth = 3.5; g.stroke(); poly(g, [[-15, -9], [15, -9], [18, 19], [-18, 19]], pick(i, ["#d6336c", "#e8590c", "#e0253a"])); g.translate(0, 6); star(g, 7, 3, 5, "#ffffff"); }],
  butterfly: ["Butterfly", (g, i, t) => { const f = 0.35 + Math.abs(Math.sin(t * 9 + i)) * 0.65, c = pick(i, ["#ffb020", "#ff6b9a", "#74c0fc"]); for (const d of [-1, 1]) { oval(g, d * 10 * f, -6, 10 * f, 11, c, d * 0.4); oval(g, d * 8 * f, 9, 8 * f, 8, c, -d * 0.4); dot(g, d * 11 * f, -7, 2.5, "#ffffff"); } box(g, -2, -13, 4, 27, 2, "#5c2a3a"); }],
  car: ["Cab", (g, i) => { const c = pick(i, ["#e0253a", "#ffc53d", "#ffffff"]); poly(g, [[-13, -2], [-6, -13], [9, -13], [15, -2]], c); box(g, -21, -3, 42, 13, 5, c); poly(g, [[-8, -3], [-4, -10], [0, -10], [0, -3]], "#74c0fc"); poly(g, [[3, -3], [3, -10], [7, -10], [11, -3]], "#74c0fc"); for (const x of [-12, 12]) { dot(g, x, 10, 6, "#43303a"); dot(g, x, 10, 2.4, "#e8e1e4"); } }],
  pin: ["Map pin", (g, i) => { const c = pick(i, ["#e0253a", "#ffb020", "#2f9e6e"]); poly(g, [[-12, -4], [0, 21], [12, -4]], c); dot(g, 0, -8, 13.5, c); dot(g, 0, -8, 5.5, "#ffffff"); }],
  plane: ["Paper plane", (g) => { poly(g, [[-21, -4], [22, -15], [3, 17], [-2, 4]], "#ffffff"); poly(g, [[-2, 4], [22, -15], [-7, 13]], "#adb5bd"); }],
  cloud: ["Cloud", (g) => { for (const [x, y, r] of [[-11, 4, 10], [0, -3, 14], [13, 4, 10]]) dot(g, x, y, r, "rgba(255,255,255,.92)"); box(g, -21, 4, 44, 10, 5, "rgba(255,255,255,.92)"); }],
  drop: ["Rain drop", (g) => { g.beginPath(); g.moveTo(0, -19); g.bezierCurveTo(18, 3, 12, 17, 0, 17); g.bezierCurveTo(-12, 17, -18, 3, 0, -19); g.fillStyle = "#74c0fc"; g.fill(); oval(g, -4, 7, 2.5, 5, "rgba(255,255,255,.7)", 0.4); }],
  wheel: ["Wheel", (g, i, t) => { g.rotate(t * 4 + i); dot(g, 0, 0, 19, "#43303a"); dot(g, 0, 0, 12, "#e8e1e4"); for (let k = 0; k < 5; k++) { g.rotate(TAU / 5); line(g, [[0, 0], [0, -11]], "#868e96", 3); } dot(g, 0, 0, 4, "#e0253a"); }],
  compass: ["Compass", (g, i, t) => { dot(g, 0, 0, 19, "#ffffff"); ring(g, 0, 0, 18, "#c8860d", 4); g.rotate(Math.sin(t * 2 + i) * 0.8); poly(g, [[0, -13], [5, 0], [-5, 0]], "#e0253a"); poly(g, [[0, 13], [5, 0], [-5, 0]], "#495057"); }],
  bell: ["Bell", (g, i, t) => { g.rotate(Math.sin(t * 8 + i) * 0.35); dot(g, 0, -17, 3.5, "#ffc53d"); g.beginPath(); g.moveTo(-18, 11); g.bezierCurveTo(-10, 5, -15, -16, 0, -16); g.bezierCurveTo(15, -16, 10, 5, 18, 11); g.fillStyle = "#ffc53d"; g.fill(); box(g, -20, 9, 40, 5, 2.5, "#f59f00"); dot(g, 0, 17, 4.5, "#e0253a"); }],
  envelope: ["Envelope", (g) => { box(g, -20, -13, 40, 27, 3, "#ffffff"); line(g, [[-18, -11], [0, 3], [18, -11]], "#e0253a", 3); line(g, [[-18, 12], [-5, 0]], "#ffc9c9", 2); line(g, [[18, 12], [5, 0]], "#ffc9c9", 2); }],
  note: ["Music note", (g, i) => { const c = pick(i, ["#ffd666", "#ffffff", "#ff8fab"]); oval(g, -8, 13, 7.5, 5.5, c, -0.3); oval(g, 13, 9, 7.5, 5.5, c, -0.3); line(g, [[-2, 12], [-2, -14], [19, -19], [19, 8]], c, 3.4); }],
  ripple: ["Signal ring", (g, i, t) => { dot(g, 0, 0, 6, "#ffffff"); for (let k = 0; k < 2; k++) { const p = frac(t * 0.9 + k / 2 + i * 0.13); ring(g, 0, 0, 6 + p * 20, `rgba(255,255,255,${1 - p})`, 2.6); } }],
  chat: ["Chat bubble", (g, i, t) => { const c = pick(i, ["#ffffff", "#ffd666"]); box(g, -20, -16, 40, 27, 11, c); poly(g, [[-10, 9], [-12, 20], [1, 10]], c); for (let k = 0; k < 3; k++) dot(g, -9 + k * 9, -2.5 - Math.max(0, Math.sin(t * 6 - k)) * 4, 3, "#e0253a"); }],
  tick: ["Verified tick", (g) => { dot(g, 0, 0, 18, "#2f9e44"); ring(g, 0, 0, 18, "#ffffff", 2.4); line(g, [[-8, 0], [-2, 7], [9, -6]], "#ffffff", 4.2); }],
  clock: ["Clock", (g, i, t) => { dot(g, 0, 0, 19, "#e0253a"); dot(g, 0, 0, 15, "#ffffff"); const a = t * 3 + i; line(g, [[0, 0], [Math.sin(a) * 11, -Math.cos(a) * 11]], "#343a40", 2.6); line(g, [[0, 0], [Math.sin(a / 12) * 7, -Math.cos(a / 12) * 7]], "#e0253a", 3.2); }],
  warn: ["Warning sign", (g) => { poly(g, [[0, -20], [21, 16], [-21, 16]], "#ffd43b"); box(g, -2.8, -8, 5.6, 14, 2, "#5c1000"); dot(g, 0, 11, 3, "#5c1000"); }],
  exclaim: ["Alert mark", (g) => { dot(g, 0, 0, 18, "#ffffff"); box(g, -3.6, -11, 7.2, 15, 3, "#e0253a"); dot(g, 0, 10, 3.8, "#e0253a"); }],
  stop: ["Stop sign", (g) => { const o = (r) => Array.from({ length: 8 }, (_, k) => [Math.cos(Math.PI / 8 + (TAU * k) / 8) * r, Math.sin(Math.PI / 8 + (TAU * k) / 8) * r]); poly(g, o(21), "#ffffff"); poly(g, o(18), "#e0253a"); text(g, "STOP", 10.5, "#ffffff"); }],
  siren: ["Siren light", (g, i, t) => { const on = Math.sin(t * 12 + i * Math.PI) > 0; dot(g, 0, -4, 24, on ? "rgba(255,80,80,.35)" : "rgba(80,140,255,.35)"); g.beginPath(); g.arc(0, 4, 13, Math.PI, 0); g.fillStyle = on ? "#ff4d4d" : "#4d8cff"; g.fill(); box(g, -17, 3, 34, 9, 3, "#ced4da"); }],
  shield: ["Shield", (g) => { g.beginPath(); g.moveTo(0, -20); g.quadraticCurveTo(9, -14, 18, -14); g.quadraticCurveTo(19, 11, 0, 21); g.quadraticCurveTo(-19, 11, -18, -14); g.quadraticCurveTo(-9, -14, 0, -20); g.fillStyle = "#ffffff"; g.fill(); text(g, "!", 24, "#e0253a"); }],
  lock: ["Lock", (g) => { g.beginPath(); g.arc(0, -6, 10, Math.PI, 0); g.strokeStyle = "#e9ecef"; g.lineWidth = 5; g.stroke(); box(g, -16, -6, 32, 25, 6, "#ffc53d"); dot(g, 0, 4, 4, "#5c2600"); box(g, -2, 4, 4, 9, 1, "#5c2600"); }],
};

// ── Movements: where each object is at time t ─────────────────────────
// Each returns a list of { x, y, s (size), r (turn), a (opacity), i }.
const many = (n, f) => Array.from({ length: n }, (_, i) => ({ i, r: 0, a: 1, s: 1, ...f(i) }));
const MOVES = {
  rain: ["rain", (t) => many(24, (i) => { const p = frac(t * (0.13 + rnd(i, 1) * 0.12) + rnd(i, 2)); return { x: rnd(i, 3) * W + Math.sin(t * 2 + i) * 34, y: -60 + p * 720, s: 0.7 + rnd(i, 4) * 0.8, r: Math.sin(t * 1.5 + i) * 0.6 }; })],
  rise: ["rise", (t) => many(18, (i) => { const p = frac(t * (0.09 + rnd(i, 1) * 0.09) + rnd(i, 2)); return { x: ((i + 0.5) / 18) * W + Math.sin(t * 1.4 + i * 2) * 40, y: 680 - p * 760, s: 0.8 + rnd(i, 3), r: Math.sin(t + i) * 0.2 }; })],
  burst: ["burst", (t) => [0, 1, 2].flatMap((b) => { const k = frac(t / 2.4 + b / 3), cx = [850, 1060, 640][b], cy = [170, 380, 450][b], d = out(k) * (170 + b * 20); return many(12, (i) => ({ x: cx + Math.cos((TAU * i) / 12) * d, y: cy + Math.sin((TAU * i) / 12) * d + 90 * k * k, s: 1.1 - k * 0.5, r: k * 4 + i, a: clamp((1 - k) * 1.6) })); })],
  fountain: ["fountain", (t) => many(28, (i) => { const k = frac(t / 2.2 + i / 28), left = i % 2 ? 1 : -1; const x0 = left > 0 ? 40 : W - 40; return { x: x0 + left * k * (160 + rnd(i, 1) * 420), y: 640 - Math.sin(k * Math.PI * 0.82) * (380 + rnd(i, 2) * 220), s: 0.7 + rnd(i, 3) * 0.7, r: k * 6 * left, a: clamp((1 - k) * 4) }; })],
  orbit: ["orbit", (t) => many(14, (i) => { const inner = i % 2, a = t * (inner ? -0.8 : 0.6) + (TAU * i) / 14; return { x: 920 + Math.cos(a) * (inner ? 175 : 250), y: 300 + Math.sin(a) * (inner ? 150 : 240), s: 1.05 + Math.sin(a) * 0.25, r: Math.sin(a) * 0.3 }; })],
  spiral: ["spiral", (t) => many(30, (i) => { const k = frac(t / 6 + i / 30), a = k * TAU * 2.6 + t * 0.4; return { x: 600 + Math.cos(a) * k * 680, y: 300 + Math.sin(a) * k * 380, s: 0.3 + k * 1.5, r: a, a: clamp(k * 5) * clamp((1 - k) * 5) }; })],
  wind: ["breeze", (t) => many(20, (i) => { const p = frac(t * (0.1 + rnd(i, 1) * 0.14) + rnd(i, 2)); return { x: -80 + p * 1360, y: rnd(i, 3) * H + Math.sin(p * 9 + i) * 55, s: 0.6 + rnd(i, 4) * 0.9, r: Math.sin(p * 9 + i) * 0.7 }; })],
  parade: ["parade", (t) => many(10, (i) => { const p = frac(t * 0.09 + i / 10); return { x: -90 + p * 1380, y: 548 - Math.abs(Math.sin(t * 5 + i * 1.1)) * 34, s: 1.7, r: Math.sin(t * 5 + i * 1.1) * 0.14 }; })],
  bounce: ["bounce", (t) => many(14, (i) => { const k = frac(t / 4 + rnd(i, 1)), hit = Math.abs(Math.cos(k * Math.PI * 4.5)) * Math.pow(1 - k, 1.6); return { x: 60 + ((i + rnd(i, 2) * 0.6) / 14) * 1080 + k * 60, y: 555 - hit * 520, s: 0.9 + rnd(i, 3) * 0.6, r: k * 5, a: clamp((1 - k) * 6) }; })],
  twinkle: ["twinkle", (t) => many(24, (i) => { const k = frac(t / (1.6 + rnd(i, 1)) + rnd(i, 2)), v = Math.sin(k * Math.PI); return { x: 30 + rnd(i, 3) * 1140, y: 30 + rnd(i, 4) * 540, s: v * (0.7 + rnd(i, 5) * 0.8), r: (k - 0.5) * 1.4, a: v }; })],
  pulse: ["pulse rings", (t) => [0, 1, 2].flatMap((b) => { const k = frac(t / 3 + b / 3), n = 10 + b * 2; return many(n, (i) => ({ x: 920 + Math.cos((TAU * i) / n + b * 0.3) * (90 + k * 460), y: 300 + Math.sin((TAU * i) / n + b * 0.3) * (90 + k * 330), s: 0.5 + k * 0.8, a: clamp((1 - k) * 1.5) * clamp(k * 6) })); })],
  wave: ["wave", (t) => many(34, (i) => { const row = i % 2, x = (Math.floor(i / 2) / 17) * 1260 - 20; return { x, y: (row ? 52 : 548) + Math.sin(x / 130 - t * 3 + row * Math.PI) * 34, s: 0.85, r: Math.cos(x / 130 - t * 3) * 0.4 }; })],
  corners: ["corner rush", (t) => many(28, (i) => { const c = i % 4, k = frac(t / 2.6 + rnd(i, 1)), x0 = c % 2 ? W + 40 : -40, y0 = c > 1 ? H + 40 : -40; return { x: x0 + (600 - x0) * k * (0.35 + rnd(i, 2) * 0.55), y: y0 + (300 - y0) * k * (0.35 + rnd(i, 3) * 0.55) + Math.sin(k * 6 + i) * 26, s: 1.5 - k, r: k * 5, a: clamp((1 - k) * 2.4) }; })],
  vortex: ["whirl in", (t) => many(30, (i) => { const k = frac(t / 5 + i / 30), a = rnd(i, 1) * TAU + k * 7, d = (1 - k) * (520 + rnd(i, 2) * 160); return { x: 920 + Math.cos(a) * d, y: 300 + Math.sin(a) * d * 0.62, s: 0.3 + (1 - k) * 1.2, r: a, a: clamp(k * 5) * clamp((1 - k) * 5) }; })],
  swing: ["hanging swing", (t, g) => many(11, (i) => { const x = 60 + i * 108, len = 50 + (i % 3) * 38 + (i % 2) * 14, a = Math.sin(t * 2.2 + i * 0.8) * 0.22, end = { x: x + Math.sin(a) * len, y: Math.cos(a) * len }; g.beginPath(); g.moveTo(x, -6); g.lineTo(end.x, end.y); g.strokeStyle = "rgba(255,214,102,.9)"; g.lineWidth = 3; g.stroke(); return { ...end, s: 1.15, r: -a }; })],
  wander: ["wander", (t) => many(16, (i) => ({ x: 80 + rnd(i, 1) * 1040 + Math.sin(t * (0.5 + rnd(i, 2)) + i) * 130 + Math.sin(t * 1.7 + i * 3) * 34, y: 60 + rnd(i, 3) * 480 + Math.cos(t * (0.6 + rnd(i, 4)) + i * 2) * 90, s: 0.8 + rnd(i, 5) * 0.5, r: Math.sin(t * 2 + i) * 0.35 }))],
  comet: ["comet loop", (t) => [0, 1].flatMap((b) => many(14, (i) => { const u = t * 1.3 - i * 0.11 + b * Math.PI; return { x: 600 + Math.sin(u) * 520, y: 300 + Math.sin(u * 2) * 220, s: 1.5 - i * 0.085, r: u, a: 1 - i / 15 }; }))],
  zoom: ["fly-through", (t) => many(26, (i) => { const k = frac(t / 2.8 + rnd(i, 1)), a = rnd(i, 2) * TAU, d = 60 + k * k * 700; return { x: 600 + Math.cos(a) * d, y: 300 + Math.sin(a) * d * 0.6, s: 0.15 + k * k * 2.6, r: (rnd(i, 3) - 0.5) * k * 3, a: clamp(k * 4) * clamp((1 - k) * 5) }; })],
  curtain: ["curtain opening", (t) => many(48, (i) => { const side = i % 2 ? 1 : -1, col = Math.floor((i % 24) / 8), row = Math.floor(i / 2) % 8, k = out((frac(t / 5) * 5 - col * 0.12) / 1.4); const home = 600 + side * (70 + col * 190), edge = 600 + side * (548 + col * 8); return { x: home + (edge - home) * k + side * Math.sin(t * 2 + row) * 6, y: 40 + row * 74 + (col % 2) * 30, s: 1.25 - k * 0.45, a: col === 0 ? 1 : 1 - k * 0.8 }; })],
  march: ["border march", (t) => many(32, (i) => { const len = 2 * (1136 + 536); let d = ((i / 32 + t * 0.045) % 1) * len, x, y; if (d < 1136) { x = 32 + d; y = 32; } else if ((d -= 1136) < 536) { x = 1168; y = 32 + d; } else if ((d -= 536) < 1136) { x = 1168 - d; y = 568; } else { x = 32; y = 568 - (d - 1136); } return { x, y, s: 0.85 + 0.3 * Math.sin(t * 5 - i), r: Math.sin(t * 3 - i) * 0.4 }; })],
};

// ── How the banner itself arrives ─────────────────────────────────────
const ENTRIES = [
  ["zoom in", (g, k) => { const z = 1 + 0.14 * (1 - out(k)); g.translate(600, 300); g.scale(z, z); g.translate(-600, -300); }],
  ["slide up", (g, k) => g.translate(0, (1 - back(k)) * 260)],
  ["slide from right", (g, k) => g.translate((1 - out(k)) * 700, 0)],
  ["flip open", (g, k) => { g.translate(600, 0); g.scale(Math.max(0.02, back(k)), 1); g.translate(-600, 0); }],
  ["circle reveal", (g, k) => { g.beginPath(); g.arc(920, 300, out(k) * 1150, 0, TAU); g.clip(); }],
  ["drop in", (g, k) => g.translate(0, -(1 - back(k)) * 380)],
  ["blinds", (g, k) => { g.beginPath(); for (let i = 0; i < 8; i++) g.rect(i * 150, 0, 151 * out(k * 1.5 - i * 0.06), 600); g.clip(); }],
  ["curtain wipe", (g, k) => { g.beginPath(); g.rect(600 - 600 * out(k), 0, 1200 * out(k), 600); g.clip(); }],
  ["tilt settle", (g, k) => { g.translate(600, 300); g.rotate((1 - back(k)) * -0.16); const z = 0.8 + 0.2 * out(k); g.scale(z, z); g.translate(-600, -300); }],
  ["split rows", null],
];

// ── The 200: five movements for each of the 40 objects ────────────────
const FAMILIES = [
  ["Festival", ["diya", "spark", "marigold", "flower", "balloon", "confetti", "lantern", "snow", "moon", "kolam", "leaf", "tricolour"]],
  ["Offer", ["coin", "gift", "percent", "heart", "star", "bolt", "bag", "butterfly"]],
  ["Travel", ["car", "pin", "plane", "cloud", "drop", "wheel", "compass"]],
  ["Notice", ["bell", "envelope", "note", "ripple", "chat", "tick", "clock"]],
  ["Warning", ["warn", "exclaim", "stop", "siren", "shield", "lock"]],
];
const moveIds = Object.keys(MOVES);
const LIST = [];
let thingNo = 0;
for (const [group, things] of FAMILIES) {
  const own = things.map((thing) => ({ thing, n: thingNo++ }));
  // Round by round, so neighbours differ in both the object and the movement.
  for (let round = 0; round < 5; round++) {
    for (const { thing, n } of own) {
      const move = moveIds[(n + round * 4) % moveIds.length];
      LIST.push({ no: LIST.length + 1, group, thing, move, entry: LIST.length % ENTRIES.length, name: `${THINGS[thing][0]} ${MOVES[move][0]}` });
    }
  }
}

function banner(g, anim, img, t) {
  const k = clamp(t / 0.9), entry = ENTRIES[anim.entry][1];
  if (!entry) {
    for (let i = 0; i < 6; i++) g.drawImage(img, 0, (img.height / 6) * i, img.width, img.height / 6, (1 - out(k * 1.4 - i * 0.07)) * (i % 2 ? 1200 : -1200), i * 100, 1200, 100.6);
    return;
  }
  g.save();
  entry(g, k);
  g.drawImage(img, 0, 0, W, H);
  g.restore();
}

function draw(g, anim, img, t) {
  g.clearRect(0, 0, W, H);
  banner(g, anim, img, t);
  const things = MOVES[anim.move][1](t, g), paint = THINGS[anim.thing][1];
  const arrive = clamp((t - 0.25) / 0.6);
  for (const p of things) {
    if (p.s <= 0.02 || p.a <= 0.02) continue;
    // Over the title the object turns faint, easing back in around its edges.
    const q = img.quiet;
    const away = q ? Math.hypot(Math.max(q[0] - p.x, 0, p.x - q[2]), Math.max(q[1] - p.y, 0, p.y - q[3])) : 999;
    g.save();
    g.globalAlpha = p.a * arrive * (0.16 + 0.84 * clamp(away / 55));
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.scale(p.s * 1.15, p.s * 1.15);
    // A soft shadow keeps white and pale objects visible on pale banners.
    g.shadowColor = "rgba(60,10,25,.35)";
    g.shadowBlur = 7;
    paint(g, p.i, t);
    g.restore();
  }
}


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
