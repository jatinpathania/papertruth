import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import { User, ROLES, checkDisplayName, tidyDisplayName } from '../models/User.js';
import { EmailVerification } from '../models/EmailVerification.js';
import { NameChange } from '../models/NameChange.js';
import { PasswordReset, hashToken } from '../models/PasswordReset.js';
import { issueToken, requireAuth } from '../middleware/auth.js';
import { asyncRoute, badRequest, conflict, HttpError } from '../middleware/errors.js';
import {
  sendVerificationCode,
  sendPasswordResetCode,
  sendNameChangeCode
} from '../services/mailer.js';
import {
  avatarUploadTicket,
  avatarUrl as buildAvatarUrl,
  cloudinaryConfigured,
  destroyAvatar
} from '../services/cloudinary.js';
import {
  MAX_FAILURES,
  WINDOW_MS,
  isLocked,
  lockMessage,
  registerFailure,
  runHasExpired,
  secondsUntilUnlock,
  warningMessage
} from '../services/loginLockout.js';

const router = express.Router();

const MIN_PASSWORD_LENGTH = 6;
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS = 5;
// How long the proved-the-code ticket lives. Long enough to choose a password,
// short enough that a ticket left behind in a closed tab is worthless.
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;

// crypto.randomInt, not Math.random: this is the only thing standing between a
// stranger and an account on someone else's email address.
const newCode = () => `${crypto.randomInt(0, 1_000_000)}`.padStart(6, '0');

const normalise = (email) => `${email}`.toLowerCase().trim();

function pendingPayload(record, delivered, devCode) {
  return {
    pending: true,
    email: record.email,
    expiresAt: record.expiresAt,
    resendAfterSeconds: Math.ceil(RESEND_COOLDOWN_MS / 1000),
    delivered,
    ...(devCode ? { devCode } : {})
  };
}

