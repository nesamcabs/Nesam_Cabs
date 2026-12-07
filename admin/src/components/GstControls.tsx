import { useCallback, useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../services/firebase";
import { callFunction } from "../services/callables";
import { DEFAULT_GST_CONTROLS, gstControlsOf, type GstControls as Controls } from "../domain/gstControls";
import { gstStateLabel, stateOfGstin } from "../domain/gstStates";
import { gstinProblem, normalizeGstin } from "../domain/gstin";
import { downloadCommissionPdf, generateCommissionInvoices, listCommissionInvoices, savePartnerGst, voidCommissionInvoice, type CommissionInvoice, type HeldPartner, type PartnerGst } from "../services/commissionInvoiceService";
import { useDrivers, useVendors } from "../hooks/useOfficeData";
import { useAccess, useCan, useCanDo } from "./AccessContext";
import GstStateOptions from "./GstStateOptions";
import SearchSelect from "./ui/SearchSelect";
import InfoTip from "./ui/InfoTip";
import { Badge, Button } from "./ui";
import { displayName, money } from "../utils/displayFormat";

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
/** The last twelve finished months, newest first, as "YYYY-MM" in India time. */
function finishedMonths(): string[] {
  const now = new Date(Date.now() + 330 * 60000);
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i - 1, 1)).toISOString().slice(0, 7));
}
const monthText = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

