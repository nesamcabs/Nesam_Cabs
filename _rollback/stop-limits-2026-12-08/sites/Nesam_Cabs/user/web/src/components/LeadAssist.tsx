// Customer Leads on the website, two small jobs that never stand in the way of booking:
//   1. reports the booking steps (lib/leadTracker.ts) to the server, a few at a time, when the office has switched it on;
//   2. shows the optional "Need help booking?" card, when the office has switched it on and the visitor has been stuck.
// Off by default: until the server says otherwise this renders nothing and sends nothing. Any failure is ignored.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { SUPPORT } from '@core/config/constants';
import { callFunction } from '@core/services/callables';
import { useBooking } from '@/state/Booking';
import { useAuth } from '@/state/Auth';
import { useLanguage, useT, msg } from '@/i18n';
import {
  LEAD_BRAND, LEAD_BRAND_NAME, assistDue, consentLine, dropSession, eventId, eventsBetween, mobileOf, readConfig, readPrompts, readSession,
  saveConfig, savePrompts, saveSession, stageOfPath, type LeadClientConfig, type Snap,
} from '@/lib/leadTracker';

const SEND_DELAY_MS = 3000;
const PING_EVERY_MS = 120_000;
const MAX_PINGS = 20;
const QUEUE_CAP = 40;
const dialogOpen = () => typeof document !== 'undefined' && !!document.querySelector('[role="dialog"][aria-modal="true"]');

interface Session { id: string; key: string }
interface Queued { id: string; t: string }
type Trip = { tripType: string; pickup: string; drop: string; pickupAt: string; categoryId: string; categoryName: string };

