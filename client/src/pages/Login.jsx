import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../context/AuthContext.jsx';
import { ErrorNote } from '../components/ui.jsx';
import AuthShell from '../components/AuthShell.jsx';

function waitText(seconds) {
  if (seconds <= 60) return `${Math.max(1, seconds)} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'an hour' : `${hours} hours`;
}

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // When the server locks the account it says for how long. Holding the moment
  // it opens, rather than the seconds left, means the countdown stays honest
  // if the tab is backgrounded and the timer stops firing.
  const [lockedUntil, setLockedUntil] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!lockedUntil) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [lockedUntil]);

  const lockedFor = lockedUntil ? Math.ceil((lockedUntil - now) / 1000) : 0;
  const locked = lockedFor > 0;

  // The lock is the server's to enforce; this only stops the form wasting a
  // round trip, and clears itself the moment the hour is up.
  useEffect(() => {
    if (lockedUntil && lockedFor <= 0) {
      setLockedUntil(null);
      setError(null);
    }
  }, [lockedUntil, lockedFor]);

  const submit = async (event) => {
    event.preventDefault();
    if (locked) return;
    setBusy(true);
    setError(null);
    try {
      await login(form);
      navigate(location.state?.from || '/exams', { replace: true });
    } catch (caught) {
      setError(caught);
      const wait = caught?.details?.retryAfterSeconds;
      if (caught?.details?.lockedOut && Number.isFinite(wait)) {
        setLockedUntil(Date.now() + wait * 1000);
        setNow(Date.now());
      }
    } finally {
      setBusy(false);
    }
  };

  const remaining = error?.details?.remaining;

  return (
    <AuthShell>
      <span className="eyebrow">Sign in</span>
      <h1 className="auth-title">Welcome back</h1>
      <p className="muted small">Pick up where the class left off.</p>

      <form onSubmit={submit} className="mt-2">
        <div className="field">
          <label htmlFor="email">Email</label>
          <div className="input-wrap">
            <span className="input-icon" aria-hidden="true">
              ✉
            </span>
            <input
              id="email"
              type="email"
              autoComplete="username"
              placeholder="you@college.edu"
              required
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <div className="input-wrap">
            <span className="input-icon" aria-hidden="true">
              🔒
            </span>
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="••••••••"
              required
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
            />
            <button
              type="button"
              className="input-action small subtle"
              onClick={() => setShowPassword((v) => !v)}
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {locked ? (
          <div className="notice danger" role="alert">
            <strong>This account is locked.</strong> Too many incorrect passwords. You can
            try again in {waitText(lockedFor)}. If you have forgotten it,{' '}
            <Link to="/forgot-password">reset it by email</Link> — that unlocks the account
            straight away.
          </div>
        ) : remaining > 0 ? (
          <div className="notice warn" role="alert">
            <strong>
              Incorrect password — {remaining} attempt{remaining === 1 ? '' : 's'} left.
            </strong>{' '}
            After that this account is locked for an hour. If you are not sure of it,{' '}
            <Link to="/forgot-password">reset it by email</Link> instead of guessing.
          </div>
        ) : (
          error && <ErrorNote error={error} />
        )}

        <motion.button
          className="primary lg block mt-1"
          type="submit"
          disabled={busy || locked}
          whileTap={locked ? undefined : { scale: 0.98 }}
        >
          {busy ? <span className="spinner" /> : null}
          {busy ? 'Signing in…' : locked ? (
            `Locked — try again in ${waitText(lockedFor)}`
          ) : (
            <>
              Sign in <span className="arrow">→</span>
            </>
          )}
        </motion.button>
      </form>

      <p className="small muted mt-2 mb-0 center">
        <Link to="/forgot-password">Forgot your password?</Link>
      </p>
      <p className="small muted mt-1 mb-0 center">
        No account? <Link to="/register">Register as a student</Link>
      </p>
    </AuthShell>
  );
}
