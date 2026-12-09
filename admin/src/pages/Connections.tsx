import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { arrayRemove, arrayUnion, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import InfoTip from "../components/ui/InfoTip";
import { CUSTOM_LIMITS, EXTRA_PLATFORMS, PLATFORMS, cleanUrl, connectionsOf, type CustomLink } from "../domain/connections";
import "../styles/connections.css";

const CUSTOM_PREFIX = "custom:";

export default function Connections() {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const [saved, setSaved] = useState<Record<string, unknown> | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string>("facebook");
  const [guide, setGuide] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [formError, setFormError] = useState("");

  useEffect(() => subscribeToDocument<Record<string, unknown>>("settings/updates", setSaved, setError), []);

  const { state, added, custom } = connectionsOf(saved);
  const shown = [...PLATFORMS, ...EXTRA_PLATFORMS.filter((p) => added.includes(p.key))];
  const customActive = custom.find((c) => CUSTOM_PREFIX + c.id === active) ?? null;
  const platform = customActive ? null : (shown.find((p) => p.key === active) ?? PLATFORMS[0]);
  const cur = platform ? state[platform.key] : null;
  const available = EXTRA_PLATFORMS.filter((p) => !added.includes(p.key));

  const write = async (part: Record<string, unknown>, tag: string, then?: () => void) => {
    if (!canEdit || busy) return;
    setBusy(tag); setError(null);
    try {
      await setDoc(doc(db, "settings", "updates"), { connections: part, updatedAt: serverTimestamp() }, { merge: true });
      then?.();
    } catch (e) {
      setError(describeDataError(e));
    } finally {
      setBusy(null);
    }
  };

  /** Facebook and Instagram sign in through Meta (one sign-in connects both); the browser comes back to this page. */
  const viaMeta = platform?.key === "facebook" || platform?.key === "instagram";
  const connect = async () => {
    if (!canEdit || busy) return;
    setBusy("connect"); setError(null);
    try {
      const back = `${window.location.origin}${window.location.pathname}#/hub-nesam-cabs?tab=connections`;
      const r = await callFunction<{ returnTo: string }, { url: string }>("startMetaConnect", { returnTo: back });
      window.location.assign(r.url);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : describeDataError(e));
      setBusy(null);
    }
  };
  const disconnect = async () => {
    if (!canEdit || busy || !window.confirm("Disconnect Facebook and Instagram? Posting and messages stop until you connect again.")) return;
    setBusy("disconnect"); setError(null);
    try { await callFunction("disconnectMeta", {}); } catch (e) { setError(e instanceof ActionError ? e.message : describeDataError(e)); } finally { setBusy(null); }
  };
  const toggle = (key: string, on: boolean) => platform && write({ [platform.key]: { features: { [key]: on } } }, key);
  const addPlatform = (key: string) => write({ added: arrayUnion(key) }, "add", () => { setActive(key); setGuide(false); setAdding(false); });
  const removePlatform = (key: string) => write({ added: arrayRemove(key) }, "remove", () => setActive("facebook"));
  const addCustom = () => {
    const name = customName.trim().slice(0, CUSTOM_LIMITS.name);
    const url = cleanUrl(customUrl);
    if (!name) { setFormError("Enter a name."); return; }
    if (!url || url.length > CUSTOM_LIMITS.url) { setFormError("Enter a full link that starts with https://"); return; }
    if (custom.length >= CUSTOM_LIMITS.count) { setFormError(`Up to ${CUSTOM_LIMITS.count} links.`); return; }
    const link: CustomLink = { id: Math.random().toString(36).slice(2, 10), name, url };
    write({ custom: arrayUnion(link) }, "add", () => {
      setActive(CUSTOM_PREFIX + link.id); setAdding(false); setCustomName(""); setCustomUrl(""); setFormError("");
    });
  };
  const removeCustom = (c: CustomLink) => write({ custom: arrayRemove(c) }, "remove", () => setActive("facebook"));

  return (
    <div className="cn-page">
      <div className="cn-sheet">
        <div className="cn-head">
          <h3>Connections</h3>
          <InfoTip
            title="Connections"
            what="Links the brand's Facebook, Instagram and Google accounts and lets you switch on what each one does. You can add more platforms or a plain link."
            caution="A platform shows Connected only after its sign-in has been completed on the server. Switches saved before that start working once it is connected."
          />
        </div>
        {error ? <div className="cn-note"><Notice tone="error">{error}</Notice></div> : null}
        {saved === undefined && !error ? <div className="cn-load">Loading…</div> : (
          <div className="cn-body">
            <div className="cn-list" role="tablist" aria-label="Platforms">
              {shown.map((p) => (
                <button key={p.key} role="tab" aria-selected={active === p.key} className={`cn-item${active === p.key ? " is-on" : ""}`}
                  onClick={() => { setActive(p.key); setGuide(false); }}>
                  <span className={`cn-ic cn-${p.key}`}>{p.short}</span>
                  <span className="cn-it"><b>{p.name}</b><small>{state[p.key].connected ? "Connected" : "Not connected"}</small></span>
                </button>
              ))}
              {custom.map((c) => (
                <button key={c.id} role="tab" aria-selected={active === CUSTOM_PREFIX + c.id} className={`cn-item${active === CUSTOM_PREFIX + c.id ? " is-on" : ""}`}
                  onClick={() => { setActive(CUSTOM_PREFIX + c.id); setGuide(false); }}>
                  <span className="cn-ic cn-link">↗</span>
                  <span className="cn-it"><b>{c.name}</b><small>Link</small></span>
                </button>
              ))}
              <button className="cn-add" disabled={!canEdit} onClick={() => { setAdding(true); setFormError(""); }}>
                <span>+</span> Add connection
              </button>
            </div>

            <div className="cn-detail">
              {customActive ? (
                <>
                  <div className="cn-dh">
                    <div><b>{customActive.name}</b><span className="cn-pill off">Link only</span></div>
                    <a className="cn-btn o" href={customActive.url} target="_blank" rel="noopener noreferrer">Open</a>
                  </div>
                  <p className="cn-hint">{customActive.url}</p>
                  <p className="cn-hint">A saved link for the office. It does not read or post anything.</p>
                  {canEdit ? <button className="cn-btn o cn-rm" disabled={busy !== null} onClick={() => removeCustom(customActive)}>Remove this link</button> : null}
                </>
              ) : platform && cur ? (
                <>
                  <div className="cn-dh">
                    <div>
                      <b>{platform.name}{cur.connected && cur.account ? ` · ${cur.account}` : ""}</b>
                      <span className={`cn-pill ${cur.connected ? "ok" : "off"}`}>{cur.connected ? "Connected" : "Not connected"}</span>
                      {cur.connected && cur.lastSync ? <small className="cn-sync">Last sync {cur.lastSync.toLocaleString()}</small> : null}
                    </div>
                    {cur.connected ? (
                      viaMeta
                        ? <button className="cn-btn o" disabled={!canEdit || busy !== null} onClick={() => void disconnect()}>Disconnect</button>
                        : <button className="cn-btn o" disabled title="Disconnect works once the sign-in is built on the server">Disconnect</button>
                    ) : viaMeta ? (
                      <div className="cn-acts">
                        <button className="cn-btn o" onClick={() => setGuide((g) => !g)}>{guide ? "Hide steps" : "What is needed"}</button>
                        <button className="cn-btn" disabled={!canEdit || busy !== null} onClick={() => void connect()}>{busy === "connect" ? "Opening Meta…" : "Connect with Meta"}</button>
                      </div>
                    ) : (
                      <button className="cn-btn" onClick={() => setGuide((g) => !g)}>{guide ? "Hide steps" : "Connect"}</button>
                    )}
                  </div>

                  {cur.error && !cur.connected ? <div className="cn-note"><Notice tone="error">{cur.error}</Notice></div> : null}

                  {guide && !cur.connected ? (
                    <div className="cn-guide">
                      <b>Before {platform.name} can be connected</b>
                      <ol>{platform.needs.map((n) => <li key={n}>{n}</li>)}</ol>
                      <p>{viaMeta ? "Press Connect with Meta and sign in with the Facebook account that manages the Page. One sign-in connects the Page and its Instagram account. Never share passwords; the keys are kept on the server." : "The sign-in button is not switched on yet. When these are ready, tell us and we will finish the connection. Never share passwords; keys are kept on the server."}</p>
                    </div>
                  ) : null}

                  <div className={`cn-feats${cur.connected ? "" : " is-off"}`}>
                    {platform.features.map((f) => {
                      const on = cur.features[f.key] === true;
                      return (
                        <div className="cn-sw" key={f.key}>
                          <div><b>{f.label}</b><small>{f.help}</small></div>
                          <button role="switch" aria-checked={on} aria-label={f.label} className={`cn-tg${on ? " on" : ""}`}
                            disabled={!canEdit || busy !== null} onClick={() => toggle(f.key, !on)} />
                        </div>
                      );
                    })}
                  </div>
                  {!cur.connected ? <p className="cn-hint">These switches are saved now and start working once {platform.name} is connected.</p> : null}
                  {!canEdit ? <p className="cn-hint">You can view this page; changing it needs System access.</p> : null}
                  {canEdit && EXTRA_PLATFORMS.some((p) => p.key === platform.key) ? (
                    <button className="cn-btn o cn-rm" disabled={busy !== null} onClick={() => removePlatform(platform.key)}>Remove from list</button>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {adding ? createPortal(
        <div className="cn-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) setAdding(false); }}>
          <div className="cn-dialog" role="dialog" aria-modal="true" aria-label="Add connection">
            <div className="cn-dlg-h"><b>Add connection</b><button className="cn-close" aria-label="Close" onClick={() => setAdding(false)}>×</button></div>
            <div className="cn-dlg-b">
              {available.length ? (
                <>
                  <div className="cn-sub">Platforms</div>
                  <div className="cn-opts">
                    {available.map((p) => (
                      <button key={p.key} className="cn-opt" disabled={busy !== null} onClick={() => addPlatform(p.key)}>
                        <span className={`cn-ic cn-${p.key}`}>{p.short}</span>
                        <span className="cn-it"><b>{p.name}</b><small>{p.about}</small></span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              <div className="cn-sub">Any other website or page (link only)</div>
              <label className="cn-fld">Name<input value={customName} maxLength={CUSTOM_LIMITS.name} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Justdial listing" /></label>
              <label className="cn-fld">Link<input value={customUrl} maxLength={CUSTOM_LIMITS.url} onChange={(e) => setCustomUrl(e.target.value)} placeholder="https://" /></label>
              {formError ? <p className="cn-err" role="alert">{formError}</p> : null}
              <div className="cn-dlg-f"><button className="cn-btn o" onClick={() => setAdding(false)}>Cancel</button><button className="cn-btn" disabled={busy !== null} onClick={addCustom}>Add link</button></div>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