/** Company-wide GST controls (commission GST, s.9(5), return journey) and the partner commission invoices. */
export default function GstControls({ onDirtyChange }: { onDirtyChange: (value: boolean) => void }) {
  const access = useAccess();
  const canEdit = access.isSuper;
  const [saved, setSaved] = useState<Controls | null>(null);
  const [draft, setDraft] = useState<Controls>(DEFAULT_GST_CONTROLS);
  const [dirty, setDirty] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    try {
      return onSnapshot(doc(db, "business_config", "gst_controls"), (s) => setSaved(gstControlsOf(s.data())), () => setMessage("The GST controls could not be read."));
    } catch { return undefined; }
  }, []);
  useEffect(() => { if (saved && !dirty) setDraft(saved); }, [saved, dirty]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  const edit = (patch: Partial<Controls>) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true); setMessage(""); };
  const commission = (patch: Partial<Controls["commission"]>) => edit({ commission: { ...draft.commission, ...patch } });
  const save = async () => {
    if (reason.trim().length < 5) return setMessage("Enter a change reason (at least 5 characters).");
    setBusy(true); setMessage("");
    try {
      await callFunction("saveGstControls", { ...draft, reason: reason.trim() });
      setDirty(false); setReason(""); setMessage("Saved. Bills already issued keep their own tax.");
    } catch (e) { setMessage(errorText(e, "The GST controls could not be saved.")); }
    finally { setBusy(false); }
  };
  const rate = Math.round(draft.commission.rate * 10000) / 100;
  const on = saved?.commission.on === true;

  return <>
    <section className="gst-sec gst-full" aria-label="Commission, e-commerce and return journey">
      <header className="gst-head">
        <b className="gst-num" aria-hidden="true">5</b>
        <h2>Commission, 9(5) and return journey</h2>
        <InfoTip title="Company-wide controls" how={<>
          <p>These apply to every brand and service, whatever the bar above shows. Only the Master account can save them, and each one starts switched off.</p>
          <p><strong>Commission GST</strong> (IGST Act 12(2)): the commission NESAM already keeps is treated as including GST. Nothing extra is taken from a partner.</p>
          <p><strong>Section 9(5)</strong>: new bills for partner rides are marked and totalled apart in Reports &amp; GST. Own Fleet rides are not marked.</p>
          <p><strong>Return journey</strong> (IGST Act 12(9)): an automatic bill is held only for a round trip by a customer without GSTIN whose drop is in another state.</p>
        </>} />
      </header>
      <fieldset disabled={busy || !canEdit || !saved}>
        <h3 className="gst-group">Commission from partners</h3>
        <div className="gst-grid" data-cols="2">
          <label className="ds-field"><span>GST on commission (CA)</span><select className="ds-select" value={draft.commission.on ? "on" : "off"} onChange={(e) => commission({ on: e.target.value === "on" })}><option value="off">Off — no commission invoice</option><option value="on">On — GST inside the commission</option></select></label>
          <label className="ds-field"><span>Commission GST rate (%)</span><input className="ds-input" type="number" min="0" max="40" step="0.01" disabled={!draft.commission.on} value={Number.isFinite(rate) ? rate : ""} onChange={(e) => commission({ rate: e.target.value === "" ? NaN : Number(e.target.value) / 100 })} /></label>
          <label className="ds-field"><span>Commission SAC</span><input className="ds-input" inputMode="numeric" maxLength={8} disabled={!draft.commission.on} value={draft.commission.sac} onChange={(e) => commission({ sac: e.target.value.replace(/\D/g, "") })} /><small>The code your accountant gives.</small></label>
          <label className="ds-field"><span>Invoice making</span><select className="ds-select" disabled={!draft.commission.on} value={draft.commission.auto ? "auto" : "manual"} onChange={(e) => commission({ auto: e.target.value === "auto" })}><option value="auto">Automatic, after each month ends</option><option value="manual">Only when the button is pressed</option></select>{saved?.commission.on && saved.commission.auto && saved.commission.since && <small>Automatic from {monthText(saved.commission.since)} onwards.</small>}</label>
        </div>
        <h3 className="gst-group">Customer bills</h3>
        <div className="gst-grid" data-cols="2">
          <label className="ds-field"><span>E-commerce operator, s.9(5) (CA)</span><select className="ds-select" value={draft.eco95 ? "on" : "off"} onChange={(e) => edit({ eco95: e.target.value === "on" })}><option value="off">Off — not recorded</option><option value="on">On — mark and total partner rides</option></select></label>
          <label className="ds-field"><span>Round trip return journey (CA)</span><select className="ds-select" value={draft.returnLeg} onChange={(e) => edit({ returnLeg: e.target.value as Controls["returnLeg"] })}><option value="pickup">One bill on the pickup state</option><option value="review">Hold for office check if the return starts in another state</option></select></label>
        </div>
        <h3 className="gst-group">Approval</h3>
        <div className="gst-grid" data-cols="2">
          <label className="ds-field"><span>Approved tax reference</span><input className="ds-input" maxLength={300} value={draft.reference} onChange={(e) => edit({ reference: e.target.value })} /><small>Needed to switch anything on.</small></label>
          <label className="ds-field"><span>Reason for change *</span><input className="ds-input" maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setDirty(true); setMessage(""); }} /></label>
        </div>
        <div className="gst-actions"><Button variant="primary" onClick={save} disabled={!dirty}>{busy ? "Saving…" : "Save controls"}</Button></div>
        {!canEdit && <p className="gst-hint">Only the Master account can change these.</p>}
      </fieldset>
      {message && <p className="gst-line" role="status">{message}</p>}
    </section>
    <CommissionInvoices on={on} auto={on && saved?.commission.auto === true} />
  </>;
}

type PartnerKey = { type: "vendor" | "driver"; id: string };

