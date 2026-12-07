import { useEffect, useRef, useState, type FormEvent } from "react";
import { BellPlus, BellRing, CalendarClock, LoaderCircle } from "lucide-react";
import DeskDialog from "./DeskDialog";
import {
  REMINDER_CHIPS,
  TOMORROW_PRESETS,
  istDateOf,
  istMs,
  istTimeOf,
  joinClock12,
  mobileInputValue,
  normalizeIndianMobile,
  reminderPresetAt,
  splitClock12,
  type ReminderPreset,
} from "../../domain/quickFareDesk";
import { callerBadgeText, useCallerLookup } from "../../hooks/useCallerLookup";
import type { Customer } from "../../types";
import CustomerSuggestions from "../booking/CustomerSuggestions";
import { useRankedCustomers } from "../../hooks/useRankedCustomers";
import type { CustomerSuggestion } from "../../domain/customerSuggestions";
import { DateField, TimeField } from "../DateTimePicker";

export interface FollowUpSubmit {
  customerId: string | null;
  mobile: string;
  digits: string;
  name: string;
  followUpAtMs: number;
  note: string;
}

const LABEL = "block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1";

export default function FollowUpDialog({ summary, customers, initialMobile = "", onSave, onClose }: {
  /** "Theni → Madurai • SUV (Diesel • Pet Friendly) • ₹4,365". */
  summary: string;
  customers: Customer[];
  /** The number already typed on the calculator, so it is not typed twice. */
  initialMobile?: string;
  onSave: (v: FollowUpSubmit) => Promise<void>;
  onClose: () => void;
}) {
  const [mobile, setMobile] = useState(initialMobile);
  const [name, setName] = useState("");
  const nameAuto = useRef(false);
  // The schedule fields show the chosen reminder; a preset keeps its exact instant until a field is changed by hand.
  const [preset, setPreset] = useState<{ id: ReminderPreset; atMs: number } | null>(() => ({ id: "15", atMs: reminderPresetAt("15", Date.now()) }));
  // The initialisers run on the first render only, while the "In 15 min" preset is set.
  const [date, setDate] = useState(() => istDateOf(preset!.atMs));
  const [clock, setClock] = useState(() => splitClock12(istTimeOf(preset!.atMs)));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lookup = useCallerLookup(mobile, customers);
  const [suggest, setSuggest] = useState<"" | "mobile" | "name">("");
  const ranked = useRankedCustomers(customers);
  const pick = ({ customer, digits }: CustomerSuggestion) => {
    setName(customer.name || "");
    nameAuto.current = true;
    setSuggest("");
    // A follow-up stores the number to call: a masked one has to be typed.
    setMobile(digits);
    if (!digits) nameAuto.current = false;
    setError(digits ? null : `Type the full mobile number for ${customer.name || "this customer"} (${customer.phoneMasked ?? "hidden"}).`);
  };
  const norm = normalizeIndianMobile(mobile);

  // A name filled from a customer record belongs to that number: another number clears it (or fills the new match).
  const foundId = lookup.state === "found" ? lookup.id : "";
  const foundName = lookup.state === "found" ? lookup.customer?.name ?? "" : "";
  useEffect(() => {
    if (foundName && (!name.trim() || nameAuto.current)) { setName(foundName); nameAuto.current = true; }
    else if (!foundId && nameAuto.current) { setName(""); nameAuto.current = false; }
  }, [foundId, foundName]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (id: ReminderPreset) => {
    const atMs = reminderPresetAt(id, Date.now());
    setPreset({ id, atMs });
    setDate(istDateOf(atMs));
    setClock(splitClock12(istTimeOf(atMs)));
    setError(null);
    const tomorrow = TOMORROW_PRESETS.find((t) => t.id === id);
    if (tomorrow && !note.trim()) setNote(tomorrow.note);
  };
  const edit = (patch: { date?: string; time?: string }) => {
    if (patch.date !== undefined) setDate(patch.date);
    if (patch.time !== undefined) setClock(splitClock12(patch.time));
    setPreset(null);
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!norm.ok) return setError(norm.reason);
    const atMs = preset ? preset.atMs : istMs(date, joinClock12(clock.hour, clock.minute, clock.mer));
    if (!Number.isFinite(atMs)) return setError("Choose the follow-up date and time.");
    if (atMs < Date.now() - 60000 && preset?.id !== "now") return setError("That follow-up time has passed. Choose a later time, or Alert Now.");
    setBusy(true);
    setError(null);
    try {
      await onSave({ customerId: foundId || null, mobile: norm.e164, digits: norm.digits, name: name.trim(), followUpAtMs: atMs, note: note.trim() });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "The follow-up was not saved. Try again.");
      setBusy(false);
    }
  };

  const badge = callerBadgeText(lookup);
  return (
    <DeskDialog title="Save follow-up & set alert" subtitle={summary} icon={<BellPlus className="w-4 h-4" />} tone="amber" size="md" busy={busy} onClose={onClose}>
      <form onSubmit={submit} className="p-5 space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="fuMobileInput" className={LABEL}>Caller mobile *</label>
            <div className="flex items-center h-10 bg-white border border-slate-200 rounded-xl overflow-hidden focus-within:border-[#d6162a]">
              <span className="px-2.5 text-xs font-semibold text-slate-500 bg-slate-50 h-full flex items-center border-r border-slate-200" aria-hidden="true">+91</span>
              <input id="fuMobileInput" data-autofocus type="tel" inputMode="tel" autoComplete="off" placeholder="10-digit mobile" value={mobile}
                onChange={(e) => { setMobile(mobileInputValue(e.target.value)); setSuggest("mobile"); setError(null); }}
                onFocus={() => setSuggest(lookup.state === "found" ? "" : "mobile")} onClick={() => setSuggest(lookup.state === "found" ? "" : "mobile")} onBlur={() => setSuggest("")}
                aria-invalid={!!error && !norm.ok} aria-describedby={error ? "fuError" : undefined}
                className="w-full h-full px-2.5 text-sm font-medium text-slate-800 !border-0 !outline-none !shadow-none" />
            </div>
          </div>
          <div>
            <label htmlFor="fuNameInput" className={LABEL}>Caller name</label>
            <input id="fuNameInput" placeholder="e.g., Ramesh" maxLength={80} autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); nameAuto.current = false; setSuggest(foundId ? "" : "name"); }} onBlur={() => setSuggest("")}
              className="w-full h-10 px-3 text-sm font-medium text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#d6162a]" />
          </div>
        </div>
        {suggest && <CustomerSuggestions ranked={ranked} query={suggest === "mobile" ? mobile : name} onPick={pick} />}
        {badge && <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-3 py-1.5 rounded-lg">{badge}</p>}
        {lookup.state === "error" && <p className="text-[11px] text-slate-400">Customer lookup is unavailable right now ({lookup.message}).</p>}

        <div className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <CalendarClock className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
              <span>Follow-up date &amp; time (12 hrs)</span>
            </span>
            <div className="flex items-center gap-1.5">
              {TOMORROW_PRESETS.map((t) => (
                <button key={t.id} type="button" aria-pressed={preset?.id === t.id} onClick={() => apply(t.id)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors ${preset?.id === t.id ? "bg-amber-50 text-amber-800 border-amber-400" : "bg-white text-slate-700 border-slate-200 hover:border-amber-400 hover:text-amber-800"}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5">
              <label htmlFor="fuScheduleDateInput" className="block text-[10px] font-medium text-slate-500 mb-1">Follow-up date</label>
              <DateField id="fuScheduleDateInput" label="Follow-up date" clearable={false} min={istDateOf(Date.now())} value={date} onChange={(v) => edit({ date: v })}
                className="w-full h-9 px-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#d6162a]" />
            </div>
            <div className="sm:col-span-7">
              <span className="block text-[10px] font-medium text-slate-500 mb-1">Follow-up time (12-hr AM/PM)</span>
              <TimeField label="Follow-up time" value={joinClock12(clock.hour, clock.minute, clock.mer)} onChange={(time) => edit({ time })}
                className="w-full h-9 px-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#d6162a]" />
            </div>
          </div>
        </div>

        <div>
          <span className={`${LABEL} mb-1.5`} id="fuChipsLabel">Follow-up alert time</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-labelledby="fuChipsLabel">
            {REMINDER_CHIPS.map((c) => {
              const on = preset?.id === c.id;
              return (
                <button key={c.id} type="button" aria-pressed={on} onClick={() => apply(c.id)}
                  className={`py-2 px-2 rounded-xl text-xs border ${on ? "font-semibold border-[#d6162a] bg-crimson-50 text-[#d6162a]" : "font-medium border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="fuNoteInput" className={LABEL}>Call note</label>
          <input id="fuNoteInput" maxLength={300} placeholder="e.g., Asking family, will confirm by evening" value={note} onChange={(e) => setNote(e.target.value)}
            className="w-full h-10 px-3 text-xs sm:text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#d6162a]" />
        </div>

        {error && <div id="fuError" role="alert" className="px-3 py-2 rounded-xl text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">{error}</div>}

        <button type="submit" disabled={busy} aria-busy={busy || undefined}
          className="w-full bg-amber-600 hover:bg-amber-700 text-white font-semibold text-sm py-3 rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-80 disabled:cursor-progress">
          {busy ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <BellRing className="w-4 h-4" aria-hidden="true" />}
          <span>{busy ? "Saving follow-up…" : "Save follow-up & activate alert"}</span>
        </button>
      </form>
    </DeskDialog>
  );
}
