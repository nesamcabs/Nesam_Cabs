import { BookingLink } from "../peek/BookingLink";
import DateTime12Input from "../DateTime12Input";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { collection, doc, increment, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "../../services/firebase";
import {
  EXTRA_CHANNELS, GROUPS, MESSAGE_TYPES, TEMPLATES, cancelCampaign, retryDeliveries, saveDraft, sendCampaign, subscribeCampaignReads,
  subscribeCampaigns, uploadGreeting, type Campaign, type Group, type MessageType, type Recipient, type Target,
} from "../../services/noticeService";
import { sendAdminNotification } from "../../services/adminNotificationService";
import { fetchDirectory } from "../../services/customerDirectoryService";
import { BRANDS, brandLabel } from "../../domain/customerDirectory";
import { ActionError } from "../../services/callables";
import { useCustomers, useDrivers, useVendors } from "../../hooks/useOfficeData";
import { accountOf, approvalOf, type Raw } from "../../domain/partners";
import { refDateTime } from "../../domain/officeStage";
import { customerCode } from "../../pages/Customers";
import { Modal, Toast, useToast } from "../Feedback";
import { Badge, Button, DataTable, EmptyState, Icon, PageHeader, toneForStatus } from "../ui";
import { Pager, usePaging } from "../ui/ListKit";
import { partnerLabel } from "../../domain/partnerLabels";
import { displayName } from "../../utils/displayFormat";
import InfoTip from "../ui/InfoTip";
import NoticeDesignPicker from "./NoticeDesignPicker";
import NoticeAnimationPicker, { AnimatedBanner } from "./NoticeAnimationPicker";
import NoticePopupPicker, { PopupPhone } from "./NoticePopupPicker";
import { POPUP_STYLES, popupStyleOf } from "./NoticePopupCard";
import { noticeAnimation } from "../../domain/noticeAnimations";
import { loadDesignFonts, noticeDesign, noticeDesignDataUrl, noticeDesignFile } from "../../domain/noticeDesigns";
import { shortRef, vendorRef } from "../../utils/recordCode";
import { maskMobile } from "../../utils/maskContact";
import "../../styles/dutyMail.css";
import "../../styles/deliveryLogSheet.css";

const STATUS_TABS = ["All", "Draft", "Scheduled", "Sent", "Cancelled"] as const;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const digits = (p: string) => p.replace(/\D/g, "").slice(-10);
const errText = (e: unknown, fallback: string) => (e instanceof ActionError || e instanceof Error ? e.message : fallback);
const oneBrand = (brand?: string) => (brand && brand !== "all" ? brandLabel(brand) : "");
const popupBrand = (brand?: string) => (oneBrand(brand) || "NESAM CABS").toUpperCase();
const SHORT_BRAND: Record<string, string> = { nesam: "Nesam", onewaycarrentals: "One Way", people_taxi: "People Taxi" };

/** Customer id → the brands they have booked on (worked out by the server). null while loading. */
function useCustomerBrands(wanted: boolean) {
  const [map, setMap] = useState<Map<string, string[]> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted || map) return;
    let live = true;
    setFailed(false);
    fetchDirectory().then(
      (r) => live && setMap(new Map(r.customers.map((c) => [c.id, c.brands ?? []]))),
      () => live && setFailed(true),
    );
    return () => { live = false; };
  }, [wanted, map]);
  return { map, failed };
}

/** Every person the office can message, with duplicate contacts merged into one recipient. */
function usePeople() {
  const customers = useCustomers();
  const drivers = useDrivers();
  const vendors = useVendors();
  return useMemo(() => {
    const rows: { group: Group; active: boolean; name: string; phone: string; email: string; code: string; account: Recipient["accounts"][number] }[] = [];
    for (const c of customers.rows ?? []) rows.push({ group: "Customers", active: !c.status || /^active$/i.test(c.status), name: c.name || "Customer", phone: c.phone || "", email: c.email || "", code: customerCode(c), account: { type: "customer", id: c.id } });
    for (const d of drivers.rows ?? []) {
      const raw = d as unknown as Raw;
      const kind = d.vendorId ? "vendor-driver" : "driver";
      rows.push({ group: d.vendorId ? "Vendor Drivers" : "Driver Partners", active: approvalOf(kind, raw) === "Approved" && accountOf(kind, raw) === "Active", name: d.name || "Driver", phone: d.phone || "", email: s(raw.email), code: d.licenseNumber || d.id.slice(0, 12), account: { type: "driver", id: d.id } });
    }
    for (const v of vendors.rows ?? []) {
      const raw = v as unknown as Raw;
      rows.push({ group: "Vendors", active: approvalOf("vendor", raw) === "Approved" && accountOf("vendor", raw) === "Active", name: v.companyName || v.name || "Nesam Partner", phone: v.phone || "", email: v.email || "", code: s(raw.vendorCode) || `NSM-VN-${v.id.slice(0, 6).toUpperCase()}`, account: { type: "vendor", id: v.id } });
    }
    return rows;
  }, [customers.rows, drivers.rows, vendors.rows]);
}
type Person = ReturnType<typeof usePeople>[number];
const ROLE: Record<Group, string> = { Customers: "Customer", "Driver Partners": "Nesam Driver", Vendors: "Nesam Partner", "Vendor Drivers": "Fleet Driver" };

/** Merges people who share a mobile number (or email) into one recipient with every linked account. */
function mergeRecipients(people: Person[]): Recipient[] {
  const out = new Map<string, Recipient>();
  for (const p of people) {
    const key = digits(p.phone) || p.email.toLowerCase() || `${p.account.type}:${p.account.id}`;
    const r = out.get(key);
    if (r) {
      if (!r.roles.includes(ROLE[p.group])) r.roles.push(ROLE[p.group]);
      r.ids.push(p.code);
      if (!r.accounts.some((a) => a.type === p.account.type && a.id === p.account.id)) r.accounts.push(p.account);
      r.email ||= p.email;
    } else out.set(key, { key, name: p.name, phone: p.phone, email: p.email, roles: [ROLE[p.group]], ids: [p.code], accounts: [p.account] });
  }
  return [...out.values()];
}

