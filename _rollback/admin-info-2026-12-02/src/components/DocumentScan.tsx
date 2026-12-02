import { useEffect, useRef, useState } from "react";
import { patchFrom, reviewRows, scanDocument, type DocumentType, type FieldKey, type ReviewRow, type Warning } from "../ocr";
import { browserRuntime, createWebEngine } from "../ocr/engine.web";
import { Button } from "./ui";

const LABEL: Record<FieldKey, string> = {
  licenceNumber: "Licence number", name: "Name", issueDate: "Issue date", expiryDate: "Valid until", licenceClass: "Licence class",
  vehicleNumber: "Registration number", make: "Make", model: "Model", fuelType: "Fuel", colour: "Colour", year: "Year", regYear: "Registration year", seatsAsPrinted: "Seats as printed",
};
const WARNING: Record<Warning["code"], string> = {
  "not-read": "Could not be read",
  "several-values": "More than one value was seen. Type the right one",
  "non-transport-only": "Only a non-transport validity was found",
  "dates-disagree": "The dates do not agree",
  expired: "This document looks expired",
  "number-differs": "This paper shows a different vehicle number",
  "seats-may-include-driver": "Seat count may include the driver",
  "two-fuels": "Two fuel types are printed",
  "transport-date-assumed": "The NT / T marks could not be read. The lower (transport) date is offered; check both against the card",
  "name-by-position": "Taken from the line above “Son / Daughter / Wife of”. Check the spelling and initials",
  "look-alike": "A letter was read where a digit belongs (O / 0, I / 1). Check it against the document",
};

const engine = createWebEngine(browserRuntime("/ocr/"), { pdf: true });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

interface Found { rows: ReviewRow[]; warnings: Warning[]; lines: string[] }

/**
 * Reads a document in this browser and offers what it read. Nothing goes into the form until the person presses
 * "Use ticked values", a typed value is replaced only when it is ticked, and nothing is saved or approved here.
 */
export default function DocumentScan({ type, title, current, vehicleNumber, onUse }: {
  type: DocumentType;
  title: string;
  /** The form's present values, only for the fields this form has. */
  current: Partial<Record<FieldKey, string>>;
  vehicleNumber?: string;
  onUse: (values: Partial<Record<FieldKey, string>>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [ticked, setTicked] = useState<Set<FieldKey>>(new Set());
  const [edited, setEdited] = useState<Partial<Record<FieldKey, string>>>({});
  const [used, setUsed] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const scan = async (files: File[]) => {
    if (!files.length) return;
    stop.current?.abort();
    const run = new AbortController();
    stop.current = run;
    setBusy(true); setError(null); setFound(null); setUsed(false); setEdited({});
    const outcome = await scanDocument(engine, type, files, { today: today(), ...(vehicleNumber ? { expectedVehicleNumber: vehicleNumber } : {}) }, { signal: run.signal });
    if (stop.current !== run) return;
    setBusy(false);
    if (!outcome.ok) { if (outcome.code !== "cancelled") setError(outcome.message); return; }
    const rows = reviewRows(outcome.result, current);
    // Only what this form asks for is talked about.
    setFound({ rows, warnings: outcome.result.warnings.filter((w) => !w.field || w.field in current), lines: outcome.lines.filter((l) => l.trim()) });
    setTicked(new Set(rows.filter((r) => r.preselected).map((r) => r.field)));
    if (!rows.length) setError("The details this form needs could not be read. Use a sharp, straight, close photo, or type them.");
  };

  const use = () => {
    if (!found) return;
    onUse(patchFrom(found.rows, ticked, edited));
    setFound(null);
    setUsed(true);
  };
  const toggle = (field: FieldKey) => setTicked((t) => { const next = new Set(t); if (!next.delete(field)) next.add(field); return next; });

  return (
    <div className="grid gap-2 rounded-lg border border-line bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="flex-1 min-w-[160px] text-[12.5px] text-ink">{title}</strong>
        {busy ? (
          <><span className="text-[12px] text-muted" role="status">Reading… the first scan takes longer.</span><Button variant="ghost" onClick={() => { stop.current?.abort(); setBusy(false); }}>Cancel</Button></>
        ) : (
          <label className="ds-btn ds-btn-secondary cursor-pointer">
            Choose photo or PDF
            <input type="file" className="sr-only" multiple accept="image/jpeg,image/png,image/webp,application/pdf" aria-label={title}
              onChange={(e) => { const files = Array.from(e.target.files ?? []).slice(0, 2); e.target.value = ""; void scan(files); }} />
          </label>
        )}
      </div>
      {error ? <p className="text-[12px] font-semibold text-brand" role="alert">{error}</p> : null}
      {used ? <p className="text-[12px] text-muted" role="status">Added to the form. Check every value against the document.</p> : null}
      {found?.warnings.map((w, i) => (
        <p key={i} className="text-[11.5px] text-brand">{w.field ? `${LABEL[w.field]}: ` : ""}{WARNING[w.code]}{w.choices?.length ? ` (${w.choices.join(" / ")})` : ""}</p>
      ))}
      {found ? (
        <details className="text-[11.5px] text-muted">
          <summary className="cursor-pointer">Show the text that was read ({found.lines.length} lines)</summary>
          <pre className="mt-1 max-h-[200px] overflow-auto whitespace-pre-wrap rounded border border-line p-2 text-[11px]">{found.lines.join("\n") || "No text was found in this file."}</pre>
        </details>
      ) : null}
      {found?.rows.length ? (
        <>
          <ul className="grid gap-2">
            {found.rows.map((r) => (
              <li key={r.field} className="grid gap-1">
                <label className="flex items-center gap-2 text-[12px]">
                  <input type="checkbox" checked={ticked.has(r.field)} onChange={() => toggle(r.field)} />
                  <span className="w-[130px] shrink-0 font-semibold">{LABEL[r.field]}</span>
                  <input className="ds-input flex-1" aria-label={`${LABEL[r.field]} read from the document`} value={edited[r.field] ?? r.scanned}
                    onChange={(e) => setEdited((v) => ({ ...v, [r.field]: e.target.value }))} />
                </label>
                {r.replaces ? <span className="text-[11px] text-brand">The form has “{r.current}”. Tick to replace it.</span>
                  : r.needsCheck ? <span className="text-[11px] text-brand">Check this against the document.</span> : null}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!ticked.size} onClick={use}>Use ticked values</Button>
            <Button variant="ghost" onClick={() => setFound(null)}>Ignore</Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
