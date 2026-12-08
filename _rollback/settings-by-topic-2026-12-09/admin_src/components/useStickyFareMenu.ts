import { useEffect, useRef } from "react";
import "../styles/fareStickyMenu.css";

/**
 * Keeps the pinned Fare Settings menu placed right: tells the CSS how tall the top bar is,
 * keeps in-page jumps clear of the pinned rows, and starts a newly chosen page from its top.
 * `view` names the open page; it changes only when another menu item is chosen.
 */
export function useStickyFareMenu(view: string) {
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".ds-header");
    const menu = document.querySelector<HTMLElement>(".fare-reference .fs-tiles");
    if (!header || !menu) return;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty("--fs-head", `${header.offsetHeight}px`);
      const pinned = getComputedStyle(menu).position === "sticky" ? menu.offsetHeight : 0;
      // For a second row pinned under the menu (Rules & Limits views).
      root.style.setProperty("--fs-menu", `${pinned}px`);
      root.style.scrollPaddingTop = pinned ? `calc(${header.offsetHeight + pinned + 12}px + var(--hub-bar, 0px))` : "";
    };
    const watch = new ResizeObserver(apply);
    watch.observe(header);
    watch.observe(menu);
    window.addEventListener("resize", apply);
    apply();
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", apply);
      root.style.removeProperty("--fs-head");
      root.style.removeProperty("--fs-menu");
      root.style.scrollPaddingTop = "";
    };
  }, []);

  // The first view is left alone, so coming back from a tool page keeps its restored scroll position.
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    window.scrollTo(0, 0);
  }, [view]);
}
