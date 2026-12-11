import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useCustomerData } from '@core/context/CustomerData';
import { formatPhone } from '@core/utils/format';
import { SUPPORT } from '@core/config/constants';
import { useInbox } from '@/state/Inbox';
import { useAuth } from '@/state/Auth';
import { useBooking } from '@/state/Booking';
import { useOnline } from '@/lib/hooks';
import { scrollToBookingForm } from '@/lib/scrollToForm';
import { Avatar, Button, Dialog, PageLoader } from './ui';
import { Icon } from './Icon';
import { BrandIcon } from './BrandIcon';
import { SERVICE_BAR, isBarActive, useActiveService, type BarId } from './serviceBar';
import { RideBanner } from './RideBanner';
import { RatingPopup } from './RatingPopup';
import { BellRingIcon, BookingIcon, MenuIcon, SupportChatIcon } from './HeaderIcons';
import { RouteErrorBoundary } from '@/shared/components/RouteErrorBoundary';
import { SideDrawer } from './SideDrawer';
import { HeaderNotice } from './HeaderNotice';
import { StyledNotice } from './StyledNotice';
import { useBackToHome } from '@/lib/backToHome';
import { AiChatbot } from './AiChatbot';
import { ALL_ROUTES } from '@/pages/routes/routesData';
import { msg, useT } from '@/i18n';

export function Brand({ compact = false, light = false }: { compact?: boolean; light?: boolean }) {
  const t = useT();
  const img = (
    <img
      src={compact ? '/nesam/emblem.webp' : '/nesam/logo-line.png'}
      alt="NESAM Cabs"
      width={compact ? 44 : 190}
      height={compact ? 44 : 46}
      style={{ objectFit: 'contain' }}
    />
  );
  return (
    <Link to="/" className={`brand ${compact ? 'brand--compact' : ''} ${light ? 'brand--light' : ''}`} aria-label={t('NESAM Cabs — book a ride')}>
      {/* The full wordmark animates (logo-anim.css). The symbol alone and the footer's white-card logo stay still. */}
      {compact || light ? img : <span className="logo-anim">{img}</span>}
    </Link>
  );
}

/** Header links on tablets and desktops (900px and wider), each with a full label and a short one for narrower widths.
    "My trips" and "Notifications" use the same glossy icons as the phone header buttons, so one action looks the same at
    every size. Offers is secondary: it shows from 1440px, and below that it is in the menu (the side drawer). */
type TopNavItem = { to: string; label: string; short: string; secondary?: boolean };
const TOP_NAV: readonly TopNavItem[] = [
  { to: '/book', label: msg('Book a ride'), short: msg('Book') },
  { to: '/trips', label: msg('My trips'), short: msg('Trips') },
  { to: '/offers', label: msg('Offers'), short: msg('Offers'), secondary: true },
  { to: '/notifications', label: msg('Notifications'), short: msg('Alerts') },
];
function TopNavIcon({ to }: { to: string }) {
  if (to === '/trips') return <BookingIcon size={28} />;
  if (to === '/notifications') return <BellRingIcon size={28} />;
  if (to === '/offers') return <BrandIcon name="offers" size={26} />;
  return <Icon name="car" size={20} />;
}