// Step 1 — hold the details, email a code. No account exists yet.
router.post(
  '/register',
  asyncRoute(async (req, res) => {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password) throw badRequest('Name, email and password are all required');
    if (`${password}`.length < MIN_PASSWORD_LENGTH) {
      throw badRequest(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }

    const normalisedEmail = normalise(email);
    if (await User.exists({ email: normalisedEmail })) {
      throw conflict('An account with that email already exists');
    }

    const code = newCode();
    const record = await EmailVerification.findOneAndUpdate(
      { email: normalisedEmail },
      {
        email: normalisedEmail,
        name: `${name}`.trim(),
        passwordHash: await bcrypt.hash(`${password}`, 10),
        codeHash: await bcrypt.hash(code, 10),
        attempts: 0,
        sendCount: 1,
        lastSentAt: new Date(),
        expiresAt: new Date(Date.now() + CODE_TTL_MS)
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    const { delivered, code: devCode } = await sendVerificationCode({
      to: normalisedEmail,
      name: record.name,
      code
    });

    if (role && role !== ROLES.STUDENT) {
      res.set('X-PaperTruth-Note', 'Role requests are ignored on self-registration');
    }

    res.status(202).json(pendingPayload(record, delivered, devCode));
  })
);

// Step 2 — prove the code, and only then create the account.
router.post(
  '/register/verify',
  asyncRoute(async (req, res) => {
    const { email, code } = req.body || {};
    if (!email || !code) throw badRequest('Email and verification code are required');

    const normalisedEmail = normalise(email);
    const record = await EmailVerification.findOne({ email: normalisedEmail });
    if (!record || record.expiresAt.getTime() < Date.now()) {
      throw new HttpError(410, 'That code has expired — request a new one');
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      await record.deleteOne();
      throw new HttpError(429, 'Too many incorrect attempts — start again');
    }

    if (!(await record.verifyCode(code))) {
      record.attempts += 1;
      await record.save();
      const left = MAX_ATTEMPTS - record.attempts;
      throw new HttpError(
        400,
        left > 0 ? `That code is not right — ${left} attempt${left === 1 ? '' : 's'} left` : 'Too many incorrect attempts — start again'
      );
    }

    // Someone may have registered this address while the code was in flight.
    if (await User.exists({ email: normalisedEmail })) {
      await record.deleteOne();
      throw conflict('An account with that email already exists');
    }

    const user = new User({
      name: record.name,
      email: record.email,
      role: ROLES.STUDENT,
      passwordHash: record.passwordHash
    });
    await user.save();
    await record.deleteOne();

    res.status(201).json({ token: issueToken(user), user: user.toPublic() });
  })
);

// Step 1 again, rate limited, reusing the details already held.
router.post(
  '/register/resend',
  asyncRoute(async (req, res) => {
    const normalisedEmail = normalise((req.body || {}).email);
    const record = await EmailVerification.findOne({ email: normalisedEmail });
    if (!record) throw new HttpError(410, 'That request has expired — start again');

    const waited = Date.now() - record.lastSentAt.getTime();
    if (waited < RESEND_COOLDOWN_MS) {
      throw new HttpError(429, `Wait ${Math.ceil((RESEND_COOLDOWN_MS - waited) / 1000)}s before asking for another code`);
    }
    if (record.sendCount >= MAX_SENDS) {
      throw new HttpError(429, 'Too many codes requested for this address — try again later');
    }

    const code = newCode();
    record.codeHash = await bcrypt.hash(code, 10);
    record.attempts = 0;
    record.sendCount += 1;
    record.lastSentAt = new Date();
    record.expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await record.save();

    const { delivered, code: devCode } = await sendVerificationCode({
      to: record.email,
      name: record.name,
      code
    });

    res.json(pendingPayload(record, delivered, devCode));
  })
);

// ---------------------------------------------------------------------------
// Forgotten password: mail a code, prove it, then choose a new password.
//
// Every response below is deliberately the same whether or not the address has
// an account. A reset form that answers "no such user" is a membership oracle:
// anyone could walk a list of addresses through it and learn which ones belong
// to students here.
// ---------------------------------------------------------------------------

function resetPayload(email, devCode) {
  return {
    // "If that address has an account, a code is on its way" — never a claim
    // that this particular address exists.
    sent: true,
    email,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
    resendAfterSeconds: Math.ceil(RESEND_COOLDOWN_MS / 1000),
    ...(devCode ? { devCode } : {})
  };
}

// Step 1 — mail a code to an address that has an account.
router.post(
  '/password/forgot',
  asyncRoute(async (req, res) => {
    const { email } = req.body || {};
    if (!email) throw badRequest('Email is required');

    const normalisedEmail = normalise(email);
    const user = await User.findOne({ email: normalisedEmail });
    if (!user) return res.status(202).json(resetPayload(normalisedEmail));

    const code = newCode();
    await PasswordReset.findOneAndUpdate(
      { email: normalisedEmail },
      {
        email: normalisedEmail,
        userId: user._id,
        name: user.name,
        codeHash: await bcrypt.hash(code, 10),
        codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
        attempts: 0,
        sendCount: 1,
        lastSentAt: new Date(),
        // A fresh code revokes any ticket an earlier one had already bought.
        tokenHash: null,
        tokenExpiresAt: null,
        expiresAt: new Date(Date.now() + CODE_TTL_MS)
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    const { code: devCode } = await sendPasswordResetCode({
      to: normalisedEmail,
      name: user.name,
      code
    });

    return res.status(202).json(resetPayload(normalisedEmail, devCode));
  })
);

// Step 1 again, rate limited.
router.post(
  '/password/resend',
  asyncRoute(async (req, res) => {
    const normalisedEmail = normalise((req.body || {}).email);
    const record = await PasswordReset.findOne({ email: normalisedEmail });
    // No record: answer exactly as if one had been refreshed.
    if (!record) return res.status(202).json(resetPayload(normalisedEmail));

    const waited = Date.now() - record.lastSentAt.getTime();
    if (waited < RESEND_COOLDOWN_MS) {
      throw new HttpError(
        429,
        `Wait ${Math.ceil((RESEND_COOLDOWN_MS - waited) / 1000)}s before asking for another code`
      );
    }
    if (record.sendCount >= MAX_SENDS) {
      throw new HttpError(429, 'Too many codes requested for this address — try again later');
    }

    const code = newCode();
    record.codeHash = await bcrypt.hash(code, 10);
    record.codeExpiresAt = new Date(Date.now() + CODE_TTL_MS);
    record.attempts = 0;
    record.sendCount += 1;
    record.lastSentAt = new Date();
    record.tokenHash = null;
    record.tokenExpiresAt = null;
    record.expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await record.save();

    const { code: devCode } = await sendPasswordResetCode({
      to: record.email,
      name: record.name,
      code
    });

    return res.status(202).json(resetPayload(record.email, devCode));
  })
);

// Step 2 — prove the code. Spends the code and hands back a one-time ticket;
// the reset page carries that ticket, never the six digits.
router.post(
  '/password/verify',
  asyncRoute(async (req, res) => {
    const { email, code } = req.body || {};
    if (!email || !code) throw badRequest('Email and reset code are required');

    const normalisedEmail = normalise(email);
    const record = await PasswordReset.findOne({ email: normalisedEmail });
    const expired = new HttpError(410, 'That code has expired — start again');
    if (!record || !record.codeExpiresAt || record.codeExpiresAt.getTime() < Date.now()) {
      throw expired;
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      await record.deleteOne();
      throw new HttpError(429, 'Too many incorrect attempts — start again');
    }

    if (!(await record.verifyCode(code))) {
      record.attempts += 1;
      await record.save();
      const left = MAX_ATTEMPTS - record.attempts;
      throw new HttpError(
        400,
        left > 0
          ? `That code is not right — ${left} attempt${left === 1 ? '' : 's'} left`
          : 'Too many incorrect attempts — start again'
      );
    }

    // The account may have been removed while the code was in the inbox.
    if (!(await User.exists({ _id: record.userId }))) {
      await record.deleteOne();
      throw expired;
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const tokenExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    record.codeHash = null; // one code, one use
    record.codeExpiresAt = null;
    record.tokenHash = hashToken(resetToken);
    record.tokenExpiresAt = tokenExpiresAt;
    record.expiresAt = tokenExpiresAt;
    await record.save();

    res.json({ email: record.email, resetToken, expiresAt: tokenExpiresAt });
  })
);

// Step 3 — spend the ticket on a new password, and sign the person in.
router.post(
  '/password/reset',
  asyncRoute(async (req, res) => {
    const { email, resetToken, password } = req.body || {};
    if (!email || !resetToken || !password) {
      throw badRequest('Email, reset token and new password are all required');
    }
    if (`${password}`.length < MIN_PASSWORD_LENGTH) {
      throw badRequest(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }

    const record = await PasswordReset.findOne({ email: normalise(email) });
    const stale = new HttpError(410, 'This reset link has expired — start again');
    if (!record || !record.verifyToken(resetToken)) throw stale;

    const user = await User.findById(record.userId);
    if (!user) {
      await record.deleteOne();
      throw stale;
    }

    user.password = `${password}`;
    user.clearLoginFailures();
    await user.save();
    await User.updateOne({ _id: user._id }, { $unset: { loginFailures: '' } });
    await record.deleteOne();

    res.json({ token: issueToken(user), user: user.toPublic() });
  })
);

// Turning a lock-out into a response: 429 with Retry-After, which is what a
// client, a proxy or a script already knows how to read.
function lockedResponse(res, tally, now) {
  const seconds = secondsUntilUnlock(tally, now);
  res.set('Retry-After', `${seconds}`);
  return new HttpError(429, lockMessage(seconds), { lockedOut: true, retryAfterSeconds: seconds });
}

router.post(
  '/login',
  asyncRoute(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) throw badRequest('Email and password are required');

    // loginFailures is select:false, so it has to be asked for by name.
    const user = await User.findOne({ email: normalise(email) }).select('+loginFailures');
    const invalid = new HttpError(401, 'Incorrect email or password');

    // No such account: the same answer as a wrong password, and no tally kept.
    // Counting failures against addresses that do not exist would hand anyone
    // a way to ask which ones do.
    if (!user) throw invalid;

    const now = Date.now();

    // Checked before the password is, so a locked account costs a lookup
    // rather than a bcrypt comparison — otherwise the lock-out would still
    // leave the expensive half of the work available to whoever is guessing.
    if (isLocked(user.loginFailures, now)) throw lockedResponse(res, user.loginFailures, now);

    if (await user.verifyPassword(`${password}`)) {
      if (user.loginFailures?.count) {
        await User.updateOne({ _id: user._id }, { $unset: { loginFailures: '' } });
      }
      return res.json({ token: issueToken(user), user: user.toPublic() });
    }

    // Everything below has to survive a burst of parallel guesses, so the
    // count is incremented by the database rather than computed here and
    // written back — read-modify-write would let a hundred simultaneous
    // attempts all read zero and all store one.
    if (runHasExpired(user.loginFailures, now)) {
      // Guarded on the timestamp this request read: if another attempt has
      // already moved it, this reset quietly does nothing. Several requests
      // that did read the same stale value may all run it, which is harmless
      // because it sets a value rather than adjusting one.
      await User.updateOne(
        { _id: user._id, 'loginFailures.lastAt': user.loginFailures?.lastAt ?? null },
        { $set: { 'loginFailures.count': 0, 'loginFailures.lockedUntil': null } }
      );
    }

    const bumped = await User.findOneAndUpdate(
      { _id: user._id },
      { $inc: { 'loginFailures.count': 1 }, $set: { 'loginFailures.lastAt': new Date(now) } },
      { new: true, projection: { loginFailures: 1 } }
    );

    const count = bumped?.loginFailures?.count || 1;
    const outcome = registerFailure({ count: count - 1, lastAt: new Date(now) }, now);

    if (outcome.locked) {
      const lockedUntil = new Date(outcome.lockedUntil);
      await User.updateOne({ _id: user._id }, { $set: { 'loginFailures.lockedUntil': lockedUntil } });
      throw lockedResponse(res, { lockedUntil }, now);
    }

    if (outcome.warn) {
      throw new HttpError(401, warningMessage(outcome.remaining), {
        remaining: outcome.remaining,
        of: MAX_FAILURES
      });
    }

    throw invalid;
  })
);

router.get(
  '/me',
  requireAuth,
  asyncRoute(async (req, res) => {
    res.json({ user: req.user.toPublic() });
  })
);

// A profile change rewrites what the header paints, so a fresh token goes back
// with it — otherwise the chip would keep showing the old claims until the
// current token ran out, which is two days.
const withFreshToken = (res, user) =>
  res.json({ user: user.toPublic(), token: issueToken(user) });

// ---------------------------------------------------------------------------
// Changing the display name.
//
// The name is what the header chip, the account menu and every result list
// paint, so changing it is worth the proof a password change needs: a code to
// the address on the account. Someone who finds a screen unlocked can change
// what the screen says, but not what the mailbox says.
//
// Three differences from the password flow: the person is already signed in,
// so there is no membership oracle to guard against and the real reason for a
// refusal can be given; the new name is held here rather than sent again with
// the code, so a code can only ever confirm the name it was mailed about; and
// there is no second ticket, because the change is applied in the same request
// that proves the code.
// ---------------------------------------------------------------------------

const namePayload = (record, devCode) => ({
  pending: true,
  name: record.name,
  email: record.email,
  expiresAt: record.expiresAt,
  resendAfterSeconds: Math.ceil(RESEND_COOLDOWN_MS / 1000),
  ...(devCode ? { devCode } : {})
});

// Step 1 — hold the new name and mail a code. The account is untouched.
router.post(
  '/profile/name',
  requireAuth,
  asyncRoute(async (req, res) => {
    const wanted = tidyDisplayName((req.body || {}).name);
    const problem = checkDisplayName(wanted);
    if (problem) throw badRequest(problem);
    if (wanted === req.user.name) throw badRequest('That is already the name on your account');

    const code = newCode();
    const record = await NameChange.findOneAndUpdate(
      { userId: req.user._id },
      {
        userId: req.user._id,
        email: req.user.email,
        name: wanted,
        codeHash: await bcrypt.hash(code, 10),
        attempts: 0,
        sendCount: 1,
        lastSentAt: new Date(),
        expiresAt: new Date(Date.now() + CODE_TTL_MS)
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Addressed to the name they have now, not the one they are asking for:
    // if this email is a surprise, it should read like one.
    const { code: devCode } = await sendNameChangeCode({
      to: req.user.email,
      name: req.user.name,
      code
    });

    res.status(202).json(namePayload(record, devCode));
  })
);

// Step 1 again, rate limited, for the same name already in flight.
router.post(
  '/profile/name/resend',
  requireAuth,
  asyncRoute(async (req, res) => {
    const record = await NameChange.findOne({ userId: req.user._id });
    if (!record) throw new HttpError(410, 'That request has expired — start again');

    const waited = Date.now() - record.lastSentAt.getTime();
    if (waited < RESEND_COOLDOWN_MS) {
      throw new HttpError(
        429,
        `Wait ${Math.ceil((RESEND_COOLDOWN_MS - waited) / 1000)}s before asking for another code`
      );
    }
    if (record.sendCount >= MAX_SENDS) {
      throw new HttpError(429, 'Too many codes requested — try again later');
    }

    const code = newCode();
    record.codeHash = await bcrypt.hash(code, 10);
    record.attempts = 0;
    record.sendCount += 1;
    record.lastSentAt = new Date();
    record.expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await record.save();

    const { code: devCode } = await sendNameChangeCode({
      to: req.user.email,
      name: req.user.name,
      code
    });

    res.status(202).json(namePayload(record, devCode));
  })
);

// Step 2 — prove the code, and the name changes with it.
router.post(
  '/profile/name/verify',
  requireAuth,
  asyncRoute(async (req, res) => {
    const { code } = req.body || {};
    if (!code) throw badRequest('Enter the code we emailed you');

    const record = await NameChange.findOne({ userId: req.user._id });
    const expired = new HttpError(410, 'That code has expired — start again');
    if (!record || record.expiresAt.getTime() < Date.now()) throw expired;

    if (record.attempts >= MAX_ATTEMPTS) {
      await record.deleteOne();
      throw new HttpError(429, 'Too many incorrect attempts — start again');
    }

    if (!(await record.verifyCode(code))) {
      record.attempts += 1;
      await record.save();
      const left = MAX_ATTEMPTS - record.attempts;
      throw new HttpError(
        400,
        left > 0
          ? `That code is not right — ${left} attempt${left === 1 ? '' : 's'} left`
          : 'Too many incorrect attempts — start again'
      );
    }

    // Checked again on the way out: the row has been sitting in a collection
    // for up to ten minutes, and the rules it passed on the way in are not
    // what this request is relying on.
    const problem = checkDisplayName(record.name);
    if (problem) {
      await record.deleteOne();
      throw badRequest(problem);
    }

    req.user.name = record.name;
    await req.user.save();
    await record.deleteOne();

    return withFreshToken(res, req.user);
  })
);

// Step 1 of a picture change: a signed ticket for one upload, to one place.
router.get(
  '/avatar/ticket',
  requireAuth,
  asyncRoute(async (req, res) => {
    if (!cloudinaryConfigured) {
      throw new HttpError(503, 'Profile pictures are not configured on this server');
    }
    res.json(avatarUploadTicket(req.user._id.toString()));
  })
);

// Step 2: the browser reports that the upload landed. It reports a version
// number and nothing else — the address is built here, from the user's own id,
// so there is no URL for a client to choose.
router.post(
  '/avatar',
  requireAuth,
  asyncRoute(async (req, res) => {
    if (!cloudinaryConfigured) {
      throw new HttpError(503, 'Profile pictures are not configured on this server');
    }
    const version = `${(req.body || {}).version ?? ''}`.trim();
    if (!/^\d{1,20}$/.test(version)) throw badRequest('That upload did not complete — try again');

    req.user.avatarUrl = buildAvatarUrl(req.user._id.toString(), version);
    await req.user.save();
    return withFreshToken(res, req.user);
  })
);

router.delete(
  '/avatar',
  requireAuth,
  asyncRoute(async (req, res) => {
    // Clear it here first: the picture is gone as far as the app is concerned
    // even if Cloudinary cannot be reached to tidy up.
    req.user.avatarUrl = null;
    await req.user.save();
    await destroyAvatar(req.user._id.toString());
    return withFreshToken(res, req.user);
  })
);

export default router;
