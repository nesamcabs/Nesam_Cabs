import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSeo } from '@/lib/seo';
import { BackButton } from '@/components/BackButton';
import { useAuth } from '@/components/AuthProvider';
import { updateCustomerProfile } from '@core/services/userService';
import { formatPhone, initials, isValidEmail, isValidName } from '@core/utils/format';

export function ProfilePage() {
  useSeo({ title: 'Profile', canonical: '/profile', noindex: true });
  const navigate = useNavigate();
  const { profile, initializing, requireProfile, signOut } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emergency, setEmergency] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!profile) return;
    setName(profile.name);
    setEmail(profile.email);
    setEmergency(profile.emergencyContact);
  }, [profile]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setMsg(null);
    if (!isValidName(name)) return setMsg({ ok: false, text: 'Enter your full name.' });
    if (email.trim() && !isValidEmail(email.trim())) return setMsg({ ok: false, text: 'Enter a valid email address.' });
    setBusy(true);
    try {
      await updateCustomerProfile(profile.uid, { name: name.trim(), email: email.trim(), emergencyContact: emergency.trim() });
      setMsg({ ok: true, text: 'Profile saved.' });
    } catch {
      setMsg({ ok: false, text: 'Could not save. Please try again.' });
    } finally {
      setBusy(false);
    }
  }

  async function logOut() {
    await signOut();
    navigate('/');
  }

  return (
    <div className="wrap acc-page">
      <BackButton />
      <h1 className="acc-title">Profile</h1>
      {initializing ? (
        <p className="acc-empty"><span className="spinner spinner--brand" /></p>
      ) : !profile ? (
        <div className="acc-empty">
          <p>Login with your mobile number to see your profile.</p>
          <button type="button" className="btn btn--primary" onClick={() => void requireProfile().catch(() => undefined)}>Login</button>
        </div>
      ) : (
        <>
          <div className="acc-who">
            <span className="acc-who__avatar" aria-hidden="true">{initials(profile.name)}</span>
            <span>
              <strong>{profile.name}</strong>
              <small>{formatPhone(profile.phone)}</small>
            </span>
          </div>
          <form className="acc-form" onSubmit={save}>
            <label>
              <span>Full name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </label>
            <label>
              <span>Mobile number</span>
              <input value={formatPhone(profile.phone)} readOnly />
            </label>
            <label>
              <span>Email (optional)</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </label>
            <label>
              <span>Emergency contact (optional)</span>
              <input type="tel" inputMode="tel" value={emergency} onChange={(e) => setEmergency(e.target.value)} />
            </label>
            {msg ? <p className={msg.ok ? 'acc-msg acc-msg--ok' : 'acc-msg acc-msg--bad'}>{msg.text}</p> : null}
            <button type="submit" className="btn btn--primary btn--block" disabled={busy}>{busy ? <span className="spinner" /> : 'Save changes'}</button>
          </form>
          <div className="acc-actions">
            <Link to="/my-bookings" className="btn btn--secondary">My Bookings</Link>
            <button type="button" className="btn btn--secondary acc-logout" onClick={() => void logOut()}>Log out</button>
          </div>
        </>
      )}
    </div>
  );
}
