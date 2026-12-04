// Run from the project root. Every edit is an exact single match; originals are copied to _rollback first.
const fs = require('fs');
const path = require('path');
const edit = require('../Nesam_Cabs/_rollback/notice-designs-2026-12-04/edit.cjs');

const BK = 'Nesam_Cabs/_rollback/notice-popups-2026-12-04/';
const save = (p) => { const dst = BK + p; fs.mkdirSync(path.dirname(dst), { recursive: true }); if (!fs.existsSync(dst)) fs.copyFileSync(p, dst); };
const E = (p, pairs) => { save(p); edit(p, pairs); };
const sub = (p, re, to, want = 1) => {
  save(p);
  const s = fs.readFileSync(p, 'utf8');
  const n = (s.match(re) || []).length;
  if (n !== want) throw new Error(`${p}: ${re} found ${n}`);
  fs.writeFileSync(p, s.replace(re, to));
  console.log('ok', p);
};
const SRC = '_notice-popup-src/';
const SITES = { 'Nesam_Cabs/user/web/src': 'NESAM Cabs', 'People_Taxi-main/src': 'People Taxi', 'One_Way_Car_Rentals-main/src': 'One Way Car Rentals' };
const APPS = ['Nesam_Cabs/driver/src', 'Nesam_Cabs/vendor/src', 'Nesam_Cabs/user/app/src'];

// 1. Types and mappers (the Nesam website uses the customer app's core).
for (const p of ['Nesam_Cabs/user/app/src/types/notifications.ts', 'Nesam_Cabs/vendor/src/types/notifications.ts', 'Nesam_Cabs/driver/src/types/driver.ts', 'People_Taxi-main/src/core/types/notifications.ts', 'One_Way_Car_Rentals-main/src/core/types/notifications.ts'])
  sub(p, /(\r?\n)  imageUrl\?: string;/g, (m, nl) => `${m}${nl}  /** Screen popup the office chose for this notice (one of 10 styles); popupOff = notification only, never pop up. */${nl}  popupStyle?: string;${nl}  popupOff?: boolean;`);
for (const p of ['Nesam_Cabs/user/app/src/services/partnerNotifications.ts', 'Nesam_Cabs/vendor/src/services/partnerNotifications.ts', 'Nesam_Cabs/driver/src/services/driverService.ts', 'People_Taxi-main/src/core/services/partnerNotifications.ts', 'One_Way_Car_Rentals-main/src/core/services/partnerNotifications.ts'])
  sub(p, /(\r?\n)( +)imageUrl: str\(data\.imageUrl\),/g, (m, nl, pad) => `${m}${nl}${pad}popupStyle: str(data.popupStyle),${nl}${pad}popupOff: data.screenPopup === false,`);

// 2. Websites: the styled popup is its own thing; the header popup leaves those notices alone.
for (const [src, brand] of Object.entries(SITES)) {
  fs.copyFileSync(`${SRC}NoticePopupCard.tsx`, `${src}/components/NoticePopupCard.tsx`);
  fs.copyFileSync(`${SRC}noticePopup.css`, `${src}/components/noticePopup.css`);
  fs.writeFileSync(`${src}/components/StyledNotice.tsx`, `// A screen popup the office chose for a notification. It shows once: for an unread notice of the last 24 hours (also
// when the site is opened later); closing it marks the notification read.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { markNotificationRead } from '@core/services/partnerNotifications';
import { useInbox } from '@/state/Inbox';
import { translate } from '@/i18n';
import { NoticePopupCard } from './NoticePopupCard';

const FOR_MS = 24 * 60 * 60 * 1000;

export function StyledNotice() {
  const { notifications } = useInbox();
  const [closed, setClosed] = useState<string[]>([]);
  const n = notifications.find((x) => x.popupStyle && !x.popupOff && !x.read && !closed.includes(x.id) && Date.now() - x.createdAtMs < FOR_MS);
  if (!n) return null;
  const close = () => {
    setClosed((c) => [...c, n.id]);
    markNotificationRead(n.id).catch(() => undefined);
  };
  return createPortal(<NoticePopupCard style={n.popupStyle} brand="${brand}" title={translate(n.title)} message={translate(n.message)} image={n.imageUrl} ok={translate('OK')} onClose={close} />, document.body);
}
`);
  E(`${src}/state/Inbox.tsx`, [["if (!n.read && !(isHoldingBookingConfirmed() && n.title === 'Booking confirmed')) fresh.push(n);", "if (!n.read && !n.popupStyle && !n.popupOff && !(isHoldingBookingConfirmed() && n.title === 'Booking confirmed')) fresh.push(n);"]]);
  const shell = `${src}/components/Shell.tsx`;
  E(shell, [["import { HeaderNotice } from './HeaderNotice';", "import { HeaderNotice } from './HeaderNotice';\nimport { StyledNotice } from './StyledNotice';"]]);
  sub(shell, /( *)<HeaderNotice \/>/g, (m, pad) => `${m}\n${pad}<StyledNotice />`);
}

