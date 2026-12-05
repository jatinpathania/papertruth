import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDisplayName, tidyDisplayName, DISPLAY_NAME_MAX } from '../src/models/User.js';

test('an ordinary name is accepted', () => {
  assert.equal(checkDisplayName('Nisha Raghunathan'), null);
});

test('surrounding and repeated whitespace is not a different name', () => {
  assert.equal(tidyDisplayName('  Nisha   Raghunathan  '), 'Nisha Raghunathan');
  assert.equal(checkDisplayName('  Nisha   Raghunathan  '), null);
});

test('an empty name is refused, and so is one made only of spaces', () => {
  assert.match(checkDisplayName(''), /Enter the name/);
  assert.match(checkDisplayName('   '), /Enter the name/);
  assert.match(checkDisplayName(null), /Enter the name/);
  assert.match(checkDisplayName(undefined), /Enter the name/);
});

test('one character is too short', () => {
  assert.match(checkDisplayName('N'), /at least 2/);
});

test('a name is measured after tidying, not before', () => {
  // 'A B' is three characters once collapsed, so the padding must not be what
  // carries it over the line.
  assert.equal(checkDisplayName('A   B'), null);
  assert.match(checkDisplayName(' A '), /at least 2/);
});

test('a name longer than the limit is refused', () => {
  assert.equal(checkDisplayName('a'.repeat(DISPLAY_NAME_MAX)), null);
  assert.match(checkDisplayName('a'.repeat(DISPLAY_NAME_MAX + 1)), /at most/);
});

test('control characters and invisible marks are refused', () => {
  for (const bad of ['Nisha\u0000R', 'Nisha\u0007R', 'Nisha\u007fR', 'Nisha\u200bR', 'Nisha\u202eR']) {
    assert.match(checkDisplayName(bad), /cannot be shown/, JSON.stringify(bad));
  }
});

test('a newline is collapsed away rather than smuggled through', () => {
  // The tidying turns it into a space, so this is a valid two-word name and
  // not a name that draws on two lines.
  assert.equal(tidyDisplayName('Nisha\nRaghunathan'), 'Nisha Raghunathan');
  assert.equal(checkDisplayName('Nisha\nRaghunathan'), null);
});

test('accents, scripts and punctuation people actually have are kept', () => {
  for (const good of ["Ravi O'Neill", 'José Álvarez', 'नीशा रघुनाथन', 'Anne-Marie Dubois']) {
    assert.equal(checkDisplayName(good), null, good);
  }
});
