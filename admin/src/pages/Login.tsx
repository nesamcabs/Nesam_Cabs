import { useId, useState, type FormEvent } from "react";
import { signInAdmin, describeAuthError, finishSecondFactor, SecondFactorNeeded } from "../services/authService";
import type { MultiFactorResolver } from "firebase/auth";
import AuthShell from "../components/shell/AuthShell";
import Button from "../components/ui/Button";
import Icon from "../components/ui/Icon";

export default function Login({ onSignUp }: { onSignUp?: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // SEC-01: the authenticator code step, when the account has two-step sign-in set up.
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);
  const [code, setCode] = useState("");
  const codeId = useId();
  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (resolver ? code.trim().length !== 6 : !email || !password) return;
    setSubmitting(true);
    setError(null);
    try {
      if (resolver) await finishSecondFactor(resolver, code);
      else await signInAdmin(email.trim(), password);
    } catch (err) {
      if (err instanceof SecondFactorNeeded) { setResolver(err.resolver); setCode(""); setError(null); return; }
      setError(describeAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Admin sign-in"
      subtitle="Sign in with your staff account."
      footer="Official Nesam Tours & Travels admin portal"
    >
      <form onSubmit={handleSubmit} className="ds-auth-form" noValidate>
        {error && (
          <div id={errorId} role="alert" className="ds-error" style={{ margin: 0 }}>
            <Icon name="circle-alert" />
            <span>{error}</span>
          </div>
        )}
        {resolver && (
          <div className="ds-field">
            <label htmlFor={codeId}>Authenticator code</label>
            <input id={codeId} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6-digit code" className="ds-input" />
            <p className="ds-hint">Open your authenticator app and type the code shown for NESAM Admin.</p>
          </div>
        )}
        {!resolver && <>
        <div className="ds-field">
          <label htmlFor={emailId}>Username or email address</label>
          <input
            id={emailId}
            type="text"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Staff username or admin email"
            className="ds-input"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            required
          />
        </div>
        <div className="ds-field">
          <label htmlFor={passwordId}>Password</label>
          <input
            id={passwordId}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="ds-input"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            required
          />
        </div>
        </>}
        <Button type="submit" variant="primary" loading={submitting} disabled={resolver ? code.length !== 6 : !email || !password}>
          {submitting ? "Signing in…" : resolver ? "Verify and sign in" : "Sign in"}
        </Button>
        {resolver && <button type="button" className="ds-link" onClick={() => { setResolver(null); setCode(""); }}>Use another account</button>}
      </form>

      {onSignUp && (
        <div className="ds-auth-links">
          <span>Need an account?</span>
          <button type="button" className="ds-link" onClick={onSignUp}>
            Request access
          </button>
        </div>
      )}
    </AuthShell>
  );
}