export function LeadAssist() {
  const { state: auth, isLoginModalOpen } = useAuth();
  const { draft, serverQuote, categories } = useBooking();
  const { pathname } = useLocation();
  const lang = useLanguage();
  const t = useT();

  const [config, setConfig] = useState<LeadClientConfig | null>(() => readConfig());
  const [card, setCard] = useState<'closed' | 'help' | 'menu' | 'callback' | 'done'>('closed');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [problem, setProblem] = useState('');
  const [sending, setSending] = useState(false);

  const signedIn = auth.status === 'ready';
  const signedOut = auth.status === 'signed-out';
  const stage = stageOfPath(pathname);
  const tracking = !!config?.enabled && ((signedIn && config.trackSignedIn) || (signedOut && config.trackGuest));

  const session = useRef<Session | null>(readSession());
  const queue = useRef<Queued[]>([]);
  const timer = useRef<number>(0);
  const busy = useRef(false);
  const off = useRef(false);
  const prev = useRef<Snap | null>(null);
  const errors = useRef(0);
  const pings = useRef(0);
  const lastInput = useRef(Date.now());
  const hadUser = useRef(false);
  const latestTrip = useRef<Trip>({ tripType: '', pickup: '', drop: '', pickupAt: '', categoryId: '', categoryName: '' });

  // What the office has switched on, asked once per five minutes per tab.
  useEffect(() => {
    if (readConfig()) return undefined;
    let live = true;
    callFunction<{ brand: string }, LeadClientConfig>('getLeadClientConfig', { brand: LEAD_BRAND })
      .then((c) => { saveConfig(c); if (live) setConfig(c); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);

  const tripNow = (): Trip => {
    const category = categories.find((c) => c.id === draft.categoryId);
    return {
      tripType: draft.multicity ? 'Multicity' : draft.tripType,
      pickup: draft.pickup?.name ?? '',
      drop: draft.drop?.name ?? '',
      pickupAt: draft.scheduleByRider && draft.scheduledAt ? draft.scheduledAt.toISOString() : '',
      categoryId: stage === 'choose' || stage === 'review' ? draft.categoryId : '',
      categoryName: (stage === 'choose' || stage === 'review') && category ? category.name : '',
    };
  };
  latestTrip.current = tripNow();

  const send = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (busy.current || off.current || !queue.current.length) return;
    const batch = queue.current.slice(0, 20);
    busy.current = true;
    try {
      const res = await callFunction<unknown, { enabled: boolean; sessionId?: string; sessionKey?: string }>('recordLeadActivity', {
        brand: LEAD_BRAND, events: batch, trip: latestTrip.current,
        ...(session.current ? { sessionId: session.current.id, sessionKey: session.current.key } : {}),
      });
      if (!res.enabled) { off.current = true; queue.current = []; return; }
      queue.current = queue.current.filter((e) => !batch.includes(e));
      if (res.sessionId) {
        // A new key arrives only for a new visit; an old visit keeps its own.
        const next = { id: res.sessionId, key: res.sessionKey ?? session.current?.key ?? '' };
        if (next.key) { session.current = next; saveSession(next); }
      }
    } catch {
      /* the steps stay queued and go with the next batch */
    } finally {
      busy.current = false;
    }
  }, []);

  const emit = useCallback((types: string[], now = false) => {
    if (!types.length) return;
    queue.current = [...queue.current, ...types.map((type) => ({ id: eventId(type), t: type }))].slice(-QUEUE_CAP);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void send(), now ? 0 : SEND_DELAY_MS);
  }, [send]);

  // Watch the booking state; every change that means a step is reported once.
  const snap: Snap = {
    stage, tripType: draft.multicity ? 'Multicity' : draft.tripType, pickup: draft.pickup?.name ?? '', drop: draft.drop?.name ?? '',
    scheduled: draft.scheduleByRider && draft.scheduledAt ? draft.scheduledAt.toISOString() : '', categoryId: draft.categoryId,
    loginOpen: isLoginModalOpen, quoteStarted: serverQuote.status !== 'idle', quoteError: serverQuote.status === 'error', signedIn,
  };
  const snapKey = JSON.stringify(snap);
  useEffect(() => {
    if (!tracking) { prev.current = snap; return; }
    const events = eventsBetween(prev.current, snap);
    prev.current = snap;
    if (events.includes('validation_error')) errors.current += 1;
    emit(events, events.includes('ping'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapKey, tracking]);

  // Signing out ends this visit's link with the account: the next visitor on this screen starts a new one.
  useEffect(() => {
    if (signedIn) hadUser.current = true;
    else if (signedOut && hadUser.current) { hadUser.current = false; session.current = null; dropSession(); }
  }, [signedIn, signedOut]);

  // A visit that is still going is said to be: only while the page is in front and the person used it in the last two minutes.
  useEffect(() => {
    if (!tracking) return undefined;
    const touch = () => { lastInput.current = Date.now(); };
    for (const e of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(e, touch, { passive: true });
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || stage === 'other' || pings.current >= MAX_PINGS) return;
      if (Date.now() - lastInput.current < PING_EVERY_MS) { pings.current += 1; emit(['ping'], true); }
    }, PING_EVERY_MS);
    const onHide = () => { if (document.visibilityState === 'hidden') void send(); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      for (const e of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(e, touch);
      document.removeEventListener('visibilitychange', onHide);
      window.clearInterval(id);
    };
  }, [tracking, stage, emit, send]);

  // The help card: checked every few seconds, never over a dialog, never outside booking.
  const assist = config?.enabled ? config.assistance : null;
  useEffect(() => {
    if (!assist || card !== 'closed' || stage === 'other') return undefined;
    const id = window.setInterval(() => {
      const show = assistDue({
        assist, started: !!(draft.pickup || draft.drop), idleSeconds: (Date.now() - lastInput.current) / 1000, errors: errors.current,
        prompts: readPrompts(), now: Date.now(), blocked: isLoginModalOpen || dialogOpen() || document.visibilityState !== 'visible',
      });
      if (!show) return;
      const p = readPrompts();
      savePrompts({ count: p.count + 1, lastAt: Date.now() });
      setCard('help');
      if (tracking) emit(['assistance_shown']);
    }, 5000);
    return () => window.clearInterval(id);
  }, [assist, card, stage, draft.pickup, draft.drop, isLoginModalOpen, tracking, emit]);

  useEffect(() => { if (stage === 'other') setCard('closed'); }, [stage]);

  const close = (type: 'assistance_dismissed' | 'continue_booking') => {
    setCard('closed');
    if (tracking) emit([type]);
  };

  const submit = async () => {
    const mobile = mobileOf(phone);
    if (!mobile) return setProblem(t('Enter a valid 10-digit mobile number.'));
    if (!agreed) return setProblem(t('Please tick the box so that we may call you.'));
    setSending(true);
    setProblem('');
    try {
      await callFunction('requestLeadCallback', {
        brand: LEAD_BRAND, phone: mobile, name: name.trim(), consent: true, lang, trip: latestTrip.current,
        ...(session.current ? { sessionId: session.current.id, sessionKey: session.current.key } : {}),
      });
      setCard('done');
    } catch (e) {
      setProblem(e instanceof Error && e.message ? e.message : t('We could not send your request. Please call us.'));
    } finally {
      setSending(false);
    }
  };

  if (!assist || card === 'closed' || stage === 'other') return null;
  const heading = lang === 'ta' ? assist.messageTa || assist.messageEn : assist.messageEn;

  // First the small ringing phone with its label; a tap opens the callback form (or the help choices when callbacks are off).
  if (card === 'help') {
    return (
      <aside className="lead-assist lead-assist--fab" role="complementary" aria-label={heading} data-brand={LEAD_BRAND}>
        <button type="button" className="lead-assist__fab" aria-label={assist.callback ? t('Request Callback') : heading} onClick={() => setCard(assist.callback ? 'callback' : 'menu')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>
        </button>
        <div className="lead-assist__say">
          <b>{heading}</b>
          <span>{assist.callback ? t('Tap, we will call you') : t('Tap for help')}</span>
          <button type="button" className="lead-assist__sayx" aria-label={t('Close')} onClick={() => close('assistance_dismissed')}>×</button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="lead-assist" role="complementary" aria-label={heading} data-brand={LEAD_BRAND}>
      <button type="button" className="lead-assist__x" aria-label={t('Close')} onClick={() => close('assistance_dismissed')}>×</button>
      {card === 'menu' ? (
        <>
          <h2 className="lead-assist__title">{heading}</h2>
          <div className="lead-assist__actions">
            <a className="lead-assist__btn" href={`tel:${SUPPORT.phone}`}>{t('Call us')}</a>
            <a className="lead-assist__btn" href={`https://wa.me/${SUPPORT.whatsapp}`} target="_blank" rel="noreferrer">WhatsApp</a>
            <button type="button" className="lead-assist__btn" onClick={() => close('continue_booking')}>{t('Continue Booking')}</button>
            <button type="button" className="lead-assist__link" onClick={() => close('assistance_dismissed')}>{t('Dismiss')}</button>
          </div>
        </>
      ) : null}
      {card === 'callback' ? (
        <form className="lead-assist__form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <h2 className="lead-assist__title">{t('Request Callback')}</h2>
          {!signedIn ? <input type="text" autoComplete="name" maxLength={80} placeholder={t('Your name (optional)')} aria-label={t('Your name (optional)')} value={name} onChange={(e) => setName(e.target.value)} /> : null}
          <input type="tel" inputMode="numeric" autoComplete="tel" maxLength={16} placeholder={t('Mobile number')} aria-label={t('Mobile number')} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <label className="lead-assist__consent">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{consentLine(lang)}</span>
          </label>
          {problem ? <p className="lead-assist__error" role="alert">{problem}</p> : null}
          <button type="submit" className="lead-assist__primary" disabled={sending}>{sending ? t('Sending…') : t('Request Callback')}</button>
          <div className="lead-assist__two">
            <a className="lead-assist__btn" href={`tel:${SUPPORT.phone}`}>{t('Call us')}</a>
            <a className="lead-assist__btn" href={`https://wa.me/${SUPPORT.whatsapp}`} target="_blank" rel="noreferrer">WhatsApp</a>
          </div>
          <button type="button" className="lead-assist__link" onClick={() => close('continue_booking')}>{t('Continue Booking')}</button>
        </form>
      ) : null}
      {card === 'done' ? (
        <>
          <h2 className="lead-assist__title">{t('We have your request. Our team will call you.')}</h2>
          <button type="button" className="lead-assist__primary" onClick={() => setCard('closed')}>{t('Continue Booking')}</button>
        </>
      ) : null}
    </aside>
  );
}

// Marked for the Tamil check: shown above through t().
msg('Enter a valid 10-digit mobile number.');
msg('Please tick the box so that we may call you.');
msg('We could not send your request. Please call us.');
msg('Your name (optional)');
msg('Mobile number');
msg('Call us');
msg('Tap, we will call you');
msg('Tap for help');
msg('Continue Booking');
msg('Request Callback');
msg('We have your request. Our team will call you.');
