// Admin → Connections: Facebook, Instagram, Google, plus platforms and links the office adds. Saved in settings/updates.connections (system access).
// "connected", "account" and "error" are written only by the server once the sign-in with each platform is done (Facebook and Instagram: Meta sign-in, 9 Dec); this page never marks
// a platform as connected by itself. The feature switches are the office's choice and are kept even while disconnected.

export type PlatformKey = string;

export interface Feature { key: string; label: string; help: string }
export interface Platform {
  key: PlatformKey;
  name: string;
  /** Short description shown in the Add popup. */
  about?: string;
  short: string;
  /** What the office must have ready before the sign-in can be built. */
  needs: string[];
  features: Feature[];
}

export const PLATFORMS: Platform[] = [
  {
    key: "facebook",
    name: "Facebook",
    short: "f",
    needs: [
      "A Facebook Page for the brand (you must be its admin).",
      "A Meta Business account and a Meta developer app.",
      "Meta's approval for page posting, lead and message permissions (a few days).",
    ],
    features: [
      { key: "post", label: "Post from admin", help: "Publish offers and posts to the Page" },
      { key: "leads", label: "Lead ads → Customer Leads", help: "New enquiries arrive in Customer Leads" },
      { key: "inbox", label: "Messages → Inbox", help: "Page chats shown in Operations › Inbox" },
      { key: "pixel", label: "Pixel tracking", help: "Count website bookings that came from Facebook ads" },
    ],
  },
  {
    key: "instagram",
    name: "Instagram",
    short: "◎",
    needs: [
      "An Instagram Professional (Business) account.",
      "That account linked to the Facebook Page.",
      "Same Meta developer app and approval as Facebook.",
    ],
    features: [
      { key: "post", label: "Post from admin", help: "Publish photos and reels" },
      { key: "inbox", label: "Direct messages → Inbox", help: "Instagram chats shown in Operations › Inbox" },
    ],
  },
  {
    key: "google",
    name: "Google",
    short: "G",
    needs: [
      "A Google Business Profile for the brand.",
      "Google Analytics (and Google Ads, if you run ads).",
      "A Google Cloud project with sign-in set up.",
    ],
    features: [
      { key: "reviews", label: "Reviews → Inbox", help: "Google Business reviews shown in Operations › Inbox" },
      { key: "analytics", label: "Analytics tracking", help: "Count website visits and bookings" },
      { key: "ads", label: "Ads conversion tracking", help: "Count bookings that came from Google Ads" },
      { key: "signin", label: "Customer sign-in with Google", help: "Show a Google button on the customer website" },
    ],
  },
];

/** Platforms the office may add. Facebook, Instagram and Google are always listed; these appear after Add connection. */
export const EXTRA_PLATFORMS: Platform[] = [
  {
    key: "whatsapp", name: "WhatsApp Business", short: "W", about: "Customer chats and booking updates",
    needs: ["A WhatsApp Business account with a dedicated number.", "A Meta Business account and approval for message templates.", "Each message may cost a small fee (Meta rate card)."],
    features: [
      { key: "inbox", label: "Messages → Inbox", help: "Customer WhatsApp chats shown in Operations › Inbox" },
      { key: "updates", label: "Booking updates to customers", help: "Send confirmation and trip updates on WhatsApp" },
    ],
  },
  {
    key: "youtube", name: "YouTube", short: "▶", about: "Channel link and video posts",
    needs: ["A YouTube channel for the brand.", "A Google Cloud project with YouTube access."],
    features: [
      { key: "link", label: "Channel link on websites", help: "Show a YouTube button in the website footer" },
      { key: "post", label: "Upload from admin", help: "Publish videos from admin" },
    ],
  },
  {
    key: "x", name: "X (Twitter)", short: "X", about: "Post updates and offers",
    needs: ["An X account for the brand.", "An X developer account (posting may be paid by X)."],
    features: [{ key: "post", label: "Post from admin", help: "Publish short updates and offers" }],
  },
  {
    key: "linkedin", name: "LinkedIn", short: "in", about: "Company page for corporate customers",
    needs: ["A LinkedIn Company Page (you must be its admin).", "A LinkedIn developer app and approval."],
    features: [{ key: "post", label: "Post from admin", help: "Publish company news to the Page" }],
  },
  {
    key: "telegram", name: "Telegram", short: "✈", about: "Alerts to an office group",
    needs: ["A Telegram bot (made with BotFather).", "The office group the bot should post in."],
    features: [{ key: "alerts", label: "Office alerts", help: "Send new booking and SOS alerts to the office group" }],
  },
];

export const ALL_PLATFORMS: Platform[] = [...PLATFORMS, ...EXTRA_PLATFORMS];
export const CUSTOM_LIMITS = { count: 20, name: 40, url: 300 } as const;
export interface CustomLink { id: string; name: string; url: string }

export interface PlatformState {
  connected: boolean;
  account: string;
  lastSync: Date | null;
  /** Why the last sign-in did not finish (written by the server). */
  error: string;
  features: Record<string, boolean>;
}
export type ConnectionsState = Record<PlatformKey, PlatformState>;
export interface Connections { state: ConnectionsState; added: string[]; custom: CustomLink[] }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** https only, so a saved link cannot run script. */
export function cleanUrl(v: string): string | null {
  try {
    const u = new URL(v.trim());
    return u.protocol === "https:" ? u.toString() : null;
  } catch { return null; }
}

export function connectionsOf(settings: unknown): Connections {
  const root = obj(obj(settings).connections);
  const out = {} as ConnectionsState;
  for (const p of ALL_PLATFORMS) {
    const r = obj(root[p.key]);
    const f = obj(r.features);
    const sync = obj(r.lastSync);
    const date = typeof sync.toDate === "function" ? (sync.toDate as () => Date)() : null;
    out[p.key] = {
      connected: r.connected === true,
      account: typeof r.account === "string" ? r.account.slice(0, 120) : "",
      lastSync: date,
      error: typeof r.error === "string" ? r.error.slice(0, 240) : "",
      features: Object.fromEntries(p.features.map((x) => [x.key, f[x.key] === true])),
    };
  }
  const added = (Array.isArray(root.added) ? root.added : []).filter((k): k is string => typeof k === "string" && EXTRA_PLATFORMS.some((p) => p.key === k));
  const custom = (Array.isArray(root.custom) ? root.custom : []).map(obj)
    .filter((c) => typeof c.id === "string" && typeof c.name === "string" && typeof c.url === "string")
    .map((c) => ({ id: c.id as string, name: (c.name as string).slice(0, CUSTOM_LIMITS.name), url: c.url as string }))
    .slice(0, CUSTOM_LIMITS.count);
  return { state: out, added, custom };
}
