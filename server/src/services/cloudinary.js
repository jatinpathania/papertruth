import crypto from 'node:crypto';
import { env } from '../config/env.js';

// Cloudinary, without the SDK. A signed upload needs one SHA-1 and a delivery
// URL is string concatenation, so a dependency would buy nothing and cost a
// megabyte in a serverless bundle.
//
// The browser uploads straight to Cloudinary rather than through this API.
// A Vercel function has a 4.5MB request limit and a short timeout, and there
// is no reason for a photo to make a detour through it. What the browser is
// NOT trusted with is where the image ends up: this file picks the public id
// from the user's own id, signs only that, and builds the stored URL itself.
// A client that uploads somewhere else simply has nothing to show for it.

export const cloudinaryConfigured = Boolean(
  env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret
);

export const AVATAR_FOLDER = 'papertruth/avatars';

export const avatarPublicId = (userId) => `${AVATAR_FOLDER}/${userId}`;

// Cloudinary's rule: every parameter except file, cloud_name, resource_type
// and api_key, sorted by name, joined as a query string, then the secret
// appended and the whole thing hashed.
export function signParams(params, secret) {
  const payload = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(payload + secret).digest('hex');
}

// What the browser needs to upload one avatar, and nothing more: the ticket is
// for one public id, and it goes stale with the timestamp.
export function avatarUploadTicket(userId, now = Date.now()) {
  const timestamp = Math.floor(now / 1000);
  const params = {
    invalidate: 'true',
    overwrite: 'true',
    public_id: avatarPublicId(userId),
    timestamp
  };
  return {
    cloudName: env.cloudinaryCloudName,
    apiKey: env.cloudinaryApiKey,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.cloudinaryCloudName}/image/upload`,
    publicId: params.public_id,
    timestamp,
    invalidate: params.invalidate,
    overwrite: params.overwrite,
    signature: signParams(params, env.cloudinaryApiSecret)
  };
}

// Square, face-aware, and served in whatever format the browser prefers. Built
// here so the stored URL is ours rather than whatever the client reported.
export function avatarUrl(userId, version) {
  const v = `${version}`.replace(/\D/g, '');
  if (!v) return null;
  return (
    `https://res.cloudinary.com/${env.cloudinaryCloudName}/image/upload` +
    `/c_fill,g_face,w_256,h_256,q_auto,f_auto/v${v}/${avatarPublicId(userId)}`
  );
}

// One image per user, overwritten on every upload, so removing a picture is a
// single destroy rather than a hunt for orphans.
export async function destroyAvatar(userId, { fetchImpl = fetch } = {}) {
  if (!cloudinaryConfigured) return false;
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { invalidate: 'true', public_id: avatarPublicId(userId), timestamp };
  const body = new URLSearchParams({
    ...params,
    api_key: env.cloudinaryApiKey,
    signature: signParams(params, env.cloudinaryApiSecret)
  });
  try {
    const res = await fetchImpl(
      `https://api.cloudinary.com/v1_1/${env.cloudinaryCloudName}/image/destroy`,
      { method: 'POST', body }
    );
    const payload = await res.json().catch(() => null);
    // "not found" is the state we wanted anyway.
    return payload?.result === 'ok' || payload?.result === 'not found';
  } catch {
    // The picture is already gone from the account's point of view; failing the
    // whole request because Cloudinary was unreachable would be worse.
    return false;
  }
}
