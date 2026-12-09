// My wallet: the balance, adding money through Razorpay, and every movement in and out. The balance and the history come
// from the server (core/services/walletService.ts); nothing here changes money by itself.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCustomerData } from '@core/context/CustomerData';
import { COMPANY_NAME } from '@core/config/constants';
import { paymentErrorText } from '@core/services/paymentService';
import { createWalletTopup, getWallet, topupAmountError, verifyWalletTopup, type Wallet, type WalletEntry } from '@core/services/walletService';
import { formatDateTime, formatINR } from '@core/utils/format';
import { Button, EmptyState, Notice, PageHead } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { WalletPocket } from '@/components/WalletPocket';
import { brandColor, openCheckout } from '@/lib/razorpayCheckout';
import { useSeo } from '@/lib/seo';
import { useAuth } from '@/state/Auth';
import { msg, useT } from '@/i18n';
import './wallet.css';

const QUICK = [200, 500, 1000, 2000];

type Note = { tone: 'info' | 'success' | 'error' | 'warning'; text: string } | null;

const KIND: Record<WalletEntry['type'], { icon: string; label: string }> = {
  topup: { icon: 'wallet', label: msg('Money added') },
  ride_payment: { icon: 'route', label: msg('Ride paid') },
  refund: { icon: 'receipt', label: msg('Refund received') },
};

