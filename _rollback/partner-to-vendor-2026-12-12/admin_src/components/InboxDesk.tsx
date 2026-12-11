import type { ReactNode } from "react";
import Icon, { type IconName } from "./ui/Icon";
import { fillTemplate, TEMPLATE_LIMITS, TEMPLATE_WORDS, type InboxSettings, type InboxTemplate } from "../domain/inboxSettings";
import "../styles/inboxSettings.css";

const VIEW_NAMES = [["chat", "Chat"], ["board", "Board"], ["focus", "Focus"]] as const;
const BUTTONS = [["email", "Email", "mail"], ["whatsapp", "WhatsApp", "message-square"], ["call", "Call", "phone"], ["note", "Internal note", "file-text"]] as const;

function Group({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <section className="ibs-group" aria-label={title}>
      <h4><Icon name={icon} size={15} />{title}</h4>
      {children}
    </section>
  );
}

function Row({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="ibs-row">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function NumberRow({ label, unit, value, disabled, onChange }: { label: string; unit: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  return (
    <label className="ibs-row">
      <span>{label}</span>
      <span className="ibs-num">
        <input inputMode="numeric" value={value ? String(value) : ""} disabled={disabled} onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "")) || 0)} />
        {unit}
      </span>
    </label>
  );
}

/** A small copy of the Inbox that follows the switches as they are changed. Sample message only. */
function Preview({ v }: { v: InboxSettings }) {
  const first = v.templates.find((t) => t.on);
  const suggestion = v.views.focus && v.focus.suggest && first ? fillTemplate(first.text, { name: "Kumar", booking: "AB12CD", brand: "NESAM Cabs" }) : "";
  const buttons = BUTTONS.filter(([key]) => v.buttons[key]);
  const alerts = [["Chime", v.alert.sound], ["Pop-up", v.alert.popup], ["Tab count", v.alert.tabCount]] as const;
  return (
    <aside className="ibs-preview" aria-label="Preview of the Inbox">
      <h4><Icon name="eye" size={15} />Live preview</h4>
      <div className="ibs-screen">
        <div className="ibs-tabs">
          {VIEW_NAMES.filter(([key]) => key === "chat" || v.views[key]).map(([key, name]) => <span key={key} className={v.views.start === key ? "is-open" : ""}>{name}</span>)}
        </div>
        <div className="ibs-who">
          <i>K</i>
          <b>Kumar<small>Sample message</small></b>
          {v.sla.on ? <em><Icon name="clock" size={12} />{v.sla.minutes || 0} min</em> : null}
        </div>
        <p className="ibs-bubble">Where is my driver?</p>
        {v.assign.allow || v.assign.autoSelf ? (
          <div className="ibs-chips">
            {v.assign.autoSelf ? <span>Goes to whoever starts</span> : null}
            {v.assign.allow ? <span>Give to colleague</span> : null}
            {v.assign.allow && v.assign.takeOver ? <span>Take over</span> : null}
          </div>
        ) : null}
        {suggestion ? <p className="ibs-suggest"><b>Suggested in Focus</b>{suggestion}</p> : null}
        <div className="ibs-send">
          {buttons.length ? buttons.map(([key, name, icon]) => <span key={key}><Icon name={icon} size={12} />{name}</span>) : <small>No reply buttons</small>}
        </div>
        <div className="ibs-alerts">
          {alerts.map(([name, on]) =><span key={name} className={on ? "is-on" : ""}>{name}</span>)}
        </div>
        {v.views.board ? <p className="ibs-keep">Finished messages stay on Board for {v.focus.doneDays || 0} days</p> : null}
      </div>
    </aside>
  );
}

