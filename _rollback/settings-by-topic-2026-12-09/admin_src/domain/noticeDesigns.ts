/**
 * Communication › Create notification: the 500 ready designs. Each one is drawn on a canvas as a 1200×600
 * banner carrying the notification title, then uploaded as the campaign image, so every app shows the same
 * picture without having to know anything about designs. 1–50 are drawn here, 51–500 in noticeDesignsExtra.
 */
import { EXTRA_DESIGNS, EXTRA_LAYOUTS, paintExtra } from "./noticeDesignsExtra";
import { DESIGN_GROUPS, FONT, H, W, WHITE, art, box, brand, circle, isLight, line, title, type ArtName, type Ctx, type DesignGroup, type NoticeDesign, type Palette } from "./noticeDesignKit";

export { DESIGN_GROUPS, type DesignGroup, type NoticeDesign };
type Layout = "side" | "centre" | "band" | "card" | "split" | "ticket" | "frame";

// ── Designs 1–50 ────────────────────────────────────────────────────────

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

const FIRST_DESIGNS: NoticeDesign[] = [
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

/** The numbers shown in the chooser are positions in this list: add new designs at the end only. */
export const NOTICE_DESIGNS: NoticeDesign[] = [...FIRST_DESIGNS, ...EXTRA_DESIGNS];

export const noticeDesign = (id: string) => NOTICE_DESIGNS.find((x) => x.id === id);

// ── Layouts of designs 1–50 ───────────────────────────────────────────────

function paint(g: Ctx, design: NoticeDesign, text: string) {
  if ((EXTRA_LAYOUTS as readonly string[]).includes(design.layout)) return paintExtra(g, design, text);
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