export function WalletPage() {
  const t = useT();
  useSeo({ title: t('My wallet'), noindex: true });
  const { profile } = useCustomerData();
  const { openLoginModal } = useAuth();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState('500');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  const signedIn = !!profile;
  const load = useCallback(async () => {
    setFailed(false);
    try {
      setWallet(await getWallet());
    } catch {
      setFailed(true);
    }
  }, []);
  // The profile's copy of the balance is live: when it moves (webhook, office refund, a ride paid), read the history again.
  const liveBalance = profile?.walletBalance;
  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, liveBalance, load]);

  if (!profile) {
    return (
      <>
        <PageHead title={t('My wallet')} />
        <div className="page">
          <div className="card card--center">
            <EmptyState
              art="welcome"
              title={t('Sign in to open your wallet')}
              action={
                <Button variant="primary" onClick={() => openLoginModal({ title: msg('Sign in to open your wallet') })}>
                  {t('Sign in')}
                </Button>
              }
            >
              {t('Add money once and use it to pay for your rides.')}
            </EmptyState>
          </div>
        </div>
      </>
    );
  }

  const amount = Number(typed || 0);
  const wrong = wallet ? topupAmountError(amount, wallet) : '';
  const wrongText = !wallet || !typed ? ''
    : wrong === 'range' ? t('Enter an amount from {min} to {max}.', { min: formatINR(wallet.limits.min), max: formatINR(wallet.limits.max) })
      : wrong === 'full' ? t('Your wallet can hold up to {max}.', { max: formatINR(wallet.limits.maxBalance) })
        : '';

  const add = async () => {
    if (busy || !wallet || !typed || wrong) return;
    setBusy(true);
    setNote(null);
    try {
      const order = await createWalletTopup(amount);
      const result = await openCheckout(
        order,
        { name: COMPANY_NAME, description: 'Wallet top-up', color: brandColor(), prefill: { name: profile.name || undefined, contact: profile.phone || undefined, email: profile.email || undefined } },
        (reason) => setNote({ tone: 'warning', text: `${t(reason)} ${t('You can try again in the payment window.')}` }),
      );
      if (result === 'dismissed') { setNote(null); return; }
      setNote({ tone: 'info', text: msg('Confirming your payment…') });
      const v = await verifyWalletTopup(result);
      setNote(v.status === 'paid'
        ? { tone: 'success', text: t('{amount} added to your wallet.', { amount: formatINR(amount) }) }
        : { tone: 'info', text: v.message || msg('Your payment is being confirmed. Your wallet updates shortly.') });
      await load();
    } catch (e) {
      setNote({ tone: 'error', text: paymentErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title={t('My wallet')} />
      <div className="page wallet-page">
        <WalletPocket balance={wallet?.balance ?? profile.walletBalance} holder={profile.name} />

        {failed ? (
          <div className="wallet-box wallet-box--center">
            <p className="wallet-quiet">{t('We couldn’t open your wallet. Check your connection and try again.')}</p>
            <Button size="sm" variant="secondary" onClick={() => void load()}>{t('Try again')}</Button>
          </div>
        ) : !wallet ? (
          <p className="wallet-quiet wallet-quiet--center" role="status">{t('Loading…')}</p>
        ) : (
          <>
            {wallet.canAdd ? (
              <form className="wallet-box" onSubmit={(e) => { e.preventDefault(); void add(); }}>
                <h2 className="wallet-box__title">{t('Add money')}</h2>
                <div className="wallet-quick" role="group" aria-label={t('Quick amounts')}>
                  {QUICK.map((q) => (
                    <button key={q} type="button" className={`wallet-quick__chip num ${amount === q ? 'is-on' : ''}`} aria-pressed={amount === q} onClick={() => { setTyped(String(q)); setNote(null); }}>
                      {formatINR(q)}
                    </button>
                  ))}
                </div>
                <label className="wallet-amount">
                  <span aria-hidden="true">₹</span>
                  <input className="num" inputMode="numeric" autoComplete="off" aria-label={t('Amount to add')} aria-invalid={!!wrongText} value={typed} onChange={(e) => { setTyped(e.target.value.replace(/\D/g, '').slice(0, 6)); setNote(null); }} />
                </label>
                {wrongText ? <p className="wallet-wrong" role="alert">{wrongText}</p> : null}
                <Button type="submit" variant="primary" block className="wallet-add" loading={busy} disabled={!typed || !!wrong}>
                  {typed && !wrong ? t('Add {amount}', { amount: formatINR(amount) }) : t('Add money')}
                </Button>
                <p className="wallet-fine">
                  <Icon name="shield-check" size={14} />
                  <span>{t('UPI, cards, net banking and wallets · Secured by Razorpay')}</span>
                </p>
              </form>
            ) : (
              <p className="wallet-quiet wallet-quiet--center">{t('Adding money is not available right now. Your balance can still be used.')}</p>
            )}
            {note ? <Notice tone={note.tone}>{t(note.text)}</Notice> : null}

            <section className="wallet-box wallet-box--list" aria-label={t('Wallet history')}>
              <h2 className="wallet-box__title">{t('Wallet history')}</h2>
              {wallet.entries.length === 0 ? (
                <p className="wallet-quiet">{t('Money you add, rides you pay and refunds will be listed here.')}</p>
              ) : (
                <ul className="wallet-rows">
                  {wallet.entries.map((e) => {
                    const kind = KIND[e.type] ?? KIND.topup;
                    const line = (
                      <>
                        <span className={`wallet-row__icon wallet-row__icon--${e.direction}`} aria-hidden="true"><Icon name={kind.icon} size={17} /></span>
                        <span className="wallet-row__text">
                          <strong>{t(kind.label)}</strong>
                          <small>{[e.bookingCode, e.at ? formatDateTime(new Date(e.at)) : ''].filter(Boolean).join(' · ')}</small>
                        </span>
                        <span className="wallet-row__money">
                          <strong className={`num wallet-row__amount--${e.direction}`}>{e.direction === 'credit' ? '+' : '−'}{formatINR(e.amount)}</strong>
                          <small className="num">{t('Balance {amount}', { amount: formatINR(e.balanceAfter) })}</small>
                        </span>
                      </>
                    );
                    return (
                      <li key={e.id}>
                        {e.bookingId ? <Link className="wallet-row" to={`/trips/${e.bookingId}`}>{line}</Link> : <div className="wallet-row">{line}</div>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
        <p className="wallet-fine wallet-fine--rule">{t('Wallet money is for paying your rides. It cannot be taken out as cash or sent to a bank.')}</p>
      </div>
    </>
  );
}
