import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ConfirmationResult } from 'firebase/auth';
import { isValidIndianMobile, formatPhone, isValidEmail, isValidName } from '@core/utils/format';
import { registerCustomerProfile } from '@core/services/userService';
import { describeError } from '@core/utils/retry';
import { SUPPORT } from '@core/config/constants';
import { Button, Dialog, Notice, TextField } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { confirmOtpCode, describePhoneAuthError, sendOtpToPhone } from '@/lib/authService';
import { useAuth } from '@/state/Auth';
import { useOnline } from '@/lib/hooks';
import { CountryCodeSelect } from '@/components/CountryCodeSelect';
import { OtpInput, OTP_LENGTH } from '@/components/OtpInput';
import { msg, richText, useT } from '@/i18n';

const RESEND_SECONDS = 30;
const INTRO_SRC = '/nesam/logo-intro.png';
/** How long the white logo screen stays before the sign-in box opens (the CSS animation is timed to match: lights up, holds, fades). */
const INTRO_MS = 2300;

/** A white screen with the big NESAM Cabs logo, lit left to right like a headlight, shown just before the sign-in box. Tap to skip. */
function LoginIntro({ onDone }: { onDone: () => void }) {
  return (
    <div className="lg-intro" role="img" aria-label="NESAM Cabs" onClick={onDone}>
      <span className="lg-intro__logo">
        <img className="lg-intro__ghost" src={INTRO_SRC} alt="" width={1000} height={249} />
        <img className="lg-intro__lit" src={INTRO_SRC} alt="" width={1000} height={249} />
        <i className="lg-intro__beam" aria-hidden="true" />
      </span>
    </div>
  );
}

/** "By continuing you agree to …", with the two policies as links (translated whole: Tamil puts the verb last). */
export function Agreement({ className = 'login-modal__agree' }: { className?: string }) {
  const t = useT();
  return (
    <p className={className}>
      {richText(t('By continuing you agree to NESAM Cabs’s {terms} and {privacy}.'), {
        terms: (
          <Link key="terms" to="/legal#terms" target="_blank" rel="noopener">
            {t('Terms & Conditions')}
            <span className="sr-only"> {t('(opens in a new tab)')}</span>
          </Link>
        ),
        privacy: (
          <Link key="privacy" to="/legal#privacy" target="_blank" rel="noopener">
            {t('Privacy & Location Policy')}
            <span className="sr-only"> {t('(opens in a new tab)')}</span>
          </Link>
        ),
      })}
    </p>
  );
}

/** The NESAM Cabs logo above a short road, with a cab running along it. */
function SignInBrand() {
  return (
    <span className="lg-brand" aria-hidden="true">
      <img src="/nesam/logo-line.png" alt="" width={124} height={30} />
    </span>
  );
}