// 3. Apps: one shared popup beside the small ones, which now skip styled and switched-off notices.
for (const src of APPS) fs.copyFileSync(`${SRC}StyledNoticePopup.tsx`, `${src}/components/StyledNoticePopup.tsx`);
const WRAP_OPEN = '  if (!visible.length) return null;\n\n  return (\n    <SafeAreaView';
const open = (brand, extra) => `  const styled = <StyledNoticePopup notifications={notifications} brand="${brand}"${extra} onRead={onRead} />;\n  if (!visible.length) return styled;\n\n  return (\n    <>\n    {styled}\n    <SafeAreaView`;
E('Nesam_Cabs/driver/src/components/NotificationPopups.tsx', [
  ["import { nx } from '../theme/nx';\n", "import { nx } from '../theme/nx';\nimport { StyledNoticePopup } from './StyledNoticePopup';\n"],
  ['const show = fresh.filter((n) => !n.read && now - (n.createdAtMs || now) < FRESH_MS && !asked(n));', 'const show = fresh.filter((n) => !n.read && !n.popupStyle && !n.popupOff && now - (n.createdAtMs || now) < FRESH_MS && !asked(n));'],
  // The office's own popup waits while a ride request is on screen.
  [WRAP_OPEN, open('NESAM DRIVER', ' hold={requests.open}')],
  ['    </SafeAreaView>\n  );\n}\n\nfunction PopupCard', '    </SafeAreaView>\n    </>\n  );\n}\n\nfunction PopupCard'],
]);
for (const [p, brand, after, tail] of [
  ['Nesam_Cabs/vendor/src/components/NotificationPopups.tsx', 'NESAM PARTNER', "import { colors } from '../theme';\n", '    </SafeAreaView>\n  );\n}\n\n/** A duty'],
  ['Nesam_Cabs/user/app/src/components/NotificationPopups.tsx', 'NESAM CABS', "import { NATIVE_DRIVER } from '../utils/nativeDriver';\n", '    </SafeAreaView>\n  );\n}\n\nfunction PopupCard'],
]) {
  E(p, [
    [after, `${after}import { StyledNoticePopup } from './StyledNoticePopup';\n`],
    ['const show = fresh.filter((n) => !n.read && n.popup && now - (n.createdAtMs || now) < FRESH_MS);', 'const show = fresh.filter((n) => !n.read && n.popup && !n.popupStyle && !n.popupOff && now - (n.createdAtMs || now) < FRESH_MS);'],
    [WRAP_OPEN, open(brand, '')],
    [tail, tail.replace('    </SafeAreaView>\n', '    </SafeAreaView>\n    </>\n')],
  ]);
}

// 4. Server: carry the switch and the style onto each in-app record.
E('Nesam_Cabs/functions/src/noticeCampaigns.ts', [[
  "  const template = (process.env.WHATSAPP_TEMPLATE_BROADCAST ?? process.env.WHATSAPP_TEMPLATE_BOOKING_UPDATE ?? '').trim();\n  const people",
  "  // Screen popup: on = pops up in the chosen style, off = notification only. Older drafts have neither and behave as before.\n  if (typeof c.screenPopup === 'boolean') meta.screenPopup = c.screenPopup;\n  if (c.screenPopup === true) meta.popupStyle = text(c.popupStyle, 20) || 'centre';\n  const template = (process.env.WHATSAPP_TEMPLATE_BROADCAST ?? process.env.WHATSAPP_TEMPLATE_BOOKING_UPDATE ?? '').trim();\n  const people",
]]);

