// Turning whatever came out of a camera roll into one small square, and
// sending it straight to Cloudinary.
//
// The file never passes through our API. A serverless function has a 4.5MB
// request limit and a short timeout, and a photo has no reason to make that
// detour — the server issues a signed ticket for one exact destination, and
// the browser uploads to it directly.

export const OUTPUT_SIZE = 512;
export const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
export const ACCEPTED = 'image/png,image/jpeg,image/webp,image/gif,image/avif';

export function describeFileProblem(file) {
  if (!file) return 'Choose an image first';
  if (!file.type.startsWith('image/')) return 'That file is not an image';
  if (file.size > MAX_SOURCE_BYTES) {
    return `That image is ${Math.round(file.size / 1048576)}MB — pick one under ${Math.round(MAX_SOURCE_BYTES / 1048576)}MB`;
  }
  return null;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That image could not be read'));
    };
    image.src = url;
  });
}

// A centre square, redrawn at a fixed size. Doing it here rather than letting
// Cloudinary crop means a 12MB phone photo leaves the device as about 80KB,
// which is the difference between an upload that works on college wifi and
// one that does not.
export async function squareCrop(file, size = OUTPUT_SIZE) {
  const image = await loadImage(file);
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  if (!side) throw new Error('That image could not be read');

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size
  );

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  if (!blob) throw new Error('That image could not be prepared');
  return blob;
}

// fetch cannot report upload progress, and a photo on a slow connection needs
// a bar rather than a spinner, so this one call stays on XMLHttpRequest.
export function putToCloudinary(blob, ticket, { onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', blob, 'avatar.jpg');
    form.append('api_key', ticket.apiKey);
    form.append('timestamp', ticket.timestamp);
    form.append('public_id', ticket.publicId);
    form.append('overwrite', ticket.overwrite);
    form.append('invalidate', ticket.invalidate);
    form.append('signature', ticket.signature);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', ticket.uploadUrl);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onerror = () => reject(new Error('The upload could not reach Cloudinary'));
    xhr.ontimeout = () => reject(new Error('The upload timed out'));
    xhr.onload = () => {
      let payload = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        /* handled below */
      }
      if (xhr.status >= 200 && xhr.status < 300 && payload?.version) {
        resolve({ version: `${payload.version}` });
        return;
      }
      reject(new Error(payload?.error?.message || `The upload was refused (${xhr.status})`));
    };
    xhr.timeout = 60000;
    xhr.send(form);
  });
}
