import { useEffect, useMemo, useState } from "react";
import { callFunction, ActionError } from "../services/callables";
import { subscribeToDocument } from "../services/adminFirestoreService";
import {
  BRANDS, BRAND_NAMES, MESSAGE_MAX, SERVICE_ABOUT, SERVICE_KEYS, SERVICE_LABELS, isOpen, newlyClosed, parseAvailability, sameAvailability, setOpen,
  type ServiceAvailability, type ServiceKey,
} from "../domain/serviceAvailability";
import { useCan, useCanDo } from "./AccessContext";
import { Switch } from "./booking/ruleControls";
import { Notice } from "./FormKit";
import InfoTip from "./ui/InfoTip";
import "../styles/ruleBoard.css";
import "../styles/serviceAvailability.css";

/**
 * Master Settings → Service area → Services open for booking.
 * One switch for each service of each brand. A service that is OFF takes no new customer bookings or quotes on that brand's
 * website and app; bookings already made, trips on the road and the office's own phone bookings carry on.
 */
export default function ServiceAvailabilityCard() {
  const canEdit = useCan("system") && useCanDo("Settings", "edit");
  const [saved, setSaved] = useState<ServiceAvailability | null>(null);
  const [draft, setDraft] = useState<ServiceAvailability | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => subscribeToDocument<unknown>("settings/service_availability", (doc) => {
    const next = parseAvailability(doc);
    setSaved(next);
    // What is saved fills the switches until one is touched.
    setDraft((cur) => (cur && saved && !sameAvailability(cur, saved) ? cur : next));
  }, (m) => setLoadError(m)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const cfg = draft ?? saved;
  const dirty = !!(draft && saved && !sameAvailability(draft, saved));
  const turningOff = draft && saved ? newlyClosed(saved, draft) : 0;
  const locked = !canEdit || !cfg || busy;
  const anyOff = (key: ServiceKey) => !!cfg && BRANDS.some((b) => !isOpen(cfg, b, key));
  const allOn = (key: ServiceKey) => !!cfg && BRANDS.every((b) => isOpen(cfg, b, key));

  const change = (next: ServiceAvailability) => { setDraft(next); setMsg(null); };
  const note = (key: ServiceKey, text: string) => cfg && change({ ...cfg, messages: { ...cfg.messages, [key]: text } });

  const save = async () => {
    if (locked || !dirty || !draft || !saved) return;
    setBusy(true); setMsg(null);
    try {
      // A message only matters for a service that is off somewhere; the rest are not sent.
      const messages: Record<string, string> = {};
      for (const key of SERVICE_KEYS) if (draft.messages[key]?.trim() && BRANDS.some((b) => !isOpen(draft, b, key))) messages[key] = draft.messages[key]!.trim();
      await callFunction("saveServiceAvailability", { closed: draft.closed, messages, expectedVersion: saved.version });
      setMsg({ ok: true, text: "Saved. It applies to new bookings at once." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : "It was not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(() => SERVICE_KEYS, []);

  return (
    <div className="rb-sheet sa-sheet">
      <div className="rb-head">
        <h3>Services open for booking</h3>
        <InfoTip title="Services open for booking"
          what="Switch a service off for a brand and customers can no longer get a quote or book it on that brand's website and app. It shows a plain line instead."
          how="Bookings already made, trips on the road and the office's own phone bookings (Quick Fare, New booking) carry on as usual. Turn it back on and it works at once."
          caution="Only new customer bookings stop. Duties already published stay open to drivers." />
      </div>
      {loadError ? <div className="rb-note"><Notice tone="error">The switches could not be read: {loadError}</Notice></div> : null}

      <div className="sa-table" role="table" aria-label="Services open for booking">
        <div className="sa-row sa-headrow" role="row">
          <span role="columnheader">Service</span>
          <span role="columnheader" className="sa-cell">All brands</span>
          {BRANDS.map((b) => <span key={b} role="columnheader" className="sa-cell">{BRAND_NAMES[b]}</span>)}
        </div>
        {rows.map((key) => (
          <div key={key} className={`sa-row ${anyOff(key) ? "is-off" : ""}`} role="row">
            <span role="rowheader" className="sa-name">
              <strong>{SERVICE_LABELS[key]}</strong>
              <small>{SERVICE_ABOUT[key]}</small>
            </span>
            <span role="cell" className="sa-cell sa-all">
              <Switch bare label={`${SERVICE_LABELS[key]} · all brands`} checked={allOn(key)} disabled={locked}
                onChange={(v) => cfg && change(setOpen(cfg, key, BRANDS, v))} />
            </span>
            {BRANDS.map((b) => (
              <span key={b} role="cell" className="sa-cell">
                <Switch bare label={`${SERVICE_LABELS[key]} · ${BRAND_NAMES[b]}`} checked={!!cfg && isOpen(cfg, b, key)} disabled={locked}
                  onChange={(v) => cfg && change(setOpen(cfg, key, [b], v))} />
                <em className="sa-state">{cfg && isOpen(cfg, b, key) ? "On" : "Off"}</em>
              </span>
            ))}
          </div>
        ))}
      </div>

      {cfg && rows.some(anyOff) ? (
        <div className="sa-messages">
          <h4>What customers read</h4>
          {rows.filter(anyOff).map((key) => (
            <label key={key} className="sa-msg">
              <span>{SERVICE_LABELS[key]}</span>
              <input className="ds-input" maxLength={MESSAGE_MAX} disabled={locked} value={cfg.messages[key] ?? ""} onChange={(e) => note(key, e.target.value)}
                placeholder={`${SERVICE_LABELS[key]} bookings are not available right now. Please try again later or call us.`} />
            </label>
          ))}
        </div>
      ) : null}

      <div className="rb-foot">
        {msg ? <p role="status" className={msg.ok ? "sa-ok" : "sa-bad"}>{msg.text}</p> : null}
        {canEdit
          ? <button type="button" onClick={() => void save()} disabled={!dirty || locked}>{busy ? "Saving…" : turningOff ? `Save and switch off ${turningOff}` : "Save"}</button>
          : <p>Changing these needs the Settings permission.</p>}
      </div>
    </div>
  );
}