/** Every control of Operations → Inbox on one desk: the controls at the left, what they do at the right. */
export default function InboxDesk({ value: v, disabled, onChange }: { value: InboxSettings; disabled: boolean; onChange: (value: InboxSettings) => void }) {
  const set = (next: Partial<InboxSettings>) => onChange({ ...v, ...next });
  const setTemplate = (id: string, patch: Partial<InboxTemplate>) => set({ templates: v.templates.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const addTemplate = () => v.templates.length < TEMPLATE_LIMITS.count && set({ templates: [...v.templates, { id: `t${Date.now().toString(36)}`, label: "", text: "", on: true }] });
  const move = (i: number, d: -1 | 1) => {
    const to = i + d;
    if (to < 0 || to >= v.templates.length) return;
    const next = [...v.templates];
    [next[i], next[to]] = [next[to]!, next[i]!];
    set({ templates: next });
  };
  const suggestedId = v.views.focus && v.focus.suggest ? v.templates.find((t) => t.on)?.id : undefined;
  return (
    <div className="ibs">
      <div className="ibs-top">
        <div className="ibs-controls">
          <div className="ibs-col">
            <Group icon="clock" title="Reply time">
              <Row label="Reply timer on new messages" checked={v.sla.on} disabled={disabled} onChange={(on) => set({ sla: { ...v.sla, on } })} />
              <NumberRow label="First reply within" unit="min" value={v.sla.minutes} disabled={disabled || !v.sla.on} onChange={(minutes) => set({ sla: { ...v.sla, minutes } })} />
            </Group>
            <Group icon="bell-ring" title="New message alerts">
              <Row label="Chime sound" checked={v.alert.sound} disabled={disabled} onChange={(sound) => set({ alert: { ...v.alert, sound } })} />
              <Row label="Pop-up message" checked={v.alert.popup} disabled={disabled} onChange={(popup) => set({ alert: { ...v.alert, popup } })} />
              <Row label="Count in the browser tab" checked={v.alert.tabCount} disabled={disabled} onChange={(tabCount) => set({ alert: { ...v.alert, tabCount } })} />
            </Group>
          </div>
          <div className="ibs-col">
            <Group icon="layout-grid" title="Views">
              <Row label="Board view" checked={v.views.board} disabled={disabled} onChange={(board) => set({ views: { ...v.views, board } })} />
              <Row label="Focus view" checked={v.views.focus} disabled={disabled} onChange={(focus) => set({ views: { ...v.views, focus } })} />
              <div className="ibs-row">
                <span>Opens with</span>
                <span className="ibs-seg" role="radiogroup" aria-label="Opens with">
                  {VIEW_NAMES.map(([key, name]) => (
                    <button key={key} type="button" role="radio" aria-checked={v.views.start === key} disabled={disabled || (key !== "chat" && !v.views[key])} onClick={() => set({ views: { ...v.views, start: key } })}>{name}</button>
                  ))}
                </span>
              </div>
              <Row label="Suggested reply in Focus" checked={v.focus.suggest} disabled={disabled} onChange={(suggest) => set({ focus: { ...v.focus, suggest } })} />
              <NumberRow label="Board keeps finished for" unit="days" value={v.focus.doneDays} disabled={disabled} onChange={(doneDays) => set({ focus: { ...v.focus, doneDays } })} />
            </Group>
          </div>
          <div className="ibs-col">
            <Group icon="user-round-check" title="Giving a message to staff">
              <Row label="Give to a colleague" checked={v.assign.allow} disabled={disabled} onChange={(allow) => set({ assign: { ...v.assign, allow } })} />
              <Row label="Whoever starts work gets it" checked={v.assign.autoSelf} disabled={disabled} onChange={(autoSelf) => set({ assign: { ...v.assign, autoSelf } })} />
              <Row label="Take over a colleague's message" checked={v.assign.takeOver} disabled={disabled} onChange={(takeOver) => set({ assign: { ...v.assign, takeOver } })} />
            </Group>
          </div>
          <div className="ibs-col">
            <Group icon="send" title="Reply buttons">
              <div className="ibs-keys">
                {BUTTONS.map(([key, name, icon]) => (
                  <button key={key} type="button" aria-pressed={v.buttons[key]} disabled={disabled} onClick={() => set({ buttons: { ...v.buttons, [key]: !v.buttons[key] } })}>
                    <Icon name={icon} size={16} />
                    <span>{name}</span>
                    <small>{v.buttons[key] ? "On" : "Off"}</small>
                  </button>
                ))}
              </div>
            </Group>
          </div>
        </div>
        <Preview v={v} />
      </div>

      <section className="ibs-replies" aria-label="Quick-reply templates">
        <header>
          <h4><Icon name="message-square" size={15} />Quick replies <small>{v.templates.length}/{TEMPLATE_LIMITS.count}</small></h4>
          <p>{TEMPLATE_WORDS.map(([word, what]) => <code key={word} title={what}>{word}</code>)}</p>
          <button type="button" className="ibs-add" disabled={disabled || v.templates.length >= TEMPLATE_LIMITS.count} onClick={addTemplate}><Icon name="plus" size={14} />Add reply</button>
        </header>
        <div className="ibs-cards">
          {v.templates.map((t, i) => (
            <article key={t.id} className={`${t.on ? "" : "is-off"} ${t.id === suggestedId ? "is-suggested" : ""}`}>
              {t.id === suggestedId ? <em>Focus suggestion</em> : null}
              <div className="ibs-card-head">
                <b>{i + 1}</b>
                <input className="ibs-name" aria-label="Template name" placeholder="Name" maxLength={TEMPLATE_LIMITS.label} value={t.label} disabled={disabled} onChange={(e) => setTemplate(t.id, { label: e.target.value })} />
                <input type="checkbox" role="switch" aria-label={`Use ${t.label || "this reply"}`} checked={t.on} disabled={disabled} onChange={(e) => setTemplate(t.id, { on: e.target.checked })} />
              </div>
              <textarea aria-label="Template message" placeholder="Message" rows={4} maxLength={TEMPLATE_LIMITS.text} value={t.text} disabled={disabled} onChange={(e) => setTemplate(t.id, { text: e.target.value })} />
              <div className="ibs-card-foot">
                <button type="button" aria-label="Move earlier" disabled={disabled || i === 0} onClick={() => move(i, -1)}>←</button>
                <button type="button" aria-label="Move later" disabled={disabled || i === v.templates.length - 1} onClick={() => move(i, 1)}>→</button>
                <button type="button" aria-label="Remove template" className="ibs-del" disabled={disabled} onClick={() => set({ templates: v.templates.filter((x) => x.id !== t.id) })}><Icon name="trash-2" size={14} /></button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="ibs-links" aria-label="Connections">
        <span className="is-on" title="Customer requests already reach the office">App · Website form · AI chat<small>Connected</small></span>
        <span title="Needs the Meta business account and an approved number">WhatsApp Business<small>Not connected</small></span>
        <span title="Needs the support mailbox. Replies by Email already go out from the server">Email inbox<small>Not connected</small></span>
      </div>
    </div>
  );
}