export function LoginModal() {
  const { isLoginModalOpen, closeLoginModal, loginModalOptions, state } = useAuth();
  const { online } = useOnline();
  const t = useT();

  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [mobile, setMobile] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [cooldown, setCooldown] = useState(0);
  // The logo screen comes first each time the sign-in opens; the box itself shows once it is done (or tapped).
  const [introDone, setIntroDone] = useState(false);

  // Profile setup fields when newly registered
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileTouched, setProfileTouched] = useState(false);

  // Reset local state when modal opens
  useEffect(() => {
    if (isLoginModalOpen) {
      setStep('phone');
      setOtp('');
      setError('');
      setSending(false);
      setVerifying(false);
      setConfirmation(null);
      setCooldown(0);
      setName('');
      setEmail('');
      setProfileTouched(false);
    }
  }, [isLoginModalOpen]);

  // Resend cooldown timer
  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  // Load the big logo ahead of time so the logo screen never opens empty.
  useEffect(() => {
    const img = new Image();
    img.src = INTRO_SRC;
  }, []);

  useEffect(() => {
    if (!isLoginModalOpen) {
      setIntroDone(false);
      return undefined;
    }
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const id = window.setTimeout(() => setIntroDone(true), still ? 900 : INTRO_MS);
    return () => window.clearTimeout(id);
  }, [isLoginModalOpen]);

  if (!isLoginModalOpen) return null;
  if (!introDone) return <LoginIntro onDone={() => setIntroDone(true)} />;

  const sendOtp = async () => {
    if (sending) return;
    if (mobile.length < 6 || mobile.length > 14) return setError(msg('Enter a valid mobile number.'));
    if (!online) return setError(msg('You’re offline. Connect to the internet to receive your code.'));
    setError('');
    setSending(true);
    try {
      const res = await sendOtpToPhone(`${countryCode}${mobile}`);
      setConfirmation(res);
      setOtp('');
      setStep('otp');
      setCooldown(RESEND_SECONDS);
    } catch (e) {
      setError(describePhoneAuthError(e));
    } finally {
      setSending(false);
    }
  };

  const verify = async (code: string) => {
    if (verifying) return;
    if (code.length !== OTP_LENGTH) return setError(msg('Enter the 6-digit code.'));
    if (!confirmation) return setError(msg('Your code expired. Request a new one.'));
    setError('');
    setVerifying(true);
    try {
      await confirmOtpCode(confirmation, code);
      // The Auth listener will transition to 'ready' or 'needs-profile'
    } catch (e) {
      setError(describePhoneAuthError(e));
      setOtp('');
      setVerifying(false);
    }
  };

  const saveProfile = async () => {
    setProfileTouched(true);
    if (!isValidName(name) || (email.trim() && !isValidEmail(email)) || savingProfile) return;
    setSavingProfile(true);
    setError('');
    try {
      await registerCustomerProfile({ name, email });
      // Auth listener handles transitioning to ready
    } catch (e) {
      setError(describeError(e, msg('We couldn’t create your profile. Please try again.')));
      setSavingProfile(false);
    }
  };

  // If user just verified and needs profile setup
  if (state.status === 'needs-profile') {
    const nameErr = profileTouched && !isValidName(name) ? t('Enter your full name (2–60 characters).') : '';
    const emailErr = profileTouched && email.trim() && !isValidEmail(email) ? t('Enter a valid email address.') : '';
    return (
      <Dialog className="dlg-signin" title={t('Almost there')} onClose={closeLoginModal}>
        <div className="login-modal">
          <div className="login-modal__head">
            <SignInBrand />
            <p className="login-modal__sub">
              {t('Tell us who’s travelling. Your number {phone} is verified.', { phone: formatPhone(state.user.phoneNumber ?? '') })}
            </p>
          </div>
          <form
            className="login-modal__form"
            onSubmit={(e) => {
              e.preventDefault();
              void saveProfile();
            }}
          >
            <TextField
              label={t('Full name')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('e.g. Priya Raman')}
              autoComplete="name"
              error={nameErr}
            />
            <TextField
              label={
                <>
                  {t('Email')} <small>{t('(optional)')}</small>
                </>
              }
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              hint={t('Booking confirmations and receipts are sent here.')}
              error={emailErr}
            />
            {error ? <Notice tone="error">{t(error)}</Notice> : null}
            <Button type="submit" size="lg" block loading={savingProfile} disabled={!name.trim()}>
              {savingProfile ? t('Saving…') : t('Save and continue booking')}
            </Button>
            <Agreement />
          </form>
        </div>
      </Dialog>
    );
  }

  // If account is on hold
  if (state.status === 'on-hold') {
    return (
      <Dialog className="dlg-signin" title={t('Account on hold')} onClose={closeLoginModal}>
        <div className="login-modal">
          <Notice tone="warning">
            {t('Your account is currently on hold. Please call customer support for assistance.')}
          </Notice>
          <div className="login-modal__actions" style={{ marginTop: '16px' }}>
            <a className="btn btn--primary btn--lg btn--block" href={`tel:${SUPPORT.phone}`}>
              <Icon name="phone" /> {t('Call {phone}', { phone: SUPPORT.display })}
            </a>
          </div>
        </div>
      </Dialog>
    );
  }

  const dialogTitle = t(loginModalOptions?.title || (step === 'phone' ? msg('Sign in to book') : msg('Enter the code')));
  // "Sign in to NESAM Cabs" is one line: the logo stands in for the brand name (the words around it come from the translation).
  const brandAt = dialogTitle.indexOf('NESAM Cabs');
  const titleNode = brandAt < 0 ? dialogTitle : (
    <span className="lg-title">
      {dialogTitle.slice(0, brandAt)}
      <img src="/nesam/logo-line.png" alt="NESAM Cabs" width={124} height={30} />
      {dialogTitle.slice(brandAt + 'NESAM Cabs'.length)}
    </span>
  );

  return (
    <Dialog className={`dlg-signin${brandAt < 0 ? '' : ' dlg-signin--brand-in-title'}`} title={titleNode} onClose={closeLoginModal}>
      <div className="login-modal">
        {step === 'phone' ? (
          <>
            {/* The logo is in the title when it says NESAM Cabs; the sentence under it is only for a caller that gives its own. */}
            {brandAt < 0 || loginModalOptions?.subtitle ? (
              <div className="login-modal__head">
                {brandAt < 0 ? <SignInBrand /> : null}
                {loginModalOptions?.subtitle ? <p className="login-modal__sub">{t(loginModalOptions.subtitle)}</p> : null}
              </div>
            ) : null}
            <form
              className="login-modal__form"
              onSubmit={(e) => {
                e.preventDefault();
                void sendOtp();
              }}
            >
              <div className="lg-perks">
                <span className="lg-perks__cab" aria-hidden="true" />
                <ul>
                  <li><span className="lg-perks__n"><Icon name="tag" size={17} /></span>{t('Fixed, no-surprise fares')}</li>
                  <li><span className="lg-perks__n"><Icon name="shield" size={17} /></span>{t('Verified drivers, 24×7')}</li>
                  <li><span className="lg-perks__n"><Icon name="route" size={17} /></span>{t('One Way · Round Trip · Local')}</li>
                </ul>
              </div>
              <div className="phone-entry">
                <CountryCodeSelect id="modal-country-code" value={countryCode} onChange={(code) => { setCountryCode(code); setError(''); }} />
                <TextField label={t('Mobile number')} value={mobile} onChange={(e) => { setMobile(e.target.value.replace(/\D/g, '').slice(0, 14)); setError(''); }} inputMode="numeric" autoComplete="tel-national" placeholder={t('Mobile number')} />
              </div>
              {error ? <Notice tone="error">{t(error)}</Notice> : null}
              <Button type="submit" size="lg" block loading={sending} disabled={mobile.length < 6}>
                {sending ? t('Sending code…') : t('Continue')}
              </Button>
              <Agreement />
            </form>
          </>
        ) : (
          <>
            <div className="login-modal__head">
              {brandAt < 0 ? <SignInBrand /> : null}
              <p className="login-modal__sub">
                {t('We sent a 6-digit code to {phone}.', { phone: `${countryCode} ${mobile}` })}
              </p>
            </div>
            <form
              className="login-modal__form"
              onSubmit={(e) => {
                e.preventDefault();
                void verify(otp);
              }}
            >
              <OtpInput
                id="modal-otp"
                value={otp}
                onChange={(v) => {
                  setOtp(v);
                  setError('');
                }}
                onComplete={(v) => void verify(v)}
                disabled={verifying}
                invalid={!!error}
              />
              {error ? <Notice tone="error">{t(error)}</Notice> : null}
              <Button type="submit" size="lg" block loading={verifying} disabled={otp.length !== OTP_LENGTH}>
                {verifying ? t('Verifying…') : t('Verify and continue')}
              </Button>
              <div className="login-modal__links">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setStep('phone');
                    setOtp('');
                    setError('');
                  }}
                >
                  {t('Change number')}
                </button>
                <button
                  type="button"
                  className="link-btn"
                  disabled={cooldown > 0 || sending}
                  onClick={() => void sendOtp()}
                >
                  {cooldown > 0 ? t('Resend code in {n}s', { n: cooldown }) : sending ? t('Sending…') : t('Resend code')}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </Dialog>
  );
}