// 5. Admin: the switch, the 10 styles and the review screen.
const A = 'Nesam_Cabs/admin/src';
fs.copyFileSync(`${SRC}NoticePopupCard.tsx`, `${A}/components/communication/NoticePopupCard.tsx`);
fs.copyFileSync(`${SRC}noticePopup.css`, `${A}/components/communication/noticePopup.css`);
fs.writeFileSync(`${A}/components/communication/NoticePopupPicker.tsx`, `import { Modal } from "../Feedback";
import { NoticePopupCard, POPUP_STYLES } from "./NoticePopupCard";
import "../../styles/noticeDesigns.css";

/** A small phone showing one popup style with the notice being written. */
export function PopupPhone({ style, title, message, image }: { style: string; title: string; message: string; image?: string }) {
  return (
    <span className="nd-phone" aria-hidden="true">
      <span className="nd-phone__screen">
        <NoticePopupCard preview style={style} brand="NESAM CABS" title={title || "Notification title"} message={message || "Your message appears here."} image={image} />
      </span>
    </span>
  );
}

export default function NoticePopupPicker({ title, message, image, selected, onPick, onClose }: { title: string; message: string; image?: string; selected: string; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Modal title="Choose a popup style" onClose={onClose} size="xl">
      <div className="nd-phones">
        {POPUP_STYLES.map(([id, name], i) => (
          <button key={id} type="button" className="nd-card" aria-pressed={selected === id} onClick={() => onPick(id)}>
            <PopupPhone style={id} title={title} message={message} image={image} />
            <span><b>{i + 1}</b>{name}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
`);
save(`${A}/styles/noticeDesigns.css`);
fs.appendFileSync(`${A}/styles/noticeDesigns.css`, `
/* Screen popup styles, each in a small phone (a 360 × 640 screen shown at 60%). */
.nd-phones { display: grid; grid-template-columns: repeat(auto-fill, minmax(236px, 1fr)); gap: 14px; }
html body .nd-phones .nd-card { justify-items: center; }
.nd-phone { position: relative; display: block; width: 216px; height: 384px; overflow: hidden; border: 5px solid #d9dde5; border-radius: 24px; box-sizing: content-box; background: #eef0f4; }
.nd-phone__screen { position: absolute; top: 0; left: 0; display: block; width: 360px; height: 640px; transform: scale(.6); transform-origin: 0 0; text-align: center; }
`);
E(`${A}/services/noticeService.ts`, [['  animation?: number;\n', "  animation?: number;\n  /** Screen popup: on = the recipient's app shows it on screen in popupStyle; off = notification only. */\n  screenPopup?: boolean;\n  popupStyle?: string;\n"]]);
E(`${A}/components/communication/Messages.tsx`, [
  ['import NoticeAnimationPicker, { AnimatedBanner } from "./NoticeAnimationPicker";\n', 'import NoticeAnimationPicker, { AnimatedBanner } from "./NoticeAnimationPicker";\nimport NoticePopupPicker, { PopupPhone } from "./NoticePopupPicker";\nimport { POPUP_STYLES, popupStyleOf } from "./NoticePopupCard";\n'],
  ['  const motion = design ? noticeAnimation(animation) : undefined;\n', '  const motion = design ? noticeAnimation(animation) : undefined;\n  const [screenPopup, setScreenPopup] = useState(editing?.screenPopup ?? false);\n  const [popupStyle, setPopupStyle] = useState<string>(popupStyleOf(editing?.popupStyle));\n  const [styling, setStyling] = useState(false);\n  const popupName = POPUP_STYLES.find(([id]) => id === popupStyle)?.[1];\n'],
  ['animation: design ? animation : 0, channels, push, recipients,', 'animation: design ? animation : 0, screenPopup, popupStyle, channels, push, recipients,'],
  ['          <span className="cn-label">Preview</span>\n', '          <label className="cn-switch"><span>Show as a popup on screen</span><input type="checkbox" checked={screenPopup} onChange={(e) => setScreenPopup(e.target.checked)} /></label>\n          {screenPopup && (\n            <div className="nd-chosen">\n              <PopupPhone style={popupStyle} title={title} message={body} image={design ? designUrl : preview} />\n              <div><Button size="sm" icon="eye" onClick={() => setStyling(true)}>{popupName} · 10 styles</Button></div>\n            </div>\n          )}\n          <span className="cn-label">Preview</span>\n'],
  ['    {animating && designUrl && (\n', '    {styling && (\n      <NoticePopupPicker\n        title={title} message={body} image={design ? designUrl : preview} selected={popupStyle} onClose={() => setStyling(false)}\n        onPick={(id) => { setPopupStyle(id); setStyling(false); }}\n      />\n    )}\n    {animating && designUrl && (\n'],
  ['{m.channels.map((c) => ` · ${EXTRA_CHANNELS.find(([k]) => k === c)?.[1] ?? c}`).join("")}</p>', '{m.channels.map((c) => ` · ${EXTRA_CHANNELS.find(([k]) => k === c)?.[1] ?? c}`).join("")}{m.screenPopup ? ` · Screen popup (${POPUP_STYLES.find(([id]) => id === popupStyleOf(m.popupStyle))?.[1]})` : m.screenPopup === false ? " · No screen popup" : ""}</p>'],
]);
