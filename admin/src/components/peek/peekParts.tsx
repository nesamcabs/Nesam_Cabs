import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "../../utils/clipboard";
import { Button, Icon } from "../ui";

/** Pieces the booking, driver and car panels share. */

const dial = (n: string) => `tel:${n.replace(/[^\d+]/g, "")}`;
const whatsApp = (n: string) => `https://wa.me/${(n.replace(/\D/g, "").length === 10 ? "91" : "") + n.replace(/\D/g, "")}`;

export function Phone({ number }: { number: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="rpk-phone">
      <b>{number}</b>
      <a className="ds-btn ds-btn-secondary ds-btn-sm" href={dial(number)}><Icon name="phone" size={13} />Call</a>
      <a className="ds-btn ds-btn-ghost ds-btn-sm" href={whatsApp(number)} target="_blank" rel="noreferrer">WhatsApp</a>
      <Button size="sm" variant="ghost" icon="copy" onClick={() => void copyText(number).then(setCopied)}>{copied ? "Copied" : "Copy"}</Button>
    </span>
  );
}

export function Section({ title, rows, children }: { title: string; rows: ReadonlyArray<readonly [string, ReactNode]>; children?: ReactNode }) {
  return (
    <section className="rpk-card">
      <h3>{title}</h3>
      {rows.length > 0 && (
        <dl>
          {rows.map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v === "" || v === null || v === undefined ? "—" : v}</dd></div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}

/** Escape acts on the panel only, even when the popup underneath listens for Escape too. */
export function useEscape(action: () => void) {
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