export default function MessagesPanel({ canSend }: { canSend: boolean }) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>("All");
  const [sheet, setSheet] = useState<{ kind: "new" } | { kind: "edit" | "open"; id: string } | { kind: "duty" | "deliveries" } | null>(null);
  const { toast, show } = useToast(6000);
  useEffect(() => subscribeCampaigns(setCampaigns), []);
  const list = campaigns.filter((m) => tab === "All" || m.status === tab || (tab === "Sent" && m.status === "Sending"));
  const opened = sheet && "id" in sheet ? campaigns.find((c) => c.id === sheet.id) : undefined;

  return (
    <>
      <Toast toast={toast} />
      <PageHeader title="Communication" />

      {/* One white sheet: the actions, the notifications by status, then the account notices. */}
      <div className="com-sheet">
        <header className="com-head">
          <h2>Send a notification<InfoTip title="Send a notification" how={<>Choose Customers, Nesam Drivers, Nesam Partners and Fleet Drivers independently. Personal warnings go to one profile.</>} /></h2>
          <div className="com-head__acts">
            <Button size="sm" icon="mail" onClick={() => setSheet({ kind: "duty" })}>Duty email history</Button>
            <Button size="sm" icon="list-checks" onClick={() => setSheet({ kind: "deliveries" })}>Open delivery log</Button>
            {canSend && <Button size="sm" variant="primary" icon="plus" onClick={() => setSheet({ kind: "new" })}>Create notification</Button>}
          </div>
        </header>

        <div className="com-status" role="group" aria-label="Notification status">
          {STATUS_TABS.map((t) => (
            <button key={t} type="button" className={`com-status__pill com-status__pill--${t.toLowerCase()}`} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t}<em>{campaigns.filter((m) => t === "All" || m.status === t || (t === "Sent" && m.status === "Sending")).length}</em>
            </button>
          ))}
        </div>
        {list.length ? (
          <div>
            {list.map((m) => (
              <article key={m.id} className="com-message">
                <div className="com-message__text">
                  <h3>{m.title}</h3>
                  <p>{m.body}</p>
                  <small>{m.code} · {m.target === "Groups" ? m.groups.map(partnerLabel).join(", ") : m.target}{oneBrand(m.brand) ? ` · ${oneBrand(m.brand)} customers` : ""} · {m.recipients.length} unique recipients{m.sendAt && m.status === "Scheduled" ? ` · ${refDateTime(m.sendAt)}` : ""}</small>
                </div>
                <Badge tone={m.status === "Sent" ? "green" : m.status === "Cancelled" ? "red" : "blue"}>{m.status}</Badge>
                <Button size="sm" icon="arrow-up-right" onClick={() => setSheet({ kind: "open", id: m.id })}>Open</Button>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title={campaigns.length ? "No matching records" : "No notifications created yet"} hint={campaigns.length ? undefined : "Send festival wishes to everyone or choose the exact audience."} />
        )}

        <AccountNotices onDone={show} />
      </div>

      {sheet?.kind === "new" && <CreateSheet onClose={() => setSheet(null)} onSaved={(id) => setSheet({ kind: "open", id })} />}
      {sheet?.kind === "edit" && opened && <CreateSheet editing={opened} onClose={() => setSheet(null)} onSaved={(id) => setSheet({ kind: "open", id })} />}
      {sheet?.kind === "open" && opened && <CampaignSheet m={opened} canSend={canSend} onEdit={() => setSheet({ kind: "edit", id: opened.id })} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
      {sheet?.kind === "duty" && <DutyMailSheet onClose={() => setSheet(null)} onDone={show} />}
      {sheet?.kind === "deliveries" && <DeliveryLogSheet onClose={() => setSheet(null)} onDone={show} />}
    </>
  );
}

// ── Create notification ─────────────────────────────────────────────────────

function CreateSheet({ editing, onClose, onSaved }: { editing?: Campaign; onClose: () => void; onSaved: (id: string) => void }) {
  const people = usePeople();
  const [kind, setKind] = useState<MessageType>(editing?.kind ?? "Festival wishes");
  const [language, setLanguage] = useState<"Tamil" | "English">(editing?.language ?? "Tamil");
  const [template, setTemplate] = useState(editing?.template ?? "");
  const [target, setTarget] = useState<Target>(editing?.target ?? "Everyone");
  const [groups, setGroups] = useState<Group[]>(editing?.groups ?? [...GROUPS]);
  const [onlyActive, setOnlyActive] = useState(editing?.onlyActive ?? true);
  const [brand, setBrand] = useState(editing?.brand ?? "all");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [body, setBody] = useState(editing?.body ?? "");
  const [trip, setTrip] = useState(editing?.trip ?? "");
  const [requiresAck, setRequiresAck] = useState(editing?.requiresAck ?? false);
  const [image, setImage] = useState<Campaign["image"]>(editing?.image ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>(editing?.design ? "" : editing?.image?.url ?? "");
  // A chosen design wins over an uploaded picture; choosing one clears the other.
  const [design, setDesign] = useState(editing?.design ?? "");
  const [picking, setPicking] = useState(false);
  // 0 = still picture. An animation moves over the design, so it goes when the design goes.
  const [animation, setAnimation] = useState(editing?.animation ?? 0);
  const [animating, setAnimating] = useState(false);
  const motion = design ? noticeAnimation(animation) : undefined;
  const [screenPopup, setScreenPopup] = useState(editing?.screenPopup ?? false);
  const [popupStyle, setPopupStyle] = useState<string>(popupStyleOf(editing?.popupStyle));
  const [styling, setStyling] = useState(false);
  const popupName = POPUP_STYLES.find(([id]) => id === popupStyle)?.[1];
  const [designUrl, setDesignUrl] = useState("");
  useEffect(() => {
    const chosenDesign = noticeDesign(design);
    if (!chosenDesign) return setDesignUrl("");
    let live = true;
    void loadDesignFonts(title).then(() => live && setDesignUrl(noticeDesignDataUrl(chosenDesign, title, 720)));
    return () => { live = false; };
  }, [design, title]);
  const [push, setPush] = useState(editing?.push ?? true);
  const [channels, setChannels] = useState<string[]>(editing?.channels ?? []);
  const [picked, setPicked] = useState<Set<string>>(new Set(editing?.target === "Individuals" ? editing.recipients.flatMap((r) => r.accounts.map((a) => `${a.type}:${a.id}`)) : []));
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const personal = kind === "Personal warning";
  const effTarget: Target = personal ? "Individuals" : target;

  const customersIn = effTarget === "Everyone" || groups.includes("Customers");
  const effBrand = customersIn ? brand : "all";
  const brands = useCustomerBrands(effBrand !== "all");
  const brandPending = effBrand !== "all" && !brands.map;
  const pool = people.filter((p) => (!onlyActive || p.active) && (effTarget === "Everyone" || groups.includes(p.group))
    && (effBrand === "all" || p.group !== "Customers" || !!brands.map?.get(p.account.id)?.includes(effBrand)));
  const brandCustomers = pool.filter((p) => p.group === "Customers").length;
  const chosen = effTarget === "Individuals" ? pool.filter((p) => picked.has(`${p.account.type}:${p.account.id}`)) : pool;
  const recipients = useMemo(() => mergeRecipients(chosen), [chosen]);
  const term = search.trim().toLowerCase();
  const matches = effTarget === "Individuals" ? pool.filter((p) => !term || [p.name, p.phone, p.code, p.email].some((v) => v.toLowerCase().includes(term))).slice(0, 60) : [];

  const applyTemplate = (id: string) => {
    setTemplate(id);
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setKind(t.kind);
    setTitle(t.title);
    setBody(t.body);
    setLanguage(/[஀-௿]/.test(t.title) ? "Tamil" : "English");
  };
  const pickFile = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return setError("Upload a JPG, PNG or WebP image.");
    if (f.size > 2 * 1024 * 1024) return setError("The greeting image must be 2 MB or smaller.");
    setFile(f);
    setDesign("");
    setPreview(URL.createObjectURL(f));
  };
  const toggle = (key: string) => setPicked((prev) => {
    const next = new Set(personal ? [] : prev);
    if (prev.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) return setError("Enter the notification title.");
    if (body.trim().length < 3) return setError("Enter the message.");
    if (effTarget === "Groups" && !groups.length) return setError("Choose at least one group.");
    if (brandPending) return setError(brands.failed ? "Customer brands could not be loaded. Close this and try again." : "Customer brands are still loading. Try again in a moment.");
    if (!recipients.length) return setError("Choose at least one recipient.");
    if (personal && recipients.length !== 1) return setError("A personal warning goes to one profile. Choose one person.");
    if (recipients.length > 2000) return setError("Send to 2,000 recipients or fewer at a time. Choose groups separately.");
    setBusy(true);
    setError(null);
    try {
      // The design picture is drawn again only when the design or the title has changed.
      const sameDesign = design && editing?.design === design && editing.title === title.trim() && editing.image;
      const img = design
        ? sameDesign || (await uploadGreeting(await noticeDesignFile(design, title.trim())))
        : file ? await uploadGreeting(file) : image;
      const id = await saveDraft({
        kind, language, template, target: effTarget, groups: effTarget === "Everyone" ? [...GROUPS] : groups, onlyActive, brand: effBrand,
        title: title.trim(), body: body.trim(), trip: trip.trim(), requiresAck, image: img ?? null, design, animation: design ? animation : 0, screenPopup, popupStyle, channels, push, recipients,
      }, editing?.id);
      onSaved(id);
    } catch (err) {
      setError(errText(err, "The notification was not saved."));
      setBusy(false);
    }
  };

  return (
    <>
    <Modal title={editing ? "Edit notification" : "Create notification"} onClose={onClose} busy={busy} footer={<Button variant="primary" icon="eye" type="submit" form="notice-form" loading={busy}>Review recipients &amp; message</Button>}>
      <form id="notice-form" onSubmit={submit} className="cn-form grid gap-3" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}

        <section className="cn-step" aria-labelledby="cn-step-1">
          <h3 id="cn-step-1" className="cn-step__title"><b>1</b>Audience</h3>
          {/* Not a <label>: it holds buttons. */}
          <div className="cn-block">
            <span className="cn-label">Recipients</span>
            <div className="cn-segment" role="group" aria-label="Recipients">
              {([["Everyone", "globe"], ["Groups", "users-round"], ["Individuals", "user-round-check"]] as const).map(([value, icon]) => (
                <button key={value} type="button" aria-pressed={effTarget === value} disabled={personal} onClick={() => setTarget(value)}><Icon name={icon} size={14} />{value}</button>
              ))}
            </div>
          </div>
          {effTarget !== "Everyone" && (
            <div className="cn-chips">
              {GROUPS.map((g) => <label key={g} className="cn-chip"><input type="checkbox" checked={groups.includes(g)} onChange={(e) => setGroups(e.target.checked ? [...groups, g] : groups.filter((x) => x !== g))} /><span>{partnerLabel(g)}</span></label>)}
            </div>
          )}
          {customersIn && (
            <div className="cn-block">
              <span className="cn-label">Customer brand<InfoTip title="Customer brand" how={<>One brand sends only to customers who have booked on it, and shows the notice on that site only. A customer who has never booked is included only in All. Drivers and NESAM Partners have no brand: they still get it when their group is chosen.</>} /></span>
              <div className="cn-segment cn-segment--four" role="group" aria-label="Customer brand">
                {[{ id: "all", label: "All brands" }, ...BRANDS].map((b) => (
                  <button key={b.id} type="button" aria-pressed={brand === b.id} title={b.label} onClick={() => setBrand(b.id)}>{SHORT_BRAND[b.id] ?? "All"}</button>
                ))}
              </div>
              {effBrand !== "all" && <small className="cn-people__count" role="status">{brands.failed ? "Customer brands could not be loaded." : brandPending ? "Loading customers…" : `${brandCustomers} ${brandLabel(effBrand)} customers`}</small>}
            </div>
          )}
          <label className="cn-switch"><span>Active accounts only</span><input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} /></label>
          {effTarget === "Individuals" && (
            <div className="cn-people">
              <label className="ds-field"><span>{personal ? "Choose one profile" : "Choose people"}</span><input type="search" className="ds-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, mobile or ID" /></label>
              <div className="cn-people__list max-h-56 overflow-auto grid gap-1">
                {matches.map((p) => {
                  const key = `${p.account.type}:${p.account.id}`;
                  return <label key={key} className="cn-person"><input type={personal ? "radio" : "checkbox"} name="notice-person" checked={picked.has(key)} onChange={() => toggle(key)} /><span><strong>{displayName(p.name)}</strong><small>{ROLE[p.group]} · {p.code}{p.phone ? ` · ${p.account.type === "customer" ? maskMobile(p.phone) : p.phone}` : ""}</small></span></label>;
                })}
                {!matches.length && <small className="text-muted">No matching people.</small>}
              </div>
              <small className="cn-people__count">{chosen.length} selected</small>
            </div>
          )}
        </section>

        <section className="cn-step" aria-labelledby="cn-step-2">
          <h3 id="cn-step-2" className="cn-step__title"><b>2</b>Message</h3>
          <div className="cn-two">
            <label className="ds-field"><span>Message type</span><select className="ds-select" value={kind} onChange={(e) => setKind(e.target.value as MessageType)}>{MESSAGE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label className="ds-field"><span>Template</span><select className="ds-select" value={template} onChange={(e) => applyTemplate(e.target.value)}><option value="">Write a message</option>{TEMPLATES.map((t) => <option key={t.id} value={t.id}>{displayName(t.name)}</option>)}</select></label>
          </div>
          <div className="cn-block">
            <span className="cn-label">Language</span>
            <div className="cn-segment cn-segment--two" role="group" aria-label="Language">
              {(["Tamil", "English"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={language === value} onClick={() => setLanguage(value)}>{value}</button>
              ))}
            </div>
          </div>
          <label className="ds-field"><span>Notification title</span><input className="ds-input" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} /><small className="cn-count">{title.length} / 100</small></label>
          <label className="ds-field"><span>Message</span><textarea className="ds-input" rows={4} maxLength={1200} value={body} onChange={(e) => setBody(e.target.value)} /><small className="cn-count">{body.length} / 1200</small></label>
          <label className="ds-field"><span>Trip / duty reference · optional</span><input className="ds-input" value={trip} onChange={(e) => setTrip(e.target.value)} /></label>
          <div className="cn-block nd-chosen">
            <span className="cn-label">Design</span>
            {designUrl && (motion ? <AnimatedBanner src={designUrl} animation={motion.no} layout={noticeDesign(design)?.layout} /> : <img src={designUrl} alt={`Design: ${noticeDesign(design)?.name}`} />)}
            <div>
              <Button size="sm" icon="eye" onClick={() => setPicking(true)}>{design ? "Change design" : "Choose from 500 designs"}</Button>
              {design && <Button size="sm" variant="ghost" icon="x" onClick={() => { setDesign(""); setImage(null); }}>No design</Button>}
            </div>
            {design && (
              <div>
                <Button size="sm" icon="eye" onClick={() => setAnimating(true)}>{motion ? `Animation ${motion.no} · ${motion.name}` : "Choose from 200 animations"}</Button>
                {motion && <Button size="sm" variant="ghost" icon="x" onClick={() => setAnimation(0)}>No animation</Button>}
              </div>
            )}
            {motion && <small className="nd-still">Recipients get the still picture for now: the apps cannot play animations yet.</small>}
          </div>
          <div className="cn-upload">
            <label className="cn-upload__drop">
              <Icon name="image-up" size={18} />
              <span><strong>Or upload your own image</strong><small>{preview ? file?.name ?? image?.name : "Optional JPG / PNG / WebP · up to 2 MB"}</small></span>
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
            </label>
            {preview && <Button size="sm" variant="ghost" icon="x" onClick={() => { setFile(null); setImage(null); setPreview(""); }}>Remove image</Button>}
          </div>
          <label className="cn-switch"><span>Require பார்த்தேன் / acknowledge</span><input type="checkbox" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} /></label>
        </section>

        <section className="cn-step" aria-labelledby="cn-step-3">
          <h3 id="cn-step-3" className="cn-step__title"><b>3</b>Delivery</h3>
          <fieldset className="cn-block">
            <legend className="cn-label">Delivery · in-app notice always</legend>
            <div className="cn-chips">
              <label className="cn-chip"><input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} /><span><Icon name="bell" size={13} />Push</span></label>
              {EXTRA_CHANNELS.map(([k, l]) => <label key={k} className="cn-chip"><input type="checkbox" checked={channels.includes(k)} onChange={(e) => setChannels(e.target.checked ? [...channels, k] : channels.filter((x) => x !== k))} /><span><Icon name={k === "email" ? "mail" : k === "sms" ? "smartphone" : "message-square-text"} size={13} />{l}</span></label>)}
            </div>
          </fieldset>
          <label className="cn-switch"><span>Show as a popup on screen</span><input type="checkbox" checked={screenPopup} onChange={(e) => setScreenPopup(e.target.checked)} /></label>
          {screenPopup && (
            <div className="nd-chosen">
              <PopupPhone style={popupStyle} title={title} message={body} image={design ? designUrl : preview} brand={popupBrand(effBrand)} />
              <div><Button size="sm" icon="eye" onClick={() => setStyling(true)}>{popupName} · 10 styles</Button></div>
            </div>
          )}
          <span className="cn-label">Preview</span>
          <NoticePreview title={title} body={body} image={design ? designUrl : preview} label={popupBrand(effBrand)} footer={`${recipients.length} unique recipients · duplicate contacts removed`} />
        </section>
      </form>
    </Modal>
    {picking && (
      <NoticeDesignPicker
        title={title} selected={design} onClose={() => setPicking(false)}
        onPick={(id) => { setDesign(id); setFile(null); setImage(null); setPreview(""); setPicking(false); }}
      />
    )}
    {styling && (
      <NoticePopupPicker
        title={title} message={body} image={design ? designUrl : preview} selected={popupStyle} onClose={() => setStyling(false)}
        onPick={(id) => { setPopupStyle(id); setStyling(false); }}
      />
    )}
    {animating && designUrl && (
      <NoticeAnimationPicker
        src={designUrl} layout={noticeDesign(design)?.layout} selected={animation} onClose={() => setAnimating(false)}
        onPick={(no) => { setAnimation(no); setAnimating(false); }}
      />
    )}
    </>
  );
}

