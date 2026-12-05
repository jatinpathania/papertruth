import test from 'node:test';
import assert from 'node:assert/strict';
import { signParams } from '../src/services/cloudinary.js';

// A wrong signature does not fail here — it fails in production, as a refused
// upload, for everyone. So the algorithm is pinned against Cloudinary's own
// published worked examples rather than against our own idea of it.
//
//   https://cloudinary.com/documentation/authentication_signatures
//   https://support.cloudinary.com/hc/en-us/articles/203817991
//
// The rule: every parameter except file, cloud_name, resource_type and
// api_key, sorted by name, joined name=value with &, then the secret appended
// with no separator, then SHA-1.

test('matches the documented timestamp-only example', () => {
  assert.equal(
    signParams({ timestamp: 1315060510 }, 'abcd'),
    'a21ad0f63beb4de2e5575204b79ab90bffb02c10'
  );
});

test('matches the documented public_id + timestamp example', () => {
  assert.equal(
    signParams({ public_id: 'sample_image', timestamp: 1315060510 }, 'abcd'),
    'b4ad47fb4e25c7bf5f92a20089f9db59bc302313'
  );
});

test('parameter order in the object does not change the signature', () => {
  const a = signParams({ timestamp: 1315060510, public_id: 'sample_image' }, 'abcd');
  const b = signParams({ public_id: 'sample_image', timestamp: 1315060510 }, 'abcd');
  assert.equal(a, b, 'the parameters are sorted, not taken as written');
});

test('empty and absent values are left out rather than signed as blank', () => {
  const withBlanks = signParams(
    { public_id: 'sample_image', timestamp: 1315060510, folder: '', eager: null, tags: undefined },
    'abcd'
  );
  assert.equal(withBlanks, 'b4ad47fb4e25c7bf5f92a20089f9db59bc302313');
});

test('a different secret gives a different signature', () => {
  assert.notEqual(
    signParams({ timestamp: 1315060510 }, 'abcd'),
    signParams({ timestamp: 1315060510 }, 'abce')
  );
});

test('a changed parameter gives a different signature', () => {
  assert.notEqual(
    signParams({ public_id: 'sample_image', timestamp: 1315060510 }, 'abcd'),
    signParams({ public_id: 'other_image', timestamp: 1315060510 }, 'abcd')
  );
});
