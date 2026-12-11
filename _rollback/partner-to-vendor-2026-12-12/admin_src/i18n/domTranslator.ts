// Non-invasive, reversible Tamil translator for the entire NESAM Admin Panel.
// Translates visible text nodes and UI attributes (placeholder, title, aria-label) when lang === "ta"
// and restores exact original English strings when switching back to "en" — without modifying component logic.
import { getLanguage, lookupTamil, subscribeLanguage, type Lang } from "./index";

const ATTRS = ["placeholder", "title", "aria-label"] as const;
const SKIP_SELECTOR =
  "#printable-invoice, [data-no-translate], script, style, noscript, textarea, code, pre, kbd, .font-mono, svg";

const originals = new WeakMap<Text, string>();
const lastWritten = new WeakMap<Text, string>();
const pinnedOptions = new WeakSet<HTMLOptionElement>();

const origAttrs = new WeakMap<Element, Map<string, string>>();
const lastAttrWritten = new WeakMap<Element, Map<string, string>>();

let mounted = false;

function shouldSkipElement(el: Element | null): boolean {
  if (!el) return false;
  return el.closest(SKIP_SELECTOR) !== null;
}

function looksLikeDataValue(s: string): boolean {
  if (!/[A-Za-z]/.test(s)) return true;
  if (/\S+@\S+\.\S+/.test(s)) return true;
  if (/^https?:\/\//i.test(s)) return true;
  if (/^₹[\d,.\s-]+$/.test(s)) return true;
  if (/^[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{1,3}[\s-]?\d{3,4}$/.test(s)) return true;
  return false;
}

function translateCore(core: string): string | null {
  if (!core || looksLikeDataValue(core)) return null;
  const direct = lookupTamil(core);
  if (direct !== null) return direct;

  // Handle compound status/meta lines joined by " · " or " • "
  for (const sep of [" · ", " • "]) {
    if (!core.includes(sep)) continue;
    const parts = core.split(sep);
    let changed = false;
    const mapped = parts.map((p) => {
      const t = p.trim();
      if (!t || looksLikeDataValue(t)) return p;
      const tr = lookupTamil(t);
      if (tr !== null && tr !== t) {
        changed = true;
        return p.replace(t, tr);
      }
      return p;
    });
    if (changed) return mapped.join(sep);
  }
  return null;
}

function processTextNode(node: Text, lang: Lang): void {
  const parent = node.parentElement;
  if (!parent || shouldSkipElement(parent)) return;

  const cur = node.nodeValue ?? "";
  if (lastWritten.get(node) !== cur) {
    originals.set(node, cur);
    if (parent instanceof HTMLOptionElement && pinnedOptions.has(parent)) {
      parent.setAttribute("value", cur.trim());
    }
  }

  const orig = originals.get(node) ?? cur;

  if (lang === "en") {
    if (cur !== orig) {
      lastWritten.delete(node);
      node.nodeValue = orig;
    }
    if (parent instanceof HTMLOptionElement && pinnedOptions.has(parent)) {
      parent.removeAttribute("value");
      pinnedOptions.delete(parent);
    }
    return;
  }

  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(orig);
  const lead = m?.[1] ?? "";
  const core = m?.[2] ?? "";
  const trail = m?.[3] ?? "";
  const translated = translateCore(core);
  if (translated === null) return;

  // Preserve option.value if an <option> had no explicit value attribute
  if (parent instanceof HTMLOptionElement && !parent.hasAttribute("value")) {
    parent.setAttribute("value", core);
    pinnedOptions.add(parent);
  }

  const next = `${lead}${translated}${trail}`;
  if (cur !== next) {
    lastWritten.set(node, next);
    node.nodeValue = next;
  }
}

function processAttributes(el: Element, lang: Lang): void {
  if (shouldSkipElement(el)) return;

  for (const attr of ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const cur = el.getAttribute(attr) ?? "";
    let origMap = origAttrs.get(el);
    let writtenMap = lastAttrWritten.get(el);

    if (writtenMap?.get(attr) !== cur) {
      if (!origMap) {
        origMap = new Map();
        origAttrs.set(el, origMap);
      }
      origMap.set(attr, cur);
    }

    const orig = origMap?.get(attr) ?? cur;

    if (lang === "en") {
      if (cur !== orig) {
        writtenMap?.delete(attr);
        el.setAttribute(attr, orig);
      }
      continue;
    }

    const translated = translateCore(orig.trim());
    if (translated === null) continue;
    if (cur !== translated) {
      if (!writtenMap) {
        writtenMap = new Map();
        lastAttrWritten.set(el, writtenMap);
      }
      writtenMap.set(attr, translated);
      el.setAttribute(attr, translated);
    }
  }
}

function applyTree(root: Node, lang: Lang): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextNode(root as Text, lang);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;

  if (root instanceof Element) {
    if (shouldSkipElement(root)) return;
    processAttributes(root, lang);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        return shouldSkipElement(node as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let cur: Node | null = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) processTextNode(cur as Text, lang);
    else if (cur instanceof Element) processAttributes(cur, lang);
    cur = walker.nextNode();
  }
}

export function mountDomTranslator(): void {
  if (mounted || typeof document === "undefined") return;
  mounted = true;

  const initial = getLanguage();
  if (initial === "ta") applyTree(document.body, "ta");

  subscribeLanguage(() => {
    applyTree(document.body, getLanguage());
  });

  const observer = new MutationObserver((mutations) => {
    const lang = getLanguage();
    if (lang !== "ta") return;

    for (const m of mutations) {
      if (m.type === "characterData") {
        processTextNode(m.target as Text, lang);
      } else if (m.type === "attributes" && m.target instanceof Element) {
        processAttributes(m.target, lang);
      } else if (m.type === "childList") {
        m.addedNodes.forEach((n) => applyTree(n, lang));
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS],
  });
}