function NoticePreview({ title, body, image, footer, label = "NESAM CABS" }: { title: string; body: string; image?: string; footer?: string; label?: string }) {
  return (
    <div className="cn-preview ds-sheet-card" style={{ marginBottom: 0 }}>
      <span className="cn-preview__app flex items-center gap-1.5 text-[11px] font-bold text-brand-ink"><Icon name="bell" size={14} />{label}</span>
      {image && <img src={image} alt="Notification picture" className="mt-2 rounded-md max-h-48 object-cover w-full" />}
      <strong className="block mt-2 text-[14px] text-ink">{title || "Notification title"}</strong>
      <p className="text-[12px] text-body mt-1 whitespace-pre-line">{body || "Your message preview appears here."}</p>
      {footer && <small className="text-[11px] text-muted">{footer}</small>}
    </div>
  );
}

// ── Open notification: review, send, schedule, cancel ─────────────────────

function CampaignSheet({ m, canSend, onEdit, onClose, onDone }: { m: Campaign; canSend: boolean; onEdit: () => void; onClose: () => void; onDone: (t: string) => void }) {
  const [delivery, setDelivery] = useState<"Now" | "Schedule">("Now");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState<{ read: number; ack: number; byRecipient: Map<string, string> }>({ read: 0, ack: 0, byRecipient: new Map() });
  useEffect(() => (m.status === "Sent" || m.status === "Sending" ? subscribeCampaignReads(m.id, setReads) : undefined), [m.id, m.status]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try { await fn(); onDone(done); } catch (err) { setError(errText(err, "The action could not be completed.")); setBusy(false); }
  };
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (delivery === "Schedule") {
      if (!at) return setError("Choose the send date and time.");
      return run(() => sendCampaign(m.id, "schedule", new Date(Date.parse(`${at}:00+05:30`)).toISOString()), "Notification scheduled.");
    }
    return run(() => sendCampaign(m.id, "now"), `Notification sent to ${m.recipients.length} recipients.`);
  };
  const statusOf = (r: Recipient) => {
    if (m.status === "Draft" || m.status === "Scheduled") return "Ready";
    if (m.status === "Cancelled") return "Cancelled";
    return r.accounts.map((a) => reads.byRecipient.get(a.id)).find(Boolean) ?? (m.status === "Sending" ? "Sending" : "Delivered");
  };

  return (
    <Modal title="Notification" onClose={onClose} busy={busy} size="lg">
      <div className="grid gap-4">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <div className="ds-profile-head"><div><h3>{m.title}</h3><p>{m.code} · {m.kind}</p></div><Badge tone={m.status === "Sent" ? "green" : m.status === "Cancelled" ? "red" : "blue"}>{m.status}</Badge></div>
        {m.image && m.design && !!m.animation && (
          <div className="nd-chosen">
            <AnimatedBanner src={m.image.url} animation={m.animation} layout={noticeDesign(m.design)?.layout} />
            <small className="nd-still">Animation {m.animation} · recipients get the still picture for now.</small>
          </div>
        )}
        <NoticePreview title={m.title} body={m.body} image={m.image?.url} label={`${popupBrand(m.brand)} · ${m.language}`} footer={m.requiresAck ? "பார்த்தேன் · Acknowledge required" : undefined} />
        <p className="text-[13px] text-body"><b>{m.recipients.length}</b> unique recipients · {m.target === "Groups" ? m.groups.map(partnerLabel).join(", ") : m.target}{oneBrand(m.brand) ? ` · ${oneBrand(m.brand)} customers` : ""}{m.sendAt ?` · ${refDateTime(m.sendAt)}` : ""}{m.trip ? ` · ${m.trip}` : ""}</p>
        <p className="text-[11px] text-muted">In-app{m.push ? " · Push" : ""}{m.channels.map((c) => ` · ${EXTRA_CHANNELS.find(([k]) => k === c)?.[1] ?? c}`).join("")}{m.screenPopup ? ` · Screen popup (${POPUP_STYLES.find(([id]) => id === popupStyleOf(m.popupStyle))?.[1]})` : m.screenPopup === false ? " · No screen popup" : ""}</p>
        <details className="ds-disclosure" open>
          <summary>Chosen recipients</summary>
          <div className="grid gap-2 mt-2 max-h-72 overflow-auto">
            {m.recipients.map((r) => (
              <div key={r.key} className="flex items-center justify-between gap-3 border-b border-line-soft pb-2">
                <span><strong className="text-[13px] text-ink">{displayName(r.name)}</strong><small className="block text-[11px] text-muted">{r.ids.join(" · ")} · {r.roles.join(", ")}</small></span>
                <Badge tone={toneForStatus(statusOf(r))}>{statusOf(r)}</Badge>
              </div>
            ))}
          </div>
        </details>
        {m.status === "Draft" && canSend && (
          <>
            <div className="flex flex-wrap gap-2"><Button size="sm" icon="pencil" onClick={onEdit}>Edit draft</Button><Button size="sm" variant="ghost" icon="x" loading={busy} onClick={() => run(() => cancelCampaign(m, "Draft cancelled"), "Draft cancelled.")}>Cancel draft</Button></div>
            <form onSubmit={send} className="grid gap-3" noValidate>
              <label className="ds-field"><span>Send</span><select className="ds-select" value={delivery} onChange={(e) => setDelivery(e.target.value as "Now" | "Schedule")}><option>Now</option><option>Schedule</option></select></label>
              {delivery === "Schedule" && <label className="ds-field"><span>Send at · IST</span><DateTime12Input value={at} onChange={setAt} /></label>}
              <div className="inf-line inf-line--note"><span>How this works</span><InfoTip title="How it is delivered" how={<>Every recipient gets the in-app notice in their NESAM app. Push, WhatsApp, SMS and email go only on the channels chosen; each attempt is recorded in the delivery log.</>} /></div>
              <div><Button variant="primary" type="submit" icon={delivery === "Schedule" ? "calendar-clock" : "send"} loading={busy}>{delivery === "Schedule" ? "Schedule notification" : `Send to ${m.recipients.length} recipients`}</Button></div>
            </form>
          </>
        )}
        {(m.status === "Sent" || m.status === "Sending") && (
          <div className="ds-kpi-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginBottom: 0 }}>
            <div className="ds-kpi"><span className="ds-kpi-label">Sent</span><span className="text-[16px] font-bold text-ink">{m.counts?.sent ?? (m.status === "Sending" ? "…" : m.recipients.length)}</span></div>
            <div className="ds-kpi"><span className="ds-kpi-label">Read</span><span className="text-[16px] font-bold text-ink">{reads.read}</span></div>
            <div className="ds-kpi"><span className="ds-kpi-label">Acknowledged</span><span className="text-[16px] font-bold text-ink">{reads.ack}</span></div>
          </div>
        )}
        {m.status === "Sent" && !!m.counts?.failed && <p className="text-[12px] text-red-700">{m.counts.failed} external deliveries failed. Open the delivery log to retry failed recipients only.</p>}
        {m.status === "Scheduled" && canSend && <div><Button icon="calendar-x" loading={busy} onClick={() => run(() => cancelCampaign(m, "Schedule cancelled"), "Scheduled notification cancelled.")}>Cancel schedule</Button></div>}
      </div>
    </Modal>
  );
}

