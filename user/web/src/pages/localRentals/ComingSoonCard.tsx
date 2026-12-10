// "Coming Soon": shown on the Local / Rental page in place of the booking sheet while the office has that service switched off
// for the pickup's state (Master Settings → Service area) or for this brand (Services open for booking). Design approved by
// the owner on 10 Dec 2026 (the poster with the megaphone, the temple and the car). The X and the button leave the page.
import { useLanguage, useT } from '@/i18n';
import './comingSoon.css';

// This site's own pictures (the same card is on the other two sites with theirs).
const LOGO = { src: '/nesam/logo-line.png', alt: 'NESAM Cabs', w: 960, h: 232 };
const CAR = '/website-images/vehicles/sedan.png';

// "In <state>" in Tamil for the states served first; any other state keeps its English name.
const TA_STATE_IN: Record<string, string> = {
  'Tamil Nadu': 'தமிழ்நாட்டில்', Kerala: 'கேரளாவில்', Karnataka: 'கர்நாடகாவில்', Puducherry: 'புதுச்சேரியில்',
  'Andhra Pradesh': 'ஆந்திராவில்', Telangana: 'தெலங்கானாவில்',
};

export function ComingSoonCard({ service, stateName, onClose, onExplore }: {
  service: 'local' | 'rental';
  /** The pickup's state ('' when not known: the card then says "Near You"). */
  stateName: string;
  onClose: () => void;
  onExplore: () => void;
}) {
  const t = useT();
  const ta = useLanguage() === 'ta';
  const where = stateName ? (ta ? TA_STATE_IN[stateName] ?? stateName : stateName) : t('Near You');
  const soon = t(stateName ? 'Launching Soon in' : 'Launching Soon');
  // English: "Launching Soon in" over the state; Tamil: the state ("தமிழ்நாட்டில்") over "விரைவில் தொடக்கம்".
  const [small, big] = ta ? [where, soon] : [soon, where];

  return (
    <section className="cs" role="dialog" aria-labelledby="cs-title">
      <button type="button" className="cs-x" aria-label={t('Close')} onClick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <img className="cs-logo" src={LOGO.src} alt={LOGO.alt} width={LOGO.w} height={LOGO.h} />
      <span className="cs-pill">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path className="cs-pill__pin" d="M12 22s7-6.6 7-12a7 7 0 0 0-14 0c0 5.4 7 12 7 12z" /><circle className="cs-pill__dot" cx="12" cy="10" r="2.8" /></svg>
        {t(service === 'rental' ? 'Hourly Rental' : 'Local Travel')}
      </span>

      <div className="cs-hero">
        <span className="cs-blob" aria-hidden="true" />
        <svg className="cs-mega" viewBox="0 0 80 64" aria-hidden="true">
          <path className="cs-mega__cone" d="M14 26 L46 10 V54 L14 38 Z" />
          <rect className="cs-mega__body" x="5" y="24" width="12" height="16" rx="4" />
          <ellipse className="cs-mega__body" cx="48" cy="32" rx="9" ry="23" />
          <ellipse className="cs-mega__hole" cx="49" cy="32" rx="4.5" ry="13" />
          <path className="cs-mega__body" d="M20 39 L24 56 a3 3 0 0 0 3 2.3 h3.4 a2.4 2.4 0 0 0 2.3-3 L29 42" />
          <path className="cs-mega__line" d="M24 30 L38 23" />
        </svg>
        <svg className="cs-spark cs-spark--l" viewBox="0 0 46 46" aria-hidden="true"><path d="M8 32 L30 26" /><path d="M6 18 L28 8" /><path d="M14 42 L34 40" /></svg>
        <svg className="cs-spark cs-spark--r" viewBox="0 0 46 46" aria-hidden="true"><path d="M8 32 L30 26" /><path d="M6 18 L28 8" /><path d="M14 42 L34 40" /></svg>
        <h2 id="cs-title" className="cs-words">
          <span className="cs-w1">{t('Coming')}</span>
          <span className="cs-w2">{t('Soon!')}</span>
        </h2>
      </div>

      <div className="cs-banner">
        <svg viewBox="0 0 258 58" preserveAspectRatio="none" aria-hidden="true">
          <path d="M10 6 L22 3 L60 6 L120 2 L180 5 L236 2 L252 8 L246 18 L256 28 L248 38 L254 50 L236 55 L170 53 L110 57 L50 54 L14 56 L4 46 L12 36 L2 26 L10 16 Z" />
        </svg>
        <span className="cs-banner__small">{small}</span>
        <b className="cs-banner__big">{big}</b>
      </div>

      <div className="cs-scene" aria-hidden="true">
        <svg className="cs-hills" viewBox="0 0 112 120" preserveAspectRatio="xMinYMax slice">
          <path className="cs-hills__far" d="M-10 96 C10 70 30 58 52 58 C72 58 92 72 120 96 Z" />
          <path className="cs-hills__fort" d="M30 62 V52 H36 V47 H42 V52 H48 V46 H54 V52 H60 V60 Z" />
          <path className="cs-hills__far" d="M-10 100 C30 88 70 92 120 98 V120 H-10 Z" />
          <path className="cs-hills__trunk" d="M16 104 C18 88 17 76 20 62" />
          <path className="cs-hills__trunk" d="M84 106 C85 94 84 86 87 76" />
          <g className="cs-hills__leaf">
            <path d="M20 62 C10 58 4 62 0 68 C8 64 14 64 20 63 Z" /><path d="M20 62 C28 56 36 58 40 63 C33 61 26 62 20 63 Z" /><path d="M20 62 C16 54 18 48 24 46 C21 52 21 57 21 62 Z" />
            <path d="M20 62 C26 60 31 64 33 70 C28 66 24 64 20 63 Z" /><path d="M20 62 C14 62 10 66 9 72 C13 67 16 65 20 63 Z" />
            <path d="M87 76 C79 73 74 76 71 81 C77 78 82 78 87 77 Z" /><path d="M87 76 C94 71 100 73 103 77 C97 75 92 76 87 77 Z" /><path d="M87 76 C84 70 86 65 90 64 C88 68 88 72 88 76 Z" />
          </g>
        </svg>
        <div className="cs-car">
          <img src={CAR} alt="" width={1536} height={1024} decoding="async" />
          <span className="cs-car__badge" />
        </div>
      </div>

      <p className="cs-quote">
        {t('We’re getting ready to make your everyday local travel easier, safer and more convenient.')} <b>{t('Stay tuned!')}</b>
      </p>
      <span className="cs-rule" aria-hidden="true" />
      <ul className="cs-feat">
        <li>
          <svg viewBox="0 0 32 32" aria-hidden="true"><path className="cs-i-shield" d="M16 3l11 4v8c0 7-4.8 12-11 14C9.8 27 5 22 5 15V7z" /><path className="cs-i-tick" d="M11 16l3.6 3.6L21.5 12.5" /></svg>
          <span>{t('Trusted Rides')}</span>
        </li>
        <li>
          <svg viewBox="0 0 32 32" aria-hidden="true"><circle className="cs-i-line" cx="19" cy="16" r="10" /><path className="cs-i-line" d="M19 10v6l4 2.5M2 11h6M1 16h5M3 21h5" /></svg>
          <span>{t('Quick Booking')}</span>
        </li>
        <li>
          <svg viewBox="0 0 32 32" aria-hidden="true"><path className="cs-i-dash" d="M5 25c3-6 8-3 12-8" /><circle className="cs-i-ring" cx="6" cy="25" r="2.6" /><path className="cs-i-pin" d="M22 20s6-5.4 6-10a6 6 0 0 0-12 0c0 4.6 6 10 6 10z" /><circle className="cs-i-hole" cx="22" cy="10" r="2.2" /></svg>
          <span>{t('Nearby Travel')}</span>
        </li>
      </ul>
      <button type="button" className="cs-go" onClick={onExplore}>
        {t('Explore Other Travel Options')}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
      </button>

      <svg className="cs-sky" viewBox="0 0 354 40" preserveAspectRatio="none" aria-hidden="true">
        <path d="M8 34 V24 C8 20 12 18 14 15 C16 18 20 20 20 24 V34 Z M30 34 L33 16 L36 34 Z M52 34 V22 H56 V18 H60 V12 L63 9 L66 12 V18 H70 V22 H74 V34 Z M90 34 V26 A12 12 0 0 1 114 26 V34 H108 V28 A6 6 0 0 0 96 28 V34 Z M126 34 L130 12 L134 34 Z M150 34 V24 L154 24 L156 18 L160 18 L162 10 L168 4 L174 10 L176 18 L180 18 L182 24 L186 24 V34 Z M200 34 V20 H230 V34 H222 V26 A7 7 0 0 0 208 26 V34 Z M203 20 L215 12 L227 20 Z M244 34 L248 14 L252 34 Z M268 34 V22 H274 V16 H280 V10 H286 V16 H292 V22 H298 V34 Z M312 34 V26 A10 10 0 0 1 332 26 V34 Z M340 34 L343 18 L346 34 Z M0 36 C60 30 120 40 180 35 S300 30 354 36 V40 H0 Z" />
        <path className="cs-sky__fronds" d="M33 16 C28 14 25 16 23 19 M33 16 C38 13 42 15 44 18 M130 12 C125 10 121 12 119 15 M130 12 C135 9 139 11 141 14 M248 14 C243 12 239 14 237 17 M248 14 C253 11 257 13 259 16 M343 18 C338 16 335 18 333 21 M343 18 C348 15 351 17 353 20" />
      </svg>
    </section>
  );
}
