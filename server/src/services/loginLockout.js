// What a run of wrong passwords should cost.
//
// The policy lives here rather than in the route, and knows nothing about
// Mongo or Express, so it can be tested as the arithmetic it is: given a tally
// of past failures and a clock, what happens on the next wrong password? The
// route's job is only to read the tally, apply this, and write it back.
//
// None of this can live in memory. The API runs as serverless functions, so
// two attempts in a row may be served by two processes that share nothing; a
// counter in a module variable would reset itself for free. The tally belongs
// on the user document, which is the one thing both processes can see.

// Seven wrong passwords closes the door. The fourth is where we start saying
// so out loud — which leaves exactly three warned attempts, so the first
// warning reads "3 attempts left".
export const MAX_FAILURES = 7;
export const WARN_FROM = 4;

export const LOCK_MS = 60 * 60 * 1000;

// A run of failures goes cold after this. Without it, three typos today and
// four next month would add up to a lock-out, which punishes forgetfulness
// rather than guessing.
export const WINDOW_MS = 60 * 60 * 1000;

const asTime = (value) => {
  if (!value) return 0;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
};

export function isLocked(tally, now = Date.now()) {
  return asTime(tally?.lockedUntil) > now;
}

export function secondsUntilUnlock(tally, now = Date.now()) {
  const until = asTime(tally?.lockedUntil);
  // Round up: with 1ms left, "try again in 0 minutes" would be a lie.
  return until > now ? Math.ceil((until - now) / 1000) : 0;
}

// Has the previous run gone cold, so the next failure starts a fresh count?
// A lock that has run out counts as cold too — serving the hour is the whole
// penalty, and the slate is clean afterwards.
export function runHasExpired(tally, now = Date.now()) {
  if (!tally || !tally.count) return true;
  if (asTime(tally.lockedUntil) && asTime(tally.lockedUntil) <= now) return true;
  const last = asTime(tally.lastAt);
  return !last || now - last > WINDOW_MS;
}

// The state after one more wrong password. `count` is what the stored tally
// should become; the rest is what to tell the person.
export function registerFailure(tally, now = Date.now()) {
  const count = runHasExpired(tally, now) ? 1 : (tally.count || 0) + 1;
  const locked = count >= MAX_FAILURES;
  const remaining = Math.max(0, MAX_FAILURES - count);
  return {
    count,
    locked,
    remaining,
    // Warn only once there is something worth warning about, and never after
    // the door has shut — at that point the message is the lock-out, not a
    // countdown to it.
    warn: !locked && count >= WARN_FROM,
    lockedUntil: locked ? now + LOCK_MS : null
  };
}

export function lockMessage(seconds) {
  const minutes = Math.ceil(seconds / 60);
  if (minutes >= 60) {
    const hours = Math.round(minutes / 60);
    return `Too many incorrect attempts. This account is locked — try again in about ${hours === 1 ? 'an hour' : `${hours} hours`}.`;
  }
  if (minutes <= 1) return 'Too many incorrect attempts. This account is locked — try again in about a minute.';
  return `Too many incorrect attempts. This account is locked — try again in about ${minutes} minutes.`;
}

export function warningMessage(remaining) {
  return `Incorrect email or password — ${remaining} attempt${remaining === 1 ? '' : 's'} left before this account is locked for an hour.`;
}
