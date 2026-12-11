// Controls of Operations → Inbox. Saved in settings/updates.inbox by Updates → Inbox (system access) and read by pages/Inbox.tsx.
// Read in the admin only: the server does not use them. Every value has a safe default, so an unsaved office behaves as before.

export interface InboxTemplate { id: string; label: string; text: string; on: boolean }
export interface InboxSettings {
  sla: { on: boolean; minutes: number };
  alert: { sound: boolean; popup: boolean; tabCount: boolean };
  assign: { allow: boolean; autoSelf: boolean; takeOver: boolean };
  buttons: { email: boolean; whatsapp: boolean; call: boolean; note: boolean };
  views: { board: boolean; focus: boolean; start: "chat" | "board" | "focus" };
  focus: { suggest: boolean; doneDays: number };
  templates: InboxTemplate[];
}

export const SLA_LIMITS = { min: 5, max: 1440, def: 30 } as const;
export const DONE_DAYS = { min: 1, max: 30, def: 7 } as const;
export const TEMPLATE_LIMITS = { count: 15, label: 30, text: 500 } as const;
/** Words the office may use inside a template; each is replaced when the template is picked. */
export const TEMPLATE_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["{name}", "Customer's first name"],
  ["{booking}", "Booking ID, when one is linked"],
  ["{brand}", "Website: NESAM Cabs, People Taxi…"],
];

export const BUILT_IN_TEMPLATES: InboxTemplate[] = [
  { id: "t1", label: "Looking into it", text: "Vanakkam {name}, thank you for contacting {brand}. We have received your request{booking} and our team is looking into it. We will update you shortly.", on: true },
  { id: "t2", label: "Will call", text: "Vanakkam {name}, we are checking this{booking}. We will call you within 15 minutes.", on: true },
  { id: "t3", label: "Resolved", text: "Vanakkam {name}, your issue{booking} is resolved. Please reply here if you need anything else.", on: true },
];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const flag = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
const whole = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : def);

export function inboxSettingsOf(settings: unknown): InboxSettings {
  const r = obj(obj(settings).inbox);
  const sla = obj(r.sla), alert = obj(r.alert), assign = obj(r.assign), buttons = obj(r.buttons), views = obj(r.views), focus = obj(r.focus);
  const boardOn = flag(views.board, true), focusOn = flag(views.focus, true);
  const startIn = views.start === "board" || views.start === "focus" ? views.start : "chat";
  const start = (startIn === "board" && !boardOn) || (startIn === "focus" && !focusOn) ? "chat" : startIn;
  const saved = Array.isArray(r.templates) ? r.templates : null;
  const templates = saved
    ? saved.map(obj).filter((t) => typeof t.id === "string" && typeof t.label === "string" && typeof t.text === "string")
        .map((t) => ({ id: t.id as string, label: (t.label as string).slice(0, TEMPLATE_LIMITS.label), text: (t.text as string).slice(0, TEMPLATE_LIMITS.text), on: t.on !== false }))
        .slice(0, TEMPLATE_LIMITS.count)
    : BUILT_IN_TEMPLATES;
  return {
    sla: { on: flag(sla.on, true), minutes: whole(sla.minutes, SLA_LIMITS.def, SLA_LIMITS.min, SLA_LIMITS.max) },
    alert: { sound: flag(alert.sound, true), popup: flag(alert.popup, true), tabCount: flag(alert.tabCount, true) },
    assign: { allow: flag(assign.allow, true), autoSelf: flag(assign.autoSelf, true), takeOver: flag(assign.takeOver, true) },
    buttons: { email: flag(buttons.email, true), whatsapp: flag(buttons.whatsapp, true), call: flag(buttons.call, true), note: flag(buttons.note, true) },
    views: { board: boardOn, focus: focusOn, start },
    focus: { suggest: flag(focus.suggest, true), doneDays: whole(focus.doneDays, DONE_DAYS.def, DONE_DAYS.min, DONE_DAYS.max) },
    templates,
  };
}

/** The first word of the name, the booking as " for booking AB12CD" and the website's name put into a template. */
export function fillTemplate(text: string, who: { name: string; booking: string; brand: string }): string {
  const first = who.name.trim().split(/\s+/)[0] ?? "";
  return text
    .replace(/\{name\}/g, first || "there")
    .replace(/\{booking\}/g, who.booking ? ` for booking ${who.booking}` : "")
    .replace(/\{brand\}/g, who.brand)
    .replace(/ {2,}/g, " ")
    .replace(/ ([,.])/g, "$1");
}

/** What stops a save: null when the whole form is fine. */
export function inboxProblem(s: InboxSettings): string | null {
  if (!(s.sla.minutes >= SLA_LIMITS.min && s.sla.minutes <= SLA_LIMITS.max)) return `Reply time: ${SLA_LIMITS.min} to ${SLA_LIMITS.max} minutes.`;
  if (!(s.focus.doneDays >= DONE_DAYS.min && s.focus.doneDays <= DONE_DAYS.max)) return `Days of finished messages: ${DONE_DAYS.min} to ${DONE_DAYS.max}.`;
  if (s.views.start === "board" && !s.views.board) return "The opening view is Board, which is switched off.";
  if (s.views.start === "focus" && !s.views.focus) return "The opening view is Focus, which is switched off.";
  const bad = s.templates.find((t) => t.label.trim().length < 2 || t.text.trim().length < 5);
  if (bad) return "Every template needs a name (2+ letters) and a message (5+ letters).";
  if (new Set(s.templates.map((t) => t.label.trim().toLowerCase())).size !== s.templates.length) return "Two templates have the same name.";
  return null;
}