/** Active booking flow pages where the phone bottom tab bar steps aside for the sticky FlowBar. */
const FLOW = [/^\/book\/(ride|confirm|done\/[^/]+)$/, /^\/ride\//, /^\/trips\/[^/]+$/];
const IMMERSIVE = [/^\/ride\//, /^\/local-rentals(\/|$)/, /^\/trips\/[^/]+$/];

/** Phone bottom bar, left to right: Local Pickup & Drop · Hourly Rental · Outstation (the middle one) · Multicity · Airport Taxi.
    My trips is in the header. The selected service rises in its brand color. The list and the selected state come from
    ./serviceBar, which the booking form's selector on tablets and desktops reads too. */
const BAR = SERVICE_BAR;

/** The bar's outline as one SVG path: a rounded rectangle whose top line rises in a smooth bump around the selected
 *  service's ring. Small fillets join the straight line to the ring, so the line flows up and over the circle. Below the bar's
 *  top line the ring has no stroke, so the circle and the bar read as one shape. */
function barOutline(w: number, h: number, radius: number, ring: { cx: number; cy: number; r: number } | null): string {
  const s = 1; // half the stroke width: the line sits just inside the box
  const rad = Math.max(0, Math.min(radius - s, (h - 2 * s) / 2, (w - 2 * s) / 2));
  const L = s, T = s, R = w - s, B = h - s;
  const p = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const tlCorner = `A ${rad} ${rad} 0 0 1 ${p(L + rad, T)}`;
  const trCorner = `L ${p(R - rad, T)} A ${rad} ${rad} 0 0 1 ${p(R, T + rad)}`;
  let top = `${tlCorner} ${trCorner}`;
  if (ring && ring.r > ring.cy - T) {
    const f = 9; // fillet radius
    const dy = ring.cy - (T - f);
    const dx = Math.sqrt(Math.max(0, (ring.r + f) ** 2 - dy ** 2));
    const k = ring.r / (ring.r + f);
    const lx = ring.cx - dx, rx = ring.cx + dx;
    const pL = { x: ring.cx + (lx - ring.cx) * k, y: ring.cy + (T - f - ring.cy) * k };
    const pR = { x: ring.cx + (rx - ring.cx) * k, y: pL.y };
    const large = pL.y > ring.cy ? 1 : 0;
    // Clockwise tangent of the ring at a point (screen coordinates, y down), as a unit vector.
    const tan = (q: { x: number; y: number }) => ({ x: -(q.y - ring.cy) / ring.r, y: (q.x - ring.cx) / ring.r });
    // Near the bar's rounded ends there is no room for a fillet and a straight run: the bump then flows straight into that
    // end's curve with one smooth Bézier (vertical where it meets the side, tangent to the ring where it meets the circle).
    const mergeL = lx < L + rad + 2;
    const mergeR = rx > R - rad - 2;
    let left: string;
    if (mergeL) {
      const t = tan(pL);
      const len = Math.hypot(pL.x - L, pL.y - (T + rad)) * 0.45;
      left = `C ${p(L, T + rad - len)} ${p(pL.x - t.x * len, pL.y - t.y * len)} ${p(pL.x, pL.y)}`;
    } else {
      left = `${tlCorner} L ${p(lx, T)} A ${f} ${f} 0 0 0 ${p(pL.x, pL.y)}`;
    }
    let right: string;
    if (mergeR) {
      const t = tan(pR);
      const len = Math.hypot(R - pR.x, T + rad - pR.y) * 0.45;
      right = `C ${p(pR.x + t.x * len, pR.y + t.y * len)} ${p(R, T + rad - len)} ${p(R, T + rad)}`;
    } else {
      right = `A ${f} ${f} 0 0 0 ${p(rx, T)} ${trCorner}`;
    }
    top = `${left} A ${ring.r} ${ring.r} 0 ${large} 1 ${p(pR.x, pR.y)} ${right}`;
  }
  return `M ${p(L, T + rad)} ${top} L ${p(R, B - rad)} A ${rad} ${rad} 0 0 1 ${p(R - rad, B)} L ${p(L + rad, B)} A ${rad} ${rad} 0 0 1 ${p(L, B - rad)} Z`;
}

function BottomNav() {
  const location = useLocation();
  const onRentals = /^\/local-rentals(\/|$)/.test(location.pathname);
  const current = useActiveService();
  const t = useT();
  const navRef = useRef<HTMLElement>(null);
  const [outline, setOutline] = useState('');
  // The service under the finger: its icon zooms in. Held for a moment after release, so even a quick tap shows the zoom
  // before it springs back (phones often skip :active on a fast tap, and the tap navigates straight away).
  const [pressed, setPressed] = useState<BarId | null>(null);
  const pressTimer = useRef(0);
  const press = (id: BarId) => {
    window.clearTimeout(pressTimer.current);
    setPressed(id);
  };
  const release = () => {
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => setPressed(null), 380);
  };
  useEffect(() => () => window.clearTimeout(pressTimer.current), []);

  // Measure the bar and the selected ring, and redraw the outline whenever either moves (resize, selection, the lift animation).
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = nav.getBoundingClientRect();
        if (!box.width || !box.height) return setOutline('');
        const radius = parseFloat(getComputedStyle(nav).borderTopLeftRadius) || 0;
        const icon = nav.querySelector<HTMLElement>('.tabbar__link.is-active .tabbar__icon');
        let ring: { cx: number; cy: number; r: number } | null = null;
        if (icon) {
          const ib = icon.getBoundingClientRect();
          const inset = parseFloat(getComputedStyle(icon, '::before').top) || 0;
          ring = { cx: ib.left + ib.width / 2 - box.left, cy: ib.top + ib.height / 2 - box.top, r: ib.width / 2 - inset - 1 };
        }
        setOutline(barOutline(box.width, box.height, radius, ring));
      });
    };
    draw();
    const settle = window.setTimeout(draw, 350);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(draw) : null;
    ro?.observe(nav);
    nav.addEventListener('transitionend', draw);
    window.addEventListener('resize', draw);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      ro?.disconnect();
      nav.removeEventListener('transitionend', draw);
      window.removeEventListener('resize', draw);
    };
  }, [current]);

  return (
    <nav ref={navRef} className={`tabbar ${outline ? 'tabbar--outlined' : ''}`} aria-label={t('Services')}>
      {outline ? (
        <svg className="tabbar__outline" aria-hidden="true" focusable="false">
          <path d={outline} />
        </svg>
      ) : null}
      {BAR.map((s) => {
        const active = isBarActive(s.id, current);
        return (
          <Link key={s.id} to={s.to} replace={onRentals && s.to.startsWith('/local-rentals')} className={`tabbar__link tabbar__link--${s.id} ${s.wide ? 'tabbar__link--wide' : ''} ${active ? 'is-active' : ''} ${pressed === s.id ? 'is-pressed' : ''}`} aria-label={t(s.full)} aria-current={active ? 'page' : undefined} onPointerDown={() => press(s.id)} onPointerUp={release} onPointerCancel={release} onPointerLeave={release}>
            <span className="tabbar__icon">
              <img className="tabbar__img" src={s.image} alt="" width={s.size} height={s.size} draggable={false} />
            </span>
            <span className="tabbar__label">{t(s.label)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** One header button that opens two choices side by side: chat with the AI assistant, or call the 24/7 desk. */
function SupportMenu({ onAsk, phone = false }: { onAsk: () => void; phone?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const t = useT();

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e: MouseEvent | TouchEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', down);
    document.addEventListener('touchstart', down, { passive: true });
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('touchstart', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="support-menu" ref={root}>
      <button
        type="button"
        className={`support-menu__btn${phone ? ' hdr-btn hdr-btn--help' : ''}${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Help: ask NESAM or call us')}
        title={t('Help')}
        onClick={() => setOpen((o) => !o)}
      >
        {/* The same glossy icon and "we're online" dot at every size; desktops also show the word. */}
        <SupportChatIcon size={phone ? 32 : 30} />
        <i className="hdr-btn__live" aria-hidden="true" />
        {phone ? null : <span className="support-menu__label">{t('Help')}</span>}
      </button>
      {open ? (
        <div className="support-menu__panel" role="menu">
          <p className="support-menu__head" role="presentation">
            <strong>{t('Customer support')}</strong>
            <span>{t('Available 24/7')}</span>
          </p>
          <div className="support-menu__choices" role="none">
            <button
              type="button"
              role="menuitem"
              className="support-menu__item"
              onClick={() => {
                setOpen(false);
                onAsk();
              }}
            >
              <span className="support-menu__icon" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" focusable="false">
                  <path d="M10 3l2 6.2 6.2 2-6.2 2-2 6.2-2-6.2-6.2-2 6.2-2z" />
                  <path d="M19 2l.9 2.1L22 5l-2.1.9L19 8l-.9-2.1L16 5l2.1-.9z" />
                </svg>
              </span>
              <span className="support-menu__text">
                <strong>{t('Chat with NESAM')}</strong>
                <small>{t('Virtual assistant for instant answers')}</small>
              </span>
            </button>
            <a role="menuitem" className="support-menu__item support-menu__item--call" href={`tel:${SUPPORT.phone}`} onClick={() => setOpen(false)}>
              <span className="support-menu__icon" aria-hidden="true">
                <Icon name="phone" size={21} />
              </span>
              <span className="support-menu__text">
                <strong>{t('Call the support desk')}</strong>
                <small className="num">{SUPPORT.display}</small>
              </span>
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ProfileMenu() {
  const { profile } = useCustomerData();
  const { signOut, openLoginModal } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const t = useT();

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  if (!profile) {
    return (
      <Button
        variant="primary"
        size="sm"
        onClick={() => openLoginModal({ title: msg('Sign in to NESAM Cabs') })}
      >
        <BrandIcon name="profile" size={20} /> {t('Sign in')}
      </Button>
    );
  }

  const first = profile.name.split(' ')[0] || t('Account');
  return (
    <div className="menu" ref={root}>
      <button type="button" className="menu__trigger" aria-haspopup="menu" aria-expanded={open} aria-label={t('Account menu, {name}', { name: first })} title={profile.name} onClick={() => setOpen((o) => !o)}>
        <Avatar name={profile.name} photoUrl={profile.photoUrl} size={38} />
        <span className="menu__name">{first}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {open ? (
        <div className="menu__panel" role="menu">
          <div className="menu__who">
            <strong className="truncate">{profile.name}</strong>
            <span className="muted small">{formatPhone(profile.phone)}</span>
          </div>
          <Link role="menuitem" to="/account">
            <BrandIcon name="profile" size={22} /> {t('Account')}
          </Link>
          <Link role="menuitem" to="/account/places">
            <Icon name="saved-place" /> {t('Saved places')}
          </Link>
          <Link role="menuitem" to="/account/wallet">
            <Icon name="wallet" /> {t('My wallet')}
          </Link>
          <Link role="menuitem" to="/account/payments">
            <BrandIcon name="payments" size={22} /> {t('Payments')}
          </Link>
          <Link role="menuitem" to="/legal">
            <BrandIcon name="terms" size={22} /> {t('Terms & privacy')}
          </Link>
          <button role="menuitem" type="button" onClick={() => setConfirm(true)}>
            <BrandIcon name="logout" size={22} /> {t('Log out')}
          </button>
        </div>
      ) : null}
      {confirm ? (
        <Dialog
          title={t('Log out of NESAM Cabs?')}
          onClose={() => setConfirm(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(false)}>
                {t('Stay signed in')}
              </Button>
              <Button
                variant="primary"
                onClick={() =>
                  signOut().catch(() => {
                    setError(msg('We couldn’t log you out. Please try again.'));
                  })
                }
              >
                {t('Log out')}
              </Button>
            </>
          }
        >
          <p className="muted">{t('You’ll need to verify your mobile number again to sign back in.')}</p>
          {error ? <p className="field__error">{t(error)}</p> : null}
        </Dialog>
      ) : null}
    </div>
  );
}

/** The company as the registration papers (and the Meta business account) write it, with the street address, for the footer line. */
const FOOTER_COMPANY = { name: "Nesam Tours & Travels Private Limited", address: "77/B, Goundar Street, Koduvilarpatti, Theni, Tamil Nadu 625534" } as const;

function Footer() {
  const scrollToConsole = () => scrollToBookingForm();
  const t = useT();

  return (
    <footer className="footer">
      <div className="footer__inner">
        <div className="footer__cta">
          <div className="footer__cta-copy">
            <h3>{t('Ready to travel? Book your cab online in seconds.')}</h3>
            <p className="footer__cta-sub">
              {t('Verified drivers, upfront transparent fares, and air-conditioned cars across South India.')}
            </p>
          </div>
          <div className="footer__cta-actions">
            <Link to="/" className="btn btn--sun btn--lg" onClick={scrollToConsole}>
              {t('Book a Ride Now')} <Icon name="arrow-right" size={18} />
            </Link>
            <a href={`tel:${SUPPORT.phone}`} className="btn btn--ghost-light btn--lg">
              <Icon name="phone" size={18} /> {SUPPORT.display}
            </a>
          </div>
        </div>
        <div className="footer__grid">
          <div className="footer__brand">
            <Brand light />
            <p className="muted">
              {t('Tamil Nadu and South India’s trusted cab network for outstation one-way drops, round trips, airport transfers, and hourly rentals.')}
            </p>
          </div>
          <nav className="footer__col" aria-label={t('Services')}>
            <h2>{t('Services')}</h2>
            <ul>
              <li>
                <Link to="/services/one-way-drop-taxi">{t('One Way Drop Taxi')}</Link>
              </li>
              <li>
                <Link to="/services/outstation-round-trip">{t('Round Trips')}</Link>
              </li>
              <li>
                <Link to="/services/airport-taxi">{t('Airport Transfers')}</Link>
              </li>
              <li>
                <Link to="/services/local-rental">{t('Hourly City Rental')}</Link>
              </li>
              <li>
                <Link to="/services/pilgrimage-tours">{t('Temple & Pilgrimage Tours')}</Link>
              </li>
              <li>
                <Link to="/?service=multicity" onClick={scrollToConsole}>{t('Multicity Itineraries')}</Link>
              </li>
            </ul>
          </nav>
          <nav className="footer__col" aria-label={t('Popular routes')}>
            <h2>{t('Popular Routes')}</h2>
            <ul>
              {ALL_ROUTES.map((r) => (
                <li key={r.slug}>
                  <Link to={`/routes/${r.slug}`}>
                    {t('{from} to {to}', { from: r.origin, to: r.destination })}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <nav className="footer__col" aria-label={t('Support')}>
            <h2>{t('Support')}</h2>
            <ul>
              <li>
                <Link to="/support">{t('Help & Support')}</Link>
              </li>
              <li>
                <Link to="/offers">{t('Special Offers')}</Link>
              </li>
              <li>
                <a href={`tel:${SUPPORT.phone}`}>{t('Call {phone}', { phone: SUPPORT.display })}</a>
              </li>
            </ul>
          </nav>
          <nav className="footer__col" aria-label={t('Policies')}>
            <h2>{t('Policies')}</h2>
            <ul>
              <li>
                <Link to="/about">{t('About NESAM Cabs')}</Link>
              </li>
              <li>
                <Link to="/legal#terms">{t('Terms & Conditions')}</Link>
              </li>
              <li>
                <Link to="/legal#privacy">{t('Privacy & Location')}</Link>
              </li>
              <li>
                <Link to="/legal#cancellation">{t('Cancellation Policy')}</Link>
              </li>
              <li>
                <Link to="/legal#refund">{t('Refund Policy')}</Link>
              </li>
              <li>
                <Link to="/legal#payment">{t('Fare & Payment Policy')}</Link>
              </li>
              <li>
                <Link to="/legal#deletion">{t('Account & Data Deletion')}</Link>
              </li>
              <li>
                <Link to="/photo-credits">{t('Photo credits')}</Link>
              </li>
            </ul>
          </nav>
        </div>
        <p className="footer__company">
          <strong>Nesam Cabs</strong> is a brand of <strong>{FOOTER_COMPANY.name}</strong>
          <i aria-hidden="true" />{FOOTER_COMPANY.address}
          <i aria-hidden="true" />Phone: <a href={`tel:${SUPPORT.phone}`}>{SUPPORT.display}</a>
        </p>
        <div className="footer__legal">
          <span>© {new Date().getFullYear()} NESAM Cabs · {t('A Unit of {company}', { company: FOOTER_COMPANY.name })}</span>
          <span>{t('Cash or UPI to your driver · nothing is charged when you book')}</span>
        </div>
      </div>
    </footer>
  );
}

/**
 * Publishes how much of the viewport's bottom edge is covered (floating tab bar, sticky flow bar,
 * bottom sheet) as --dock-h, so toasts and other floating UI always clear it. Measured from the
 * elements themselves, so safe-area insets and responsive visibility are accounted for.
 */
function useDockInset() {
  useEffect(() => {
    const root = document.documentElement;
    const SELECTOR = '.tabbar, .flow-bar, .done-actions, .overlay > .dialog';
    let frame = 0;
    let watched = new Set<HTMLElement>();
    const resize = new ResizeObserver(() => schedule());
    const measure = () => {
      frame = 0;
      const vh = window.innerHeight;
      let covered = 0;
      const present = new Set(Array.from(document.querySelectorAll<HTMLElement>(SELECTOR)));
      for (const el of watched) if (!present.has(el)) resize.unobserve(el);
      for (const el of present) if (!watched.has(el)) resize.observe(el);
      watched = present;
      for (const el of present) {
        if (el.getClientRects().length === 0) continue;
        const r = el.getBoundingClientRect();
        // Only what touches the bottom edge matters; a near full-screen page covers everything, so ignore it.
        if (r.bottom < vh - 48 || r.top >= vh) continue;
        const height = vh - r.top;
        if (height < vh * 0.6) covered = Math.max(covered, height);
      }
      root.style.setProperty('--dock-h', `${Math.round(covered)}px`);
    };
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(measure);
    }
    const mutate = new MutationObserver(schedule);
    mutate.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      mutate.disconnect();
      resize.disconnect();
      watched.clear();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) window.cancelAnimationFrame(frame);
      root.style.removeProperty('--dock-h');
    };
  }, []);
}

export function Shell() {
  useDockInset();
  const { unreadCount, live } = useInbox();
  useBackToHome();
  const { profile } = useCustomerData();
  const { draft } = useBooking();
  const { openLoginModal } = useAuth();
  const { online, recovered } = useOnline();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const t = useT();
  // The menu closes whenever the page changes.
  useEffect(() => setMenuOpen(false), [location.pathname]);
  const isFlow = FLOW.some((re) => re.test(location.pathname));
  const isImmersive = IMMERSIVE.some((re) => re.test(location.pathname));
  // Local Rentals' full-screen map starts below the always-visible header (see .lr in localRentals.css).
  const isLanding = location.pathname === '/' || location.pathname === '/book';
  // The cab-selection and review steps are focused screens with their own Back / Continue bar: no site header (and no space
  // kept for it).
  const hideHeader = location.pathname === '/book/ride' || location.pathname === '/book/confirm';
  // The header is always on screen, on phones and tablets too (it takes its own space above the page).

  useEffect(() => {
    window.scrollTo({ top: 0 });
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className={`shell ${isLanding ? 'shell--scroll-header' : ''} ${isImmersive ? 'shell--immersive' : ''} ${isFlow ? '' : 'shell--dock'} ${hideHeader ? 'shell--no-header' : ''}`}>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        {t('Skip to content')}
      </a>
      <StyledNotice />
      {!online ? (
        <div className="net-banner" role="status">
          {t('You’re offline. Bookings and live updates resume when you reconnect.')}
        </div>
      ) : recovered ? (
        <div className="net-banner net-banner--ok" role="status">
          {t('Back online.')}
        </div>
      ) : null}

      {hideHeader ? null : (
        <header className={`topbar ${live ? 'topbar--notice' : ''}`}>
          <div className="topbar__inner">
            {/* The menu (side drawer) at every size: on phones it holds the account and secondary pages; on narrower
                desktops it also holds the links the header has no room for (Offers). */}
            <button type="button" className="menu-btn" aria-label={t('Open menu')} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
              <MenuIcon size={26} />
            </button>
            <Brand />
            <nav className="topnav" aria-label={t('Main')}>
              {TOP_NAV.map((n) => {
                const alerts = n.to === '/notifications';
                return (
                  <NavLink
                    key={n.to}
                    to={n.to}
                    aria-label={alerts && unreadCount > 0 ? t('{label}, {n} unread', { label: t(n.label), n: unreadCount }) : t(n.label)}
                    title={t(n.label)}
                    className={({ isActive }) =>
                      `topnav__link ${n.secondary ? 'topnav__link--secondary' : ''} ${alerts && unreadCount > 0 ? 'has-unread' : ''} ${isActive || (n.to === '/book' && location.pathname === '/') ? 'is-active' : ''}`
                    }
                  >
                    <span className="topnav__icon">
                      <TopNavIcon to={n.to} />
                      {alerts && unreadCount > 0 ? (
                        <em className="count" aria-hidden="true">
                          {unreadCount > 9 ? '9+' : unreadCount}
                        </em>
                      ) : null}
                    </span>
                    <span className="lbl-long">{t(n.label)}</span>
                    <span className="lbl-short">{t(n.short)}</span>
                  </NavLink>
                );
              })}
            </nav>
            <RideBanner />
            <div className="topbar__right">
              {/* Help: the same button and choices as on phones (Ask NESAM, Call us), with its label. */}
              <SupportMenu onAsk={() => setAiOpen(true)} />
              <ProfileMenu />
            </div>
            <div className="topbar__mobile">
              <SupportMenu phone onAsk={() => setAiOpen(true)} />
              <NavLink
                to="/trips"
                className={({ isActive }) => `icon-btn hdr-btn ${isActive ? 'is-active' : ''}`}
                aria-label={t('My trips')}
                title={t('My trips')}
              >
                <BookingIcon size={32} />
              </NavLink>
              {!profile ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => openLoginModal({ title: msg('Sign in to NESAM Cabs') })}
                >
                  {t('Sign in')}
                </Button>
              ) : (
                <>
                  <NavLink
                    to="/notifications"
                    className={({ isActive }) => `icon-btn icon-btn--badge hdr-btn ${unreadCount > 0 ? 'has-unread' : ''} ${isActive ? 'is-active' : ''}`}
                    aria-label={unreadCount > 0 ? t('{label}, {n} unread', { label: t('Notifications'), n: unreadCount }) : t('Notifications')}
                    title={t('Notifications')}
                  >
                    <BellRingIcon size={32} />
                    {unreadCount > 0 ? <em className="count" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</em> : null}
                  </NavLink>
                </>
              )}
            </div>
            <HeaderNotice />
          </div>
        </header>
      )}

      {/* The footer waits for the page: while a screen loads, only its placeholder shows. */}
      <Suspense
        fallback={
          <main id="main" tabIndex={-1} className="main">
            <PageLoader />
          </main>
        }
      >
        <main id="main" tabIndex={-1} className="main">
          <RouteErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </RouteErrorBoundary>
        </main>
        {!isImmersive ? <Footer /> : null}
      </Suspense>

      {!isFlow ? <BottomNav /> : null}
      {/* Asks for a rating after a completed trip; stays away from the choose-a-cab and review steps. */}
      <RatingPopup blocked={hideHeader} />
      <SideDrawer open={menuOpen} onClose={() => setMenuOpen(false)} brand={<Brand />} />
      {/* Support lives in the header (Ask AI / Call us): no floating buttons to cover fares or actions. */}
      <AiChatbot
        open={aiOpen}
        onOpenChange={setAiOpen}
        hideLauncher
        customer={profile ? { name: profile.name, phone: profile.phone, email: profile.email } : undefined}
        tripContext={{ pickup: draft.pickup?.name, drop: draft.drop?.name, service: draft.multicity ? 'Multicity' : draft.tripType }}
      />
    </div>
  );
}
export default Shell;
