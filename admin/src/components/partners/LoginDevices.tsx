import { useCallback, useEffect, useState } from "react";
import { ActionError, callFunction } from "../../services/callables";
import { refDateTime } from "../../domain/officeStage";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";

type Role = "driver" | "vendor";
interface Phone { id: string; name: string; platform: string; appVersion: string; firstAt: number; lastAt: number; otherIds: number }
interface Data {
  devices: Phone[];
  blocked: { id: string; name: string }[];
  history: { name: string; at: number; why: "new-login" | "office" | "vendor"; by: string }[];
  limit: number; ownLimit: number | null; off: boolean; rulesOn: boolean;
}

const WHY = { "new-login": "signed in on another phone", office: "logged out by office", vendor: "logged out by the Nesam Partner" } as const;
const message = (e: unknown) => (e instanceof ActionError ? e.message : "Not done. Check your connection and try again.");

/** Profile → Login devices: the phones an ID is signed in on, and the office's controls over them. */
export default function LoginDevices({ role, accountId, name, code }: { role: Role; accountId: string; name: string; code: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" icon="smartphone" onClick={() => setOpen(true)}>Login devices</Button>
      {open && <DevicesSheet role={role} accountId={accountId} name={name} code={code} onClose={() => setOpen(false)} />}
    </>
  );
}

function DevicesSheet({ role, accountId, name, code, onClose }: { role: Role; accountId: string; name: string; code: string; onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Logging out and blocking take a second tap.
  const [asking, setAsking] = useState("");

  const load = useCallback(
    () => callFunction<{ role: Role; accountId: string }, Data>("listDevices", { role, accountId }).then(setData).catch((e) => setError(message(e))),
    [role, accountId],
  );
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: string, extra: Record<string, unknown>) => {
    setBusy(true); setError(null); setAsking("");
    try { await callFunction(fn, { role, accountId, ...extra }); await load(); }
    catch (e) { setError(message(e)); }
    setBusy(false);
  };
  const act = (key: string, label: string, extra: Record<string, unknown>, variant: "secondary" | "danger" | "ghost" = "secondary") => (
    <Button size="sm" variant={asking === key ? "primary" : variant} disabled={busy} onClick={() => (asking === key ? void run("logoutDevices", extra) : setAsking(key))}>
      {asking === key ? `Confirm: ${label.toLowerCase()}` : label}
    </Button>
  );

  return (
    <Modal title="Login devices" subtitle={name} onClose={onClose} busy={busy} footNote={code}
      footer={data && data.devices.length ? act("all", "Log out all", { all: true }, "danger") : undefined}>
      <div className="grid gap-4">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {!data && !error && <div className="ds-note">Loading…</div>}
        {data && (
          <>
            {data.devices.length === 0 && <div className="ds-note">No phone has reported yet. Phones appear here from the new app build.</div>}
            {data.devices.map((d) => (
              <div key={d.id} className="rounded-lg border border-line p-3">
                <div className="flex items-center gap-2"><Icon name="smartphone" size={16} /><strong className="text-[13px]">{d.name}</strong><span className="text-[11px] text-muted">{[d.platform, d.appVersion && `app ${d.appVersion}`].filter(Boolean).join(" · ")}</span></div>
                <p className="text-[11.5px] text-muted mt-1">First seen {refDateTime(new Date(d.firstAt))} · Last used {refDateTime(new Date(d.lastAt))}</p>
                {d.otherIds > 0 && <p className="text-[11.5px] text-brand font-semibold mt-1">This phone is also signed in on {d.otherIds} other ID{d.otherIds > 1 ? "s" : ""}.</p>}
                <div className="flex flex-wrap gap-2 mt-2">
                  {act(`out-${d.id}`, "Log out", { deviceId: d.id })}
                  {act(`block-${d.id}`, "Block phone", { deviceId: d.id, block: true }, "ghost")}
                </div>
              </div>
            ))}
            {data.blocked.map((b) => (
              <div key={b.id} className="flex items-center gap-2 rounded-lg border border-line p-3">
                <Icon name="ban" size={16} /><span className="flex-1 text-[12.5px]">{b.name} · blocked</span>
                <Button size="sm" disabled={busy} onClick={() => void run("logoutDevices", { deviceId: b.id, unblock: true })}>Unblock</Button>
              </div>
            ))}
            <label className="ds-field"><span>Phones allowed for this ID</span>
              <select className="ds-select" disabled={busy} value={data.off ? "off" : data.ownLimit ?? ""}
                onChange={(e) => void run("setAccountDeviceRule", { off: e.target.value === "off", limit: e.target.value === "off" || !e.target.value ? null : Number(e.target.value) })}>
                <option value="">Office rule{data.ownLimit === null && !data.off ? ` (${data.limit})` : ""}</option>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                <option value="off">No limit</option>
              </select>
            </label>
            {!data.rulesOn && <p className="text-[11.5px] text-muted">The phone limit is switched off in Master Settings → Verification, so no phone is logged out automatically.</p>}
            {data.history.length > 0 && (
              <div>
                <p className="text-[12px] font-bold mb-1">Recent log outs</p>
                {data.history.map((h, i) => <p key={i} className="text-[11.5px] text-muted">{refDateTime(new Date(h.at))} · {h.name} · {WHY[h.why]}{h.why === "office" && h.by ? ` (${h.by})` : ""}</p>)}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
