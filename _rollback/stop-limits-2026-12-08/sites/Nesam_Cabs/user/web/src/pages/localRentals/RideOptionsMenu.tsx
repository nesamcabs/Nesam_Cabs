// The small box to the left of "Ride now" / "Schedule": tap it and it drops down two short lists, how the rider pays
// (Nesam wallet or cash). "Booking for" (self, or someone else with that person's name and mobile number) is the
// separate BookingForSwitch below, always in view. Both only collect choices; LocalRentalsPage sends them with the booking.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icon';
import { formatINR, isValidIndianMobile } from '@core/utils/format';
import { useT } from '@/i18n';

export type PayWith = 'wallet' | 'cash';

export interface RideOptions {
  payWith: PayWith;
  forOther: boolean;
  passengerName: string;
  passengerMobile: string;
}

/** NESAM's own pay marks: a rupee note with a red coin (cash) and a wallet with a red clasp (Nesam wallet). The note sways a little. */
function PayMark({ kind, size = 20 }: { kind: 'cash' | 'wallet'; size?: number }) {
  return kind === 'cash' ? (
    <svg className="lr-paymark lr-paymark--cash" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <rect x="2.2" y="5.6" width="19.6" height="12.8" rx="2.6" fill="#fff" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5.2 8.4h1.6M17.2 15.6h1.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="12" cy="12" r="4.1" fill="currentColor" />
      <path d="M10.2 10.5h3.6M10.2 12h3.6M10.4 10.5c1.9 0 1.9 2.6 0 2.6l2.2 1.9" stroke="#fff" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg className="lr-paymark lr-paymark--wallet" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M5.2 6.2 16.4 3.8a1.6 1.6 0 0 1 1.9 1.6v1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="2.6" y="6.4" width="18.8" height="13.6" rx="3" fill="#fff" stroke="currentColor" strokeWidth="1.6" />
      <path d="M21.4 11.2h-4.2a2.1 2.1 0 0 0 0 4.2h4.2" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="17.7" cy="13.3" r="1" fill="#fff" />
    </svg>
  );
}

