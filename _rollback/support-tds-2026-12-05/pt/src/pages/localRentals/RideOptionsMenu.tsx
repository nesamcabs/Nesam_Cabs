// The small box to the left of "Ride now" / "Schedule": tap it and it drops down how the rider pays (wallet or cash).
// It only collects the choice; LocalRentalsPage pays from the wallet once the booking exists.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/Icon';
import { formatINR } from '@core/utils/format';
import { useT } from '@/i18n';

export type PayWith = 'wallet' | 'cash';

/** The pay marks: a rupee note with a coin (cash) and a wallet with a clasp, in the brand colour. The note sways a little. */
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

export function RideOptionsMenu({ value, onChange, walletBalance, disabled }: { value: PayWith; onChange: (next: PayWith) => void; walletBalance: number; disabled?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The list is drawn on the page itself (inside the sheet it would be clipped) and opens downwards from the box,
  // over whatever is below it (the ride list, the Book ride bar).
  const [at, setAt] = useState<{ left: number; top: number; maxH: number; arrow: number } | null>(null);
  const walletUsable = walletBalance >= 1;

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

  const wallet = value === 'wallet';
  return (
    <div className="lr-opts" ref={box}>
      <button type="button" className={`lr-opts__btn${open ? ' is-open' : ''}`} aria-haspopup="true" aria-expanded={open} disabled={disabled}
        aria-label={t('Payment options')} onClick={() => setOpen((o) => !o)}>
        <span className="lr-opts__face" aria-hidden="true"><PayMark kind={wallet ? 'wallet' : 'cash'} size={20} /></span>
        <Icon name="chevron-down" size={13} className="lr-opts__chev" aria-hidden="true" />
      </button>
      {open && at ? createPortal(
        <div ref={panel} className="lr-opts__panel" style={{ left: at.left, top: at.top, maxHeight: at.maxH }} role="group" aria-label={t('Payment options')}>
          {/* A small receipt-style list: one row per way to pay, a radio mark on the right, the picked row washed in the light brand colour. */}
          <p className="lr-pay__head">{t('Pay with')}</p>
          <div className="lr-pay" role="radiogroup" aria-label={t('Pay with')}>
            <button type="button" role="radio" aria-checked={!wallet} className={`lr-pay__row${!wallet ? ' is-on' : ''}`} onClick={() => { onChange('cash'); setOpen(false); }}>
              <span className="lr-pay__ico" aria-hidden="true"><PayMark kind="cash" size={20} /></span>
              <span className="lr-pay__txt"><strong>{t('Cash')}</strong><small>{t('Pay your driver at the end of the trip')}</small></span>
              <i className="lr-pay__radio" aria-hidden="true" />
            </button>
            <button type="button" role="radio" aria-checked={wallet} disabled={!walletUsable} className={`lr-pay__row${wallet ? ' is-on' : ''}`} onClick={() => { onChange('wallet'); setOpen(false); }}>
              <span className="lr-pay__ico" aria-hidden="true"><PayMark kind="wallet" size={20} /></span>
              <span className="lr-pay__txt"><strong>{t('My wallet')}</strong><small className="num">{walletUsable ? t('Balance {amount}', { amount: formatINR(walletBalance) }) : t('Wallet is empty')}</small></span>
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
