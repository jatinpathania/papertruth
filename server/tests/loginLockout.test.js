import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCK_MS,
  MAX_FAILURES,
  WARN_FROM,
  WINDOW_MS,
  isLocked,
  lockMessage,
  registerFailure,
  runHasExpired,
  secondsUntilUnlock,
  warningMessage
} from '../src/services/loginLockout.js';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');

// Walk a fresh account through n wrong passwords, each a minute apart, and
// hand back what the last one produced along with the stored tally.
function run(n, { from = NOW, gapMs = 60_000 } = {}) {
  let tally = null;
  let result = null;
  for (let i = 0; i < n; i++) {
    const at = from + i * gapMs;
    result = registerFailure(tally, at);
    tally = { count: result.count, lastAt: new Date(at), lockedUntil: result.lockedUntil ? new Date(result.lockedUntil) : null };
  }
  return { result, tally };
}

test('the first three wrong passwords say nothing beyond "wrong"', () => {
  for (let n = 1; n <= 3; n++) {
    const { result } = run(n);
    assert.equal(result.count, n);
    assert.equal(result.warn, false, `attempt ${n} should not warn`);
    assert.equal(result.locked, false);
  }
});

test('the fourth wrong password warns, and says three are left', () => {
  const { result } = run(WARN_FROM);
  assert.equal(result.count, 4);
  assert.equal(result.warn, true);
  assert.equal(result.locked, false);
  assert.equal(result.remaining, 3);
  assert.match(warningMessage(result.remaining), /3 attempts left/);
});

test('the warning counts down to one, in the singular', () => {
  assert.equal(run(5).result.remaining, 2);
  const sixth = run(6).result;
  assert.equal(sixth.remaining, 1);
  assert.equal(sixth.warn, true);
  assert.match(warningMessage(sixth.remaining), /1 attempt left/);
  assert.doesNotMatch(warningMessage(sixth.remaining), /attempts/);
});

test('the seventh locks the account for an hour, and stops warning', () => {
  const { result, tally } = run(MAX_FAILURES);
  assert.equal(result.count, 7);
  assert.equal(result.locked, true);
  assert.equal(result.remaining, 0);
  assert.equal(result.warn, false, 'a locked door is not a countdown');
  const lockedAt = NOW + (MAX_FAILURES - 1) * 60_000;
  assert.equal(result.lockedUntil, lockedAt + LOCK_MS);
  assert.equal(isLocked(tally, lockedAt + LOCK_MS - 1), true);
});

test('a locked account stays locked for the whole hour, then opens', () => {
  const { tally, result } = run(MAX_FAILURES);
  const lockedAt = result.lockedUntil - LOCK_MS;

  assert.equal(isLocked(tally, lockedAt + 1), true);
  assert.equal(isLocked(tally, lockedAt + LOCK_MS - 1000), true);
  assert.equal(isLocked(tally, lockedAt + LOCK_MS), false);
  assert.equal(isLocked(tally, lockedAt + LOCK_MS + 1), false);

  assert.equal(secondsUntilUnlock(tally, lockedAt + LOCK_MS - 30_000), 30);
  assert.equal(secondsUntilUnlock(tally, lockedAt + LOCK_MS + 5000), 0);
});

test('serving the hour clears the slate rather than leaving a hair trigger', () => {
  const { tally, result } = run(MAX_FAILURES);
  const afterLock = result.lockedUntil + 1000;
  assert.equal(runHasExpired(tally, afterLock), true);
  const next = registerFailure(tally, afterLock);
  assert.equal(next.count, 1, 'the next wrong password is a first offence again');
  assert.equal(next.locked, false);
  assert.equal(next.warn, false);
});

test('a cold run does not accumulate across the window', () => {
  // Three typos now, more an hour and a bit later: not a brute-force run.
  // The window runs from the LAST failure, not from the first.
  const { tally } = run(3);
  const later = tally.lastAt.getTime() + WINDOW_MS + 1000;
  assert.equal(runHasExpired(tally, later), true);
  assert.equal(registerFailure(tally, later).count, 1);

  // A minute short of the window, the run is still warm.
  const justInside = tally.lastAt.getTime() + WINDOW_MS - 60_000;
  assert.equal(runHasExpired(tally, justInside), false);
  assert.equal(registerFailure(tally, justInside).count, 4);
});

test('failures inside the window do accumulate', () => {
  const { tally } = run(3, { gapMs: 10_000 });
  const soon = NOW + 30_000;
  assert.equal(runHasExpired(tally, soon), false);
  assert.equal(registerFailure(tally, soon).count, 4);
});

test('a missing or empty tally is treated as a clean slate', () => {
  for (const empty of [null, undefined, {}, { count: 0 }]) {
    assert.equal(runHasExpired(empty, NOW), true);
    assert.equal(isLocked(empty, NOW), false);
    assert.equal(secondsUntilUnlock(empty, NOW), 0);
    assert.equal(registerFailure(empty, NOW).count, 1);
  }
});

test('a tally with junk in it does not open the door or throw', () => {
  const junk = { count: 'many', lastAt: 'not a date', lockedUntil: 'nope' };
  assert.equal(isLocked(junk, NOW), false);
  assert.doesNotThrow(() => registerFailure(junk, NOW));
});

test('the lock message rounds up and reads as English', () => {
  assert.match(lockMessage(3600), /about an hour/);
  assert.match(lockMessage(1800), /about 30 minutes/);
  assert.match(lockMessage(61), /about 2 minutes/);
  assert.match(lockMessage(20), /about a minute/);
});

test('the warning never promises an attempt that is not there', () => {
  // Whatever the count, remaining plus count is the cap, and the warning only
  // appears while at least one attempt is genuinely left.
  let tally = null;
  for (let i = 1; i <= MAX_FAILURES; i++) {
    const at = NOW + i * 1000;
    const result = registerFailure(tally, at);
    assert.equal(result.count + result.remaining, MAX_FAILURES);
    if (result.warn) assert.ok(result.remaining > 0, 'warned with nothing left');
    tally = { count: result.count, lastAt: new Date(at), lockedUntil: result.lockedUntil ? new Date(result.lockedUntil) : null };
  }
});
