// Admin panel language: English (default) or Tamil (தமிழ்).
// Persisted in localStorage ('nesam.admin.lang') and synced across tabs.
// Switching language updates <html lang="ta|en"> and re-renders subscribers cleanly without remounting routes.
import { useCallback, useSyncExternalStore } from "react";
import { TA } from "./ta";

export type Lang = "en" | "ta";
export type Vars = Record<string, string | number>;
export type Translate = (text: string, vars?: Vars) => string;

export const LANGUAGES: readonly { id: Lang; label: string; short: string }[] = [
  { id: "en", label: "English", short: "EN" },
  { id: "ta", label: "தமிழ்", short: "தமிழ்" },
];

export const LANG_STORAGE_KEY = "nesam.admin.lang";
const DEFAULT_LANG: Lang = "en";

const isLang = (v: unknown): v is Lang => v === "en" || v === "ta";

function readStored(): Lang {
  try {
    const v = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(v) ? v : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

let current: Lang = typeof window === "undefined" ? DEFAULT_LANG : readStored();
const listeners = new Set<() => void>();

function applyToDocument(lang: Lang): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lang;
}
applyToDocument(current);

function emit(): void {
  applyToDocument(current);
  listeners.forEach((fn) => fn());
}

export const getLanguage = (): Lang => current;

export function setLanguage(lang: Lang): void {
  if (!isLang(lang) || lang === current) return;
  current = lang;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* private mode / storage full */
  }
  emit();
}

function onStorage(e: StorageEvent): void {
  if (e.key !== LANG_STORAGE_KEY) return;
  const next = isLang(e.newValue) ? e.newValue : DEFAULT_LANG;
  if (next === current) return;
  current = next;
  emit();
}

export function subscribeLanguage(fn: () => void): () => void {
  listeners.add(fn);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

const fill = (text: string, vars?: Vars) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;

const MIN_FIXED_CHARS = 5;
interface Pattern {
  re: RegExp;
  names: string[];
  out: string;
}
let patterns: Pattern[] | null = null;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function buildPatterns(): Pattern[] {
  const list: Pattern[] = [];
  for (const [key, out] of Object.entries(TA)) {
    if (!key.includes("{") || key.replace(/\{\w+\}/g, "").trim().length < MIN_FIXED_CHARS) continue;
    const names: string[] = [];
    const src = key
      .split(/(\{\w+\})/)
      .map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (!m) return escapeRe(part);
        names.push(m[1]!);
        return "(.+?)";
      })
      .join("");
    list.push({ re: new RegExp(`^${src}$`, "s"), names, out });
  }
  // Longer static templates first so specific phrases beat generic ones.
  list.sort((a, b) => b.out.length - a.out.length);
  return list;
}

const matched = new Map<string, string | null>();
function matchPattern(text: string): string | null {
  const known = matched.get(text);
  if (known !== undefined) return known;
  patterns ??= buildPatterns();
  let result: string | null = null;
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (!m) continue;
    const vars: Vars = {};
    p.names.forEach((name, i) => {
      const v = m[i + 1]!;
      vars[name] = TA[v] ?? v;
    });
    result = fill(p.out, vars);
    break;
  }
  if (matched.size > 4000) matched.clear();
  matched.set(text, result);
  return result;
}

/** Lookup helper with suffix/prefix punctuation support (`:`, `...`, `…`, `*`, `→`). */
export function lookupTamil(text: string): string | null {
  const exact = TA[text];
  if (exact !== undefined) return exact;

  // Handle common trailing/leading UI decorators cleanly
  const colonMatch = /^(.+?)\s*:\s*$/.exec(text);
  if (colonMatch) {
    const base = TA[colonMatch[1]!] ?? matchPattern(colonMatch[1]!);
    if (base) return `${base}:`;
  }

  const reqMatch = /^(.+?)\s+\*$/.exec(text);
  if (reqMatch) {
    const base = TA[reqMatch[1]!];
    if (base) return `${base} *`;
  }

  const arrowEndMatch = /^(.+?)\s+→$/.exec(text);
  if (arrowEndMatch) {
    const base = TA[arrowEndMatch[1]!];
    if (base) return `${base} →`;
  }

  const arrowStartMatch = /^→\s+(.+)$/.exec(text);
  if (arrowStartMatch) {
    const base = TA[arrowStartMatch[1]!];
    if (base) return `→ ${base}`;
  }

  // Handle trailing count in parentheses: e.g. "All Trips (14)" or "Nesam Cabs (5)"
  const parenCountMatch = /^(.+?)\s+\((\d+)\)$/.exec(text);
  if (parenCountMatch) {
    const base = TA[parenCountMatch[1]!];
    if (base) return `${base} (${parenCountMatch[2]})`;
  }

  return matchPattern(text);
}

/** Translate `text` in `lang` (current language by default), filling `{name}` vars. */
export function translate(text: string, vars?: Vars, lang: Lang = current): string {
  if (!text || typeof text !== "string") return text;
  if (lang !== "ta") return fill(text, vars);
  const exact = TA[text];
  if (exact !== undefined) return fill(exact, vars);
  if (vars) return fill(text, vars);
  return lookupTamil(text) ?? text;
}

export function useLanguage(): Lang {
  return useSyncExternalStore(subscribeLanguage, getLanguage, () => DEFAULT_LANG);
}

export function useT(): Translate {
  const lang = useLanguage();
  return useCallback<Translate>((text, vars) => translate(text, vars, lang), [lang]);
}
