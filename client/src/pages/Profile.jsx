import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { api, ApiError } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ACCEPTED, describeFileProblem, putToCloudinary, squareCrop } from '../lib/avatar.js';
import { Card, ErrorNote, Page, Section } from '../components/ui.jsx';
import OtpDialog from '../components/OtpDialog.jsx';

function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

export default function Profile() {
  const { user, applyProfile } = useAuth();

  return (
    <Page className="p-profile">
      <header className="page-head">
        <div>
          <span className="section-kicker">Your account</span>
          <h1>Profile</h1>
        </div>
      </header>

      <div className="grid cols-2 profile-grid">
        <AvatarCard user={user} applyProfile={applyProfile} />
        <IdentityCard user={user} applyProfile={applyProfile} />
      </div>

      <Section
        align="left"
        variant="rise"
        kicker="Security"
        title="Change your password"
        lead="We email you a six-digit code first, so that someone who finds your screen unlocked still cannot change it."
      >
        <PasswordCard user={user} applyProfile={applyProfile} />
      </Section>
    </Page>
  );
}

/* ---------------------------------------------------------------- picture */

function AvatarCard({ user, applyProfile }) {
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  // A local preview of the cropped square, so the new picture appears the
  // moment it is chosen rather than after a round trip to a CDN.
  const [preview, setPreview] = useState(null);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const choose = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const problem = describeFileProblem(file);
    if (problem) {
      setError(new Error(problem));
      return;
    }

    setError(null);
    setNote(null);
    setBusy(true);
    setProgress(0);
    let localPreview = null;
    try {
      const square = await squareCrop(file);
      localPreview = URL.createObjectURL(square);
      setPreview((old) => {
        if (old) URL.revokeObjectURL(old);
        return localPreview;
      });

      const ticket = await api.avatarTicket();
      const { version } = await putToCloudinary(square, ticket, { onProgress: setProgress });
      applyProfile(await api.saveAvatar(version));
      setNote('Picture updated.');
    } catch (caught) {
      setError(caught);
      // The upload failed, so the preview is a promise the server did not keep.
      setPreview((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
    } finally {
      setBusy(false);
      setProgress(0);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      applyProfile(await api.removeAvatar());
      setPreview((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      setNote('Picture removed.');
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const shown = preview || user?.avatarUrl || null;
  const unavailable = error instanceof ApiError && error.status === 503;

  return (
    <Card className="profile-card" title="Profile picture" subtitle="A square works best — we crop to the middle.">
      <div className="avatar-row">
        <span className="avatar-xl" aria-hidden={shown ? 'true' : undefined}>
          {shown ? (
            <img src={shown} alt="" width="128" height="128" />
          ) : (
            <span className="avatar-xl-initials">{initials(user?.name)}</span>
          )}
        </span>

        <div className="avatar-actions">
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPTED}
            className="visually-hidden"
            onChange={choose}
            disabled={busy}
          />
          <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={busy}>
            {user?.avatarUrl || preview ? 'Change picture' : 'Upload a picture'}
          </button>
          {(user?.avatarUrl || preview) && (
            <button type="button" className="btn subtle" onClick={remove} disabled={busy}>
              Remove
            </button>
          )}
          <p className="tiny muted mb-0">
            PNG, JPEG, WebP or GIF. We shrink it to 512px before it leaves your device.
          </p>
        </div>
      </div>

      {busy && (
        <div className="mt-2" aria-live="polite">
          <div className="row between tiny muted">
            <span>Uploading…</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="progress-track mt-1">
            <motion.div
              className="progress-fill"
              initial={false}
              animate={{ width: `${Math.max(4, progress * 100)}%` }}
              transition={{ duration: 0.25 }}
            />
          </div>
        </div>
      )}

      {unavailable ? (
        <div className="notice warn mt-2">
          <strong>Pictures are switched off on this server.</strong> The Cloudinary keys
          are not set, so there is nowhere to put the file. Everything else on this page
          still works.
        </div>
      ) : (
        error && <ErrorNote error={error} />
      )}
      {note && !error && <p className="small ok mt-2 mb-0">{note}</p>}
    </Card>
  );
}

/* --------------------------------------------------------------- identity */

function IdentityCard({ user, applyProfile }) {
  const [wanted, setWanted] = useState(user?.name || '');
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  // Follow the account when the name actually changes, so a second change
  // starts from what is on the account rather than from what was last typed.
  useEffect(() => {
    setWanted(user?.name || '');
  }, [user?.name]);

  // The same tidying the server does, so the button agrees with it about
  // whether anything has changed — two spaces are not a new name.
  const tidy = wanted.replace(/\s+/g, ' ').trim();
  const changed = tidy.length >= 2 && tidy !== (user?.name || '');

  const start = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setPending(await api.startNameChange(tidy));
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const verify = useCallback(
    async (code) => {
      // The server already knows which name this code was mailed about, so
      // only the six digits go back up.
      applyProfile(await api.verifyNameChange(code));
      setPending(null);
      setNote('Name changed.');
    },
    [applyProfile]
  );

  const resend = useCallback(async () => {
    const again = await api.resendNameCode();
    setPending(again);
    return again;
  }, []);

  return (
    <Card
      className="profile-card"
      title="Who you are"
      subtitle="Your name is yours to change — your email is what proves it."
    >
      <div className="field">
        <label htmlFor="profile-email">Email</label>
        <div className="input-wrap">
          <span className="input-icon" aria-hidden="true">&#9993;</span>
          <input id="profile-email" type="email" value={user?.email || ''} readOnly disabled />
        </div>
        <p className="tiny muted mt-1 mb-0">
          Your sign-in address, and where codes go. It cannot be changed here.
        </p>
      </div>

      <div className="field mb-0">
        <label htmlFor="profile-name">Display name</label>
        <div className="input-wrap">
          <span className="input-icon" aria-hidden="true">&#129510;</span>
          <input
            id="profile-name"
            value={wanted}
            autoComplete="name"
            maxLength={60}
            placeholder="Your name"
            onChange={(event) => {
              setWanted(event.target.value);
              setError(null);
              setNote(null);
            }}
          />
        </div>
        <p className="tiny muted mt-1 mb-0">
          This is what everyone else sees. We email you a six-digit code to confirm
          the change, so a screen someone else found still cannot rename you.
        </p>

        {changed && (
          <button type="button" className="btn primary mt-2" onClick={start} disabled={busy}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        )}
      </div>

      <ErrorNote error={error} />
      {note && !error && <p className="small ok mt-2 mb-0">{note}</p>}

      <OtpDialog
        open={Boolean(pending)}
        email={user?.email}
        resendAfterSeconds={pending?.resendAfterSeconds}
        devCode={pending?.devCode}
        kicker="Confirm the change"
        submitLabel="Change my name"
        onVerify={verify}
        onResend={resend}
        onClose={() => setPending(null)}
      />
    </Card>
  );
}

/* --------------------------------------------------------------- password */

function PasswordCard({ user, applyProfile }) {
  const [stage, setStage] = useState('idle'); // idle | code | password | done
  const [pending, setPending] = useState(null);
  const [resetToken, setResetToken] = useState(null);
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      // The same three steps the forgotten-password page uses. Reusing them
      // rather than adding a signed-in variant means one implementation of
      // "email a code and check it", already rate limited, and a reset here
      // clears a lock-out exactly as it does there.
      const started = await api.forgotPassword({ email: user.email });
      setPending(started);
      setStage('code');
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const verify = useCallback(
    async (code) => {
      const proved = await api.verifyPasswordCode({ email: user.email, code });
      setResetToken(proved.resetToken);
      setPending(null);
      setStage('password');
    },
    [user.email]
  );

  const resend = useCallback(async () => {
    const again = await api.resendPasswordCode({ email: user.email });
    setPending(again);
    return again;
  }, [user.email]);

  const finish = async (event) => {
    event.preventDefault();
    if (form.password !== form.confirm) {
      setError(new Error('Those two passwords are not the same'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      applyProfile(await api.resetPassword({ email: user.email, resetToken, password: form.password }));
      setForm({ password: '', confirm: '' });
      setResetToken(null);
      setStage('done');
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="profile-card">
      {stage === 'idle' && (
        <>
          <p className="mb-0">
            We will send a code to <strong>{user?.email}</strong>. You will need it to set
            a new password.
          </p>
          <button type="button" className="btn primary mt-2" onClick={start} disabled={busy}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </>
      )}

      {stage === 'password' && (
        <form onSubmit={finish}>
          <p className="mb-2">
            Code accepted. Choose the new password — at least six characters.
          </p>
          <div className="field">
            <label htmlFor="new-password">New password</label>
            <div className="input-wrap">
              <span className="input-icon" aria-hidden="true">🔒</span>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="confirm-password">Confirm it</label>
            <div className="input-wrap">
              <span className="input-icon" aria-hidden="true">🔒</span>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={form.confirm}
                onChange={(event) => setForm({ ...form, confirm: event.target.value })}
              />
            </div>
          </div>
          <ErrorNote error={error} />
          <button className="primary lg block mt-1" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Set the new password'}
          </button>
        </form>
      )}

      {stage === 'done' && (
        <div className="notice ok mb-0">
          <strong>Password changed.</strong> You are still signed in here. Anywhere else
          you were signed in will need the new one.
          <div className="row mt-1">
            <button type="button" className="small subtle" onClick={() => setStage('idle')}>
              Change it again
            </button>
          </div>
        </div>
      )}

      {stage !== 'password' && <ErrorNote error={error} />}

      <OtpDialog
        open={stage === 'code'}
        email={user?.email}
        resendAfterSeconds={pending?.resendAfterSeconds}
        devCode={pending?.devCode}
        kicker="Step 1 of 2"
        submitLabel="Verify code"
        onVerify={verify}
        onResend={resend}
        onClose={() => {
          setStage('idle');
          setPending(null);
        }}
      />
    </Card>
  );
}