function CommissionInvoices({ on, auto }: { on: boolean; auto: boolean }) {
  const finance = useCan("finance");
  const create = useCanDo("Invoices", "create");
  const approve = useCanDo("Invoices", "approve");
  const months = finishedMonths();
  const [month, setMonth] = useState(months[0]!);
  const [invoices, setInvoices] = useState<CommissionInvoice[] | null>(null);
  const [details, setDetails] = useState<PartnerGst[]>([]);
  const [held, setHeld] = useState<HeldPartner[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [partner, setPartner] = useState<PartnerKey | null>(null);
  const [gstin, setGstin] = useState("");
  const [state, setState] = useState("");
  const vendors = useVendors().rows ?? [];
  const drivers = useDrivers().rows ?? [];

  const load = useCallback(async () => {
    try {
      const result = await listCommissionInvoices([month]);
      setInvoices(result.invoices); setDetails(result.partners); setHeld(result.held ?? []);
    } catch (e) { setInvoices([]); setMessage(errorText(e, "Commission invoices are not available yet.")); }
  }, [month]);
  useEffect(() => { setInvoices(null); setHeld([]); setMessage(""); void load(); }, [load]);

  const choose = (next: PartnerKey | null) => {
    setPartner(next);
    const found = next && details.find((d) => d.type === next.type && d.partnerId === next.id);
    setGstin(found ? found.gstin : ""); setState(found ? found.state : "");
  };
  const generate = async () => {
    setBusy(true); setMessage("");
    try {
      let issued = 0, report = await generateCommissionInvoices(month);
      issued += report.issued;
      for (let round = 0; !report.done && round < 20; round++) { report = await generateCommissionInvoices(month); issued += report.issued; }
      await load();
      setHeld(report.held);
      setMessage(`${issued} issued · ${report.held.length} need details${report.partners ? "" : " · no commission recorded in this month"}${report.done ? "" : " · press again for the rest"}.`);
    } catch (e) { setMessage(errorText(e, "The invoices could not be made.")); }
    finally { setBusy(false); }
  };
  const cancel = async (inv: CommissionInvoice) => {
    if (voidReason.trim().length < 5) return setMessage("Enter the void reason (at least 5 characters).");
    if (!window.confirm(`Void ${inv.invoiceNumber}? Its number is never used again.`)) return;
    setBusy(true); setMessage("");
    try { await voidCommissionInvoice(inv.id, voidReason.trim()); setVoidReason(""); await load(); setMessage(`${inv.invoiceNumber} voided.`); }
    catch (e) { setMessage(errorText(e, "The invoice could not be voided.")); }
    finally { setBusy(false); }
  };
  const saveDetails = async () => {
    if (!partner) return setMessage("Choose a partner.");
    const number = normalizeGstin(gstin);
    const problem = number ? gstinProblem(number) : "";
    if (problem) return setMessage(problem);
    setBusy(true); setMessage("");
    try {
      const result = await savePartnerGst({ ...partner, gstin: number, state: number ? "" : state });
      setDetails((all) => [...all.filter((d) => !(d.type === partner.type && d.partnerId === partner.id)), { type: partner.type, partnerId: partner.id, ...result }]);
      setHeld((all) => all.filter((h) => !(h.type === partner.type && h.id === partner.id)));
      setMessage("Partner GST details saved.");
    } catch (e) { setMessage(errorText(e, "The details could not be saved.")); }
    finally { setBusy(false); }
  };
  const live = (invoices ?? []).filter((i) => i.invoiceStatus === "Issued");

  return <section className="gst-sec gst-full" aria-label="Partner commission invoices">
    <header className="gst-head">
      <b className="gst-num" aria-hidden="true">6</b>
      <h2>Partner commission invoices</h2>
      <Badge tone={on ? "green" : "amber"}>{auto ? "Automatic" : on ? "By button" : "Off"}</Badge>
      <InfoTip title="Partner commission invoices" how={<>
        <p>One tax invoice per partner for a finished month, from the commission recorded on completed trips, billed by the company GSTIN.</p>
        <p>Place of supply: the partner's GSTIN state; without a GSTIN, the state of their address; with no address, the company's state.</p>
        <p>A GSTIN typed by a partner is used only after you save it here.</p>
        <p>With <strong>Automatic</strong>, the server makes them after each month ends, starting with the month it was switched on; older months are made with the button. A partner listed as needing details is tried again after you save them. A voided invoice is not made again by itself.</p>
      </>} />
    </header>
    <div className="gst-grid" data-cols="2">
      <label className="ds-field"><span>Commission month</span><select className="ds-select" value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{monthText(m)}</option>)}</select></label>
      <label className="ds-field"><span>Void reason</span><input className="ds-input" maxLength={300} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} /><small>Fill in before voiding an invoice.</small></label>
    </div>
    <div className="gst-actions"><Button variant="primary" onClick={generate} disabled={busy || !on || !finance || !create}>{busy ? "Working…" : `Make invoices for ${monthText(month)}`}</Button></div>
    {message && <p className="gst-line" role="status">{message}</p>}
    {held.length > 0 && <ul className="gst-log gst-held">
      {held.map((h) => <li key={`${h.type}_${h.id}`}><strong>{displayName(h.name)}</strong><span>{h.type === "vendor" ? "NESAM Partner" : "NESAM Driver"}</span><span>{h.reason}</span><span><Button size="sm" onClick={() => choose({ type: h.type, id: h.id })}>Add details</Button></span></li>)}
    </ul>}
    {invoices === null ? <p className="gst-line">Loading…</p> : !invoices.length ? <p className="gst-line">No commission invoices for {monthText(month)}.</p> : <>
      <p className="gst-line">{live.length} issued · GST {money(live.reduce((s, i) => s + i.totalTax, 0))} · Total {money(live.reduce((s, i) => s + i.grandTotal, 0))}</p>
      <ul className="gst-log gst-bills">
        {invoices.map((i) => <li key={i.id}>
          <strong>{i.invoiceNumber}</strong>
          <span>{displayName(i.partnerSnapshot.name)}</span>
          <span>{i.placeOfSupply} · {i.taxSplit}</span>
          <span>GST {money(i.totalTax)} of {money(i.grandTotal)}</span>
          <span>{i.invoiceStatus === "Cancelled" ? <Badge tone="amber">Void</Badge> : <><Button size="sm" onClick={() => downloadCommissionPdf(i)}>PDF</Button>{finance && approve && <Button size="sm" variant="ghost" disabled={busy} onClick={() => cancel(i)}>Void</Button>}</>}</span>
        </li>)}
      </ul>
    </>}

    <h3 className="gst-group">Partner GSTIN and state</h3>
    <fieldset disabled={busy || !finance || !create}>
      <div className="gst-grid" data-cols="3">
        <label className="ds-field"><span>Partner</span>
          <SearchSelect className="ds-select" value={partner ? `${partner.type}:${partner.id}` : ""} onChange={(e) => { const [type, id] = e.target.value.split(":"); choose(id ? { type: type as PartnerKey["type"], id } : null); }}>
            <option value="">Choose a partner</option>
            <optgroup label="NESAM Partners">{vendors.map((v) => <option key={v.id} value={`vendor:${v.id}`}>{displayName(v.companyName || v.name)} · {v.phone}</option>)}</optgroup>
            <optgroup label="Drivers">{drivers.map((d) => <option key={d.id} value={`driver:${d.id}`}>{displayName(d.name)} · {d.phone}</option>)}</optgroup>
          </SearchSelect>
        </label>
        <label className="ds-field"><span>GSTIN</span><input className="ds-input" maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} /><small>{gstin && !gstinProblem(normalizeGstin(gstin)) ? gstStateLabel(stateOfGstin(normalizeGstin(gstin)) ?? "") : "Empty = not registered."}</small></label>
        <label className="ds-field"><span>State, if not registered</span><SearchSelect className="ds-select" disabled={!!gstin} value={gstin ? "" : state} onChange={(e) => setState(e.target.value)}><option value="">Read from their address</option><GstStateOptions /></SearchSelect></label>
      </div>
      <div className="gst-actions"><Button onClick={saveDetails} disabled={!partner}>Save partner details</Button></div>
    </fieldset>
  </section>;
}