export function RideOptionsMenu({ value, onChange, walletBalance, disabled }: { value: RideOptions; onChange: (next: RideOptions) => void; walletBalance: number; disabled?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The list is drawn on the page itself (inside the sheet it would be clipped) and opens downwards from the box,
  // over whatever is below it (the ride list, the Book ride bar).
  const [at, setAt] = useState<{ left: number; top: number; maxH: number; arrow: number } | null>(null);
  const walletUsable = walletBalance >= 1;
  const set = (patch: Partial<RideOptions>) => onChange({ ...value, ...patch });

  // Closes on a tap elsewhere and on Escape.
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: Event) => { const n = e.target as Node; if (box.current && !box.current.contains(n) && !panel.current?.contains(n)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(256, window.innerWidth - 32);
      const left = Math.max(16, Math.min(r.left, window.innerWidth - w - 16));
      // The little arrow under the bubble points at the middle of the ₹ box.
      setAt({ left, top: Math.round(r.bottom + 10), maxH: Math.max(120, Math.round(window.innerHeight - r.bottom - 24)), arrow: Math.round(Math.max(18, Math.min(w - 18, r.left + r.width / 2 - left))) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);

  const wallet = value.payWith === 'wallet';
  return (
    <div className="lr-opts" ref={box}>
      <button type="button" className={`lr-opts__btn${open ? ' is-open' : ''}`} aria-haspopup="true" aria-expanded={open} disabled={disabled}
        aria-label={t('Payment and booking options')} onClick={() => setOpen((o) => !o)}>
        <span className="lr-opts__face" aria-hidden="true"><PayMark kind={wallet ? 'wallet' : 'cash'} size={20} /></span>
        <Icon name="chevron-down" size={13} className="lr-opts__chev" aria-hidden="true" />
      </button>
      {open && at ? createPortal(
        <div ref={panel} className="lr-opts__panel" style={{ left: at.left, top: at.top, maxHeight: at.maxH }} role="group" aria-label={t('Payment and booking options')}>
          {/* A small receipt-style list: one row per way to pay, a radio mark on the right, the picked row washed in light red. */}
          <p className="lr-pay__head">{t('Pay with')}</p>
          <div className="lr-pay" role="radiogroup" aria-label={t('Pay with')}>
            <button type="button" role="radio" aria-checked={!wallet} className={`lr-pay__row${!wallet ? ' is-on' : ''}`} onClick={() => { set({ payWith: 'cash' }); setOpen(false); }}>
              <span className="lr-pay__ico" aria-hidden="true"><PayMark kind="cash" size={20} /></span>
              <span className="lr-pay__txt"><strong>{t('Cash')}</strong><small>{t('Pay your driver at the end of the trip')}</small></span>
              <i className="lr-pay__radio" aria-hidden="true" />
            </button>
            <button type="button" role="radio" aria-checked={wallet} disabled={!walletUsable} className={`lr-pay__row${wallet ? ' is-on' : ''}`} onClick={() => { set({ payWith: 'wallet' }); setOpen(false); }}>
              <span className="lr-pay__ico" aria-hidden="true"><PayMark kind="wallet" size={20} /></span>
              <span className="lr-pay__txt"><strong>{t('Nesam wallet')}</strong><small className="num">{walletUsable ? t('Balance {amount}', { amount: formatINR(walletBalance) }) : t('Wallet is empty')}</small></span>
              <i className="lr-pay__radio" aria-hidden="true" />
            </button>
          </div>
          <i className="lr-opts__arrow" style={{ left: at.arrow }} aria-hidden="true" />
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

/** "Booking for": Self or Someone else, always in view above Ride now / Schedule. Someone else asks for that person's name and mobile number. */
export function BookingForSwitch({ value, onChange, disabled }: { value: RideOptions; onChange: (next: RideOptions) => void; disabled?: boolean }) {
  const t = useT();
  const set = (patch: Partial<RideOptions>) => onChange({ ...value, ...patch });
  // OK folds the two fields away into one line (name and number, with Edit); choosing Self clears it again.
  const [done, setDone] = useState(false);
  const ready = value.passengerName.trim().length > 0 && isValidIndianMobile(value.passengerMobile);
  useEffect(() => { if (!value.forOther) setDone(false); }, [value.forOther]);
  const confirm = () => { if (ready) { (document.activeElement as HTMLElement | null)?.blur?.(); setDone(true); } };
  return (
    <div className="lr-for">
      {/* One slim line: the question at the left, two small choice chips at the right (a red dot marks the one picked). */}
      <div className="lr-for__bar">
        <span className="lr-for__label" id="lr-for-label">{t('Booking for')}</span>
        <div className="lr-for__chips" role="radiogroup" aria-labelledby="lr-for-label">
          <button type="button" role="radio" aria-checked={!value.forOther} disabled={disabled} className={`lr-for__chip${!value.forOther ? ' is-on' : ''}`} onClick={() => set({ forOther: false })}>
            <i aria-hidden="true" />{t('Self')}
          </button>
          <button type="button" role="radio" aria-checked={value.forOther} disabled={disabled} className={`lr-for__chip${value.forOther ? ' is-on' : ''}`} onClick={() => set({ forOther: true })}>
            <i aria-hidden="true" />{t('Someone else')}
          </button>
        </div>
      </div>
      {value.forOther && done && ready ? (
        <div className="lr-who-sum">
          <span className="lr-who__icon" aria-hidden="true"><Icon name="user" size={17} /></span>
          <span className="lr-who-sum__text">
            <strong>{value.passengerName.trim()}</strong>
            <small className="num">+91 {value.passengerMobile}</small>
          </span>
          <button type="button" className="lr-who-sum__edit" disabled={disabled} onClick={() => setDone(false)}>{t('Edit')}</button>
        </div>
      ) : value.forOther ? (
        // The same two lines as the passenger details on the review page: an outlined icon on a dashed route, the label over the value.
        <div className="lr-who">
          <div className="lr-who__row">
            <span className="lr-who__icon" aria-hidden="true"><Icon name="user" size={17} /></span>
            <div className="lr-who__body">
              <label htmlFor="lr-who-name">{t('Passenger name')}</label>
              <input id="lr-who-name" type="text" autoComplete="off" maxLength={60} placeholder={t('Full name')} value={value.passengerName} disabled={disabled}
                onChange={(e) => set({ passengerName: e.target.value })} />
            </div>
          </div>
          <div className="lr-who__row">
            <span className="lr-who__icon" aria-hidden="true"><Icon name="phone" size={17} /></span>
            <div className="lr-who__body">
              <label htmlFor="lr-who-mobile">{t('Passenger mobile number')}</label>
              <div className="lr-who__pax">
                <span className="lr-who__code" aria-hidden="true">+91</span>
                <input id="lr-who-mobile" type="tel" inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={10} placeholder="9876543210" value={value.passengerMobile} disabled={disabled}
                  onChange={(e) => set({ passengerMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirm(); } }} />
              </div>
            </div>
            <button type="button" className="lr-who__ok" disabled={disabled || !ready} onClick={confirm}>{t('OK')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