// ── Account notices ────────────────────────────────────────────────────────

interface AccountNotice { id: string; entity: string; entityKind: string; name: string; to: string; subject: string; body: string; status: string; at?: unknown; attempts?: number; error?: string }

function AccountNotices({ onDone }: { onDone: (t: string) => void }) {
  const [rows, setRows] = useState<AccountNotice[]>([]);
  const [open, setOpen] = useState<AccountNotice | null>(null);
  useEffect(() => onSnapshot(query(collection(db, "account_notices"), orderBy("at", "desc"), limit(200)), (snap) => setRows(snap.docs.map((d) => ({ ...(d.data() as Omit<AccountNotice, "id">), id: d.id }))), () => setRows([])), []);
  const paging = usePaging(rows, rows.length, 10);
  const people = usePeople();
  /** The ID the partner lists show (vendor code or licence number), never the database id. */
  const idOf = (n: AccountNotice) => {
    if (n.entityKind === "vehicle") return "Vehicle";
    const type = n.entityKind === "vendor" ? "vendor" : "driver";
    const code = people.find((p) => p.account.type === type && p.account.id === n.entity)?.code;
    if (code && code !== n.entity.slice(0, 12)) return code;
    return type === "vendor" ? vendorRef(n.entity) : shortRef(n.entity);
  };
  return (
    <section className="com-account">
      <header className="com-account__head"><h2>Account notices</h2><p>Suspension / reactivation email queue</p></header>
      {rows.length ? <DataTable label="Account notices" minWidth={760} hasActions>
          <thead><tr><th>DATE · IST</th><th>ACCOUNT</th><th>EMAIL</th><th>STATUS</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>
            {paging.slice.map((n) => (
              <tr key={n.id}>
                <td>{refDateTime(n.at as never)}</td>
                <td><strong>{displayName(n.name)}</strong><small>{idOf(n)}</small></td>
                <td>{n.to || "Email not supplied"}</td>
                <td><Badge tone={n.status === "Sent" ? "green" : n.status === "Failed" ? "red" : n.to ? "blue" : "amber"}>{n.status}</Badge></td>
                <td><Button size="sm" variant="ghost" icon="arrow-up-right" onClick={() => setOpen(n)}>View notice</Button></td>
              </tr>
            ))}
          </tbody>
        
      </DataTable> : <EmptyState />}
      {rows.length > 10 && <div className="px-5 pb-4"><Pager paging={paging} tabTotal={rows.length} /></div>}
      {open && <AccountNoticeSheet n={rows.find((r) => r.id === open.id) ?? open} code={idOf(open)} onClose={() => setOpen(null)} onDone={(t) => { setOpen(null); onDone(t); }} />}
    </section>
  );
}

