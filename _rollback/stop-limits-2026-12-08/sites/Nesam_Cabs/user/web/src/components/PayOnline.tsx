// "Pay online" for a booking's balance (Razorpay: UPI, cards, net banking, wallets). Shown only when the office has online payment
// switched on and something is still owed. The amount comes from the server; the booking updates by itself once the server has
// verified the payment, so this only reports progress.
import { useEffect, useRef, useState } from 'react';
import type { TripRecord } from '@core/types';
import { useCustomerData } from '@core/context/CustomerData';
import { newWalletRequestId, payFromWallet } from '@core/services/walletService';
import { COMPANY_NAME } from '@core/config/constants';
import { createBookingPayment, getPaymentOptions, paymentErrorText, verifyBookingPayment } from '@core/services/paymentService';
import { formatINR } from '@core/utils/format';
import { Button, Notice } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { useAuth } from '@/state/Auth';
import { amountDue } from '@/lib/tripMoney';
import { brandColor, openCheckout } from '@/lib/razorpayCheckout';
import { msg, useT } from '@/i18n';
import './payOnline.css';

type Msg = { tone: 'info' | 'success' | 'error' | 'warning'; text: string } | null;

export function PayOnline({ trip, compact = false }: { trip: TripRecord; compact?: boolean }) {
  const { state } = useAuth();
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Msg>(null);
  const t = useT();
  const walletBalance = useCustomerData().profile?.walletBalance ?? 0;
  // Paying from the wallet takes two taps. The request id stays the same until the server answers, so a retry after a
  // dropped connection is never charged twice.
  const [asking, setAsking] = useState(false);
  const walletRequest = useRef('');
  useEffect(() => {
    let alive = true;
    void getPaymentOptions().then((o) => { if (alive) setOnline(o.online); });
    return () => { alive = false; };
  }, []);

  const due = amountDue(trip);
  const blocked = trip.status === 'Cancelled' || trip.status === 'Rejected';
  const fromWallet = Math.floor(Math.min(walletBalance, due) * 100) / 100;
  const walletUsable = fromWallet >= 1;
  if ((!online && !walletUsable) || due < 1 || blocked) return note?.tone === 'success' ? <Notice tone="success">{t(note.text)}</Notice> : null;

  const payWallet = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    if (!walletRequest.current) walletRequest.current = newWalletRequestId();
    try {
      const r = await payFromWallet(trip.id, walletRequest.current);
      walletRequest.current = '';
      setAsking(false);
      setNote({ tone: 'success', text: r.balanceDue > 0 ? t('{amount} paid from your wallet. Balance {balance}.', { amount: formatINR(r.paid), balance: formatINR(r.balanceDue) }) : t('{amount} paid from your wallet. Thank you!', { amount: formatINR(r.paid) }) });
    } catch (e) {
      setNote({ tone: 'error', text: e instanceof Error && e.message ? e.message : msg('The wallet payment did not go through. Please try again.') });
    } finally {
      setBusy(false);
    }
  };

  const profile = state.status === 'ready' || state.status === 'on-hold' ? state.profile : null;
  const pay = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const order = await createBookingPayment(trip.id);
      const result = await openCheckout(
        order,
        {
          name: COMPANY_NAME,
          description: `Booking ${trip.bookingId}`,
          color: brandColor(),
          prefill: { name: profile?.name || undefined, contact: profile?.phone || undefined, email: profile?.email || undefined },
        },
        (reason) => setNote({ tone: 'warning', text: `${t(reason)} ${t('You can try again in the payment window.')}` }),
      );
      if (result === 'dismissed') { setNote(null); return; }
      setNote({ tone: 'info', text: msg('Confirming your payment…') });
      const v = await verifyBookingPayment(trip.id, result);
      if (v.status === 'paid') {
        setNote({ tone: 'success', text: v.balanceDue && v.balanceDue > 0 ? `Payment received. Balance ${formatINR(v.balanceDue)}.` : msg('Payment received. Thank you!') });
      } else {
        setNote({ tone: 'info', text: v.message || msg('Your payment is being confirmed. It will show on the booking shortly.') });
      }
    } catch (e) {
      setNote({ tone: 'error', text: paymentErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`pay-online ${compact ? 'pay-online--compact' : ''}`}>
      {!walletUsable ? null : asking ? (
        <div className="pay-wallet pay-wallet--ask" role="group" aria-label={t('Pay from wallet')}>
          <span className="pay-wallet__question">{t('Pay {amount} from your wallet?', { amount: formatINR(fromWallet) })}</span>
          <button type="button" className="pay-wallet__no" disabled={busy} onClick={() => { setAsking(false); setNote(null); }}>{t('No')}</button>
          <button type="button" className="pay-wallet__yes" disabled={busy} onClick={() => void payWallet()}>{busy ? t('Paying…') : t('Yes, pay')}</button>
        </div>
      ) : (
        <button type="button" className="pay-wallet" disabled={busy} onClick={() => { setAsking(true); setNote(null); }}>
          <Icon name="wallet" size={17} />
          <span className="pay-wallet__label">{t('Pay from wallet')}<small className="num">{t('Balance {amount}', { amount: formatINR(walletBalance) })}</small></span>
          <strong className="num">{formatINR(fromWallet)}</strong>
        </button>
      )}
      {!online ? null : compact ? (
        <Button size="sm" loading={busy} onClick={() => void pay()} icon="wallet">
          {t('Pay {amount} online', { amount: formatINR(due) })}
        </Button>
      ) : (
        // The full button: a wallet badge, the words, and the amount on its own white ticket.
        <Button block className="pay-key" loading={busy} onClick={() => void pay()} aria-label={t('Pay {amount} online', { amount: formatINR(due) })}>
          {busy ? null : <span className="pay-key__badge" aria-hidden="true"><Icon name="wallet" size={18} /></span>}
          <span className="pay-key__label">{t('Pay online')}</span>
          <span className="pay-key__amount num">{formatINR(due)}</span>
        </Button>
      )}
      {compact || !online ? null : (
        <p className="pay-online__fine">
          <Icon name="shield-check" size={14} />
          <span>{t('UPI, cards, net banking and wallets · Secured by Razorpay')}</span>
        </p>
      )}
      {note ? <Notice tone={note.tone}>{t(note.text)}</Notice> : null}
    </div>
  );
}