function AccountNoticeSheet({ n, code, onClose, onDone }: { n: AccountNotice; code: string; onClose: () => void; onDone: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prepare = async () => {
    if (!n.to) return setError("Update the registered profile email before sending this notice.");
    if (n.entityKind === "vehicle") return setError("Vehicles have no email address. Notify the linked partner instead.");
    setBusy(true);
    setError(null);
    try {
      const r = await sendAdminNotification({ target: "single_user", recipientId: n.entity, recipientType: n.entityKind === "vendor" ? "vendor" : "driver", channel: "Email", type: "approvals", title: n.subject, message: n.body });
      const failed = !r.success || !!r.channels?.email?.failed || !!r.channels?.email?.notConfigured;
      try {
        await updateDoc(doc(db, "account_notices", n.id), { status: failed ? "Failed" : "Sent", preparedAt: serverTimestamp(), preparedByName: "", attempts: increment(1), error: r.error ?? (r.channels?.email?.notConfigured ? "Email provider is not configured." : "") });
      } catch {
        setError(failed ? "The email failed and its notice status could not be saved. Check the delivery log." : "The email was sent, but its notice status could not be saved. Check the delivery log before retrying.");
        return;
      }
      if (failed) { setError(r.error ?? "The email could not be sent. Check the delivery log."); return; }
      onDone("Account notice emailed.");
    } catch {
      setError("The notice could not be completed. Check the delivery log before retrying.");
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Account notice" onClose={onClose} busy={busy} footer={<Button icon="mail" loading={busy} onClick={prepare}>Prepare notice</Button>}>
      <div className="grid gap-4">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <div className="ds-profile-head"><div><h3>{n.subject}</h3><p>{code}</p></div><Badge tone={n.to ? "blue" : "amber"}>{n.status}</Badge></div>
        <dl className="ds-facts"><div><dt>Recipient email</dt><dd>{n.to || "Not supplied"}</dd></div><div><dt>Created</dt><dd>{refDateTime(n.at as never)}</dd></div>{n.attempts ? <div><dt>Attempts</dt><dd>{n.attempts}</dd></div> : null}</dl>
        <div className="ds-note">{n.body}</div>
        {n.error && <p className="text-[12px] text-red-700">{n.error}</p>}
        <div className="inf-line inf-line--note"><span>How this works</span><InfoTip title="Prepare notice" how={<>Prepare notice emails this text to the registered address. Update the registered profile email before queuing a missing-address notice.</>} /></div>
      </div>
    </Modal>
  );
}

// ── Delivery log & duty mail history ───────────────────────────────────────

interface Delivery { id: string; title?: string; message?: string; recipientId?: string; recipientType?: string; recipientName?: string; channel?: string; status?: string; attempts?: number; bookingId?: string; error?: string; sentAt?: unknown; campaignId?: string; category?: string }
const CHANNEL_LABEL: Record<string, string> = { in_app: "In-app", push: "Push", whatsapp: "WhatsApp", sms: "SMS", email: "Email" };
const RECIPIENT_LABEL: Record<string, string> = { customer: "Customer", driver: "Driver", vendor: "Nesam Partner", admin: "Admin" };
const deliveryTone = (st?: string) =>(st === "failed" ? "red" : st === "sent" || st === "delivered" || st === "read" ? "green" : "amber");
const word = (st?: string) => (st ?? "queued").replace("_", " ").replace(/^\w/, (c) => c.toUpperCase());

function useDeliveries() {
  const [rows, setRows] = useState<Delivery[] | null>(null);
  useEffect(() => onSnapshot(query(collection(db, "notification_deliveries"), orderBy("sentAt", "desc"), limit(400)), (snap) => setRows(snap.docs.map((d) => ({ ...(d.data() as Delivery), id: d.id }))), () => setRows([])), []);
  return rows;
}

function DeliveryLogSheet({ onClose, onDone }: { onClose: () => void; onDone: (t: string) => void }) {
  const rows = useDeliveries();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const inStatus = (r: Delivery, key: string) => !key || (key === "sent" ? deliveryTone(r.status) === "green" : r.status === key);
  const shown = (rows ?? []).filter((r) => inStatus(r, status));
  const paging = usePaging(shown, status, 20);
  const retry = async (key: string, p: { deliveryId?: string }) => {
    setBusy(key);
    setError(null);
    try {
      const r = await retryDeliveries(p);
      onDone(r.retried ? `${r.recovered} of ${r.retried} failed deliveries sent on retry.` : "No failed WhatsApp, SMS or email deliveries to retry.");
    } catch (err) { setError(errText(err, "Retry failed.")); }
    setBusy(null);
  };
  return (
    <Modal title="Notification delivery log" onClose={onClose} size="xl">
      <div className="grid gap-3">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <div className="dm-sheet dm-sheet--log">
          <div className="dm-bar">
            <div className="dm-pills" role="group" aria-label="Delivery status">
              {([["", "All"], ["sent", "Sent"], ["failed", "Failed"], ["not_configured", "Not configured"], ["skipped", "Skipped"]] as const).map(([key, label]) => (
                <button key={label} type="button" className="dm-pill" aria-pressed={status === key} onClick={() => setStatus(key)}>{label}<em>{(rows ?? []).filter((r) => inStatus(r, key)).length}</em></button>
              ))}
            </div>
            <div className="dm-tools">
              <Button size="sm" icon="refresh-cw" loading={busy === "all"} onClick={() => retry("all", {})}>Retry failed</Button>
              <InfoTip title="About the delivery log" how={<>Each recipient and channel attempt is listed with its real provider status. In-app notices are stored for the recipient's app; retry applies to failed WhatsApp, SMS and email attempts only.</>} />
            </div>
          </div>
          {shown.length ? (
            <div role="table" aria-label="Delivery log">
              <div className="dm-row dm-row--head" role="row"><span role="columnheader">Message</span><span role="columnheader">To</span><span role="columnheader">Channel</span><span role="columnheader">Created · IST</span><span role="columnheader">Delivery</span><span role="columnheader" aria-label="Action" /></div>
              {paging.slice.map((d) => (
                <div key={d.id} className="dm-row" role="row">
                  <span className="dm-main" role="cell">
                    <span className="dm-event" title={d.title}>{d.bookingId ? <BookingLink id={d.bookingId}>{d.title}</BookingLink> : d.title}</span>
                    {d.error && <small className="dm-note" title={d.error}>{d.error}</small>}
                  </span>
                  <span className="dm-who" role="cell" title={d.recipientId}>{d.recipientName || RECIPIENT_LABEL[d.recipientType ?? ""] || d.recipientType}</span>
                  <span className="dm-who" role="cell">{CHANNEL_LABEL[d.channel ?? ""] ?? d.channel}</span>
                  <span className="dm-when" role="cell">{refDateTime(d.sentAt as never)}</span>
                  <span className="dm-state" role="cell"><Badge tone={deliveryTone(d.status)}>{word(d.status)}</Badge>{(d.attempts ?? 1) > 1 && <small title={`${d.attempts} attempts`}>×{d.attempts}</small>}</span>
                  <span className="dm-acts" role="cell">{d.status === "failed" && ["whatsapp", "sms", "email"].includes(d.channel ?? "") && <Button size="sm" loading={busy === d.id} onClick={() => retry(d.id, { deliveryId: d.id })}>Retry</Button>}</span>
                </div>
              ))}
            </div>
          ) : rows !== null ? <EmptyState title={rows.length ? "No matching records" : undefined} /> : null}
        </div>
        {shown.length > 20 && <Pager paging={paging} tabTotal={shown.length} />}
      </div>
    </Modal>
  );
}

/** "Booking NTT-2026-000254 cancelled" → the booking number and what happened, each for its own column. */
function dutyMailParts(title = "") {
  const ref = title.match(/NTT-\d{4}-\d+|NSM-\d{6}/)?.[0] ?? "";
  const rest = title.replace(ref, "").replace(/^\s*booking\b/i, "").replace(/^[\s—–:-]+|[\s—–:-]+$/g, "");
  return { ref: ref || "Booking", event: displayName(rest || title || "Duty email") };
}

function DutyMailSheet({ onClose, onDone }: { onClose: () => void; onDone: (t: string) => void }) {
  const rows = useDeliveries();
  const [preview, setPreview] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");
  const mails = (rows ?? []).filter((r) => r.channel === "email" && r.bookingId);
  const term = search.trim().toLowerCase();
  const inState = (r: Delivery, key: string) => !key || (key === "sent" ? deliveryTone(r.status) === "green" : r.status === key);
  const shown = mails.filter((r) => inState(r, state) && (!term || `${r.title ?? ""} ${r.recipientName ?? ""} ${r.bookingId}`.toLowerCase().includes(term)));
  const paging = usePaging(shown, `${state}|${term}`, 20);
  const resend = async (d: Delivery) => {
    setBusy(d.id);
    setError(null);
    try {
      const r = await retryDeliveries({ deliveryId: d.id });
      onDone(r.recovered ? "Duty email sent again." : "The email could not be resent. Check the recipient's email address.");
    } catch (err) { setError(errText(err, "The email was not resent.")); }
    setBusy(null);
  };
  // One heading per day, so each row only needs the time.
  const days: { day: string; list: Delivery[] }[] = [];
  for (const d of paging.slice) {
    const day = refDateTime(d.sentAt as never).split(" · ")[0] || "Date not recorded";
    if (days[days.length - 1]?.day === day) days[days.length - 1].list.push(d);
    else days.push({ day, list: [d] });
  }
  return (
    <Modal title="Duty mail history" onClose={onClose} size="xl">
      <div className="grid gap-3">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <div className="dm-sheet dm-sheet--mail">
          {/* The newest mail tells whether email is set up now; older ones may be from before. */}
          {mails[0]?.status === "not_configured" && <p className="dm-warn" role="status"><Icon name="circle-alert" size={14} />Email is not set up on the server. Duty mails are not going out.</p>}
          <div className="dm-bar">
            <div className="dm-pills" role="group" aria-label="Delivery status">
              {([["", "All"], ["sent", "Sent"], ["failed", "Failed"], ["not_configured", "Not configured"]] as const).map(([key, label]) => (
                <button key={label} type="button" className="dm-pill" aria-pressed={state === key} onClick={() => setState(key)}>{label}<em>{mails.filter((r) => inState(r, key)).length}</em></button>
              ))}
            </div>
            <div className="dm-tools">
              <input type="search" className="ds-input" aria-label="Search duty mails" placeholder="Search booking number" value={search} onChange={(e) => setSearch(e.target.value)} />
              <InfoTip title="About duty emails" how={<>Transactional duty emails: confirmation, assignment, revision, cancellation and settlement. Resend sends the same email again to the registered address.</>} />
            </div>
          </div>
          {shown.length ? (
            <div role="table" aria-label="Duty mail history">
              <div className="dm-row dm-row--head" role="row"><span role="columnheader">Time · IST</span><span role="columnheader">Booking</span><span role="columnheader">Mail</span><span role="columnheader">To</span><span role="columnheader">Delivery</span><span role="columnheader">Action</span></div>
              {days.map((g) => (
                <div key={g.day} role="rowgroup">
                  <div className="dm-day">{g.day}</div>
                  {g.list.map((d) => {
                    const m = dutyMailParts(d.title);
                    return (
                      <div key={d.id} className="dm-row" role="row">
                        <span className="dm-when" role="cell">{refDateTime(d.sentAt as never).split(" · ")[1]}</span>
                        <span className="dm-ref" role="cell"><BookingLink id={d.bookingId}>{m.ref}</BookingLink></span>
                        <span className="dm-event" role="cell" title={`${d.title ?? ""} · Ref ${d.id.slice(0, 8).toUpperCase()}`}>{m.event}</span>
                        <span className="dm-who" role="cell" title={d.recipientId}>{d.recipientName || word(d.recipientType)}</span>
                        <span className={`dm-state dm-state--${deliveryTone(d.status)}`} role="cell"><i aria-hidden="true" />{word(d.status)}{(d.attempts ?? 1) > 1 && <small title={`${d.attempts} attempts`}>×{d.attempts}</small>}</span>
                        <span className="dm-acts" role="cell"><Button size="sm" variant="ghost" icon="eye" onClick={() => setPreview(d)}>Preview</Button><Button size="sm" icon="send" loading={busy === d.id} onClick={() => resend(d)}>Resend</Button></span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : rows !== null ? <EmptyState title={mails.length ? "No matching records" : undefined} /> : null}
        </div>
        {shown.length > 20 && <Pager paging={paging} tabTotal={shown.length} />}
      </div>
      {preview && (
        <Modal title={preview.title || "Duty email"} centered onClose={() => setPreview(null)}>
          <div className="dm-letter">
            <dl>
              <div><dt>To</dt><dd>{preview.recipientName || word(preview.recipientType)}</dd></div>
              <div><dt>Booking</dt><dd><BookingLink id={preview.bookingId}>{dutyMailParts(preview.title).ref}</BookingLink></dd></div>
              <div><dt>Date</dt><dd>{refDateTime(preview.sentAt as never)}</dd></div>
              <div><dt>Delivery</dt><dd>{word(preview.status)}</dd></div>
            </dl>
            <p>{preview.message}</p>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
