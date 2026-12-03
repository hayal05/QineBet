'use strict';

const crypto = require('node:crypto');

const TIMEOUT_MS = 20000;
const FOLDER = 'qinebet/covers';
const MAX_BYTES = 10 * 1024 * 1024;

function uploadUrl(cloudName) {
  return `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`;
}

function destroyUrl(cloudName) {
  return `https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`;
}

// Only images this app uploaded can be removed: the public id must sit inside FOLDER and use plain
// path characters. Anything else is refused before Cloudinary is called.
const COVER_PUBLIC_ID = /^qinebet\/covers\/[A-Za-z0-9_\-.]+$/;

// Cloudinary signature: SHA-1 of the signed parameters sorted by name and
// joined as "a=1&b=2", followed directly by the API secret. `file`, `api_key`,
// `resource_type` and `cloud_name` are never part of it.
function sign(params, apiSecret) {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(toSign + apiSecret).digest('hex');
}

// Returns { configured, upload, remove }.
// `upload({ buffer, mimetype })` sends one image to Cloudinary (the only upload
// path) and resolves to { url, publicId }: the two values stored on the post.
// It throws if Cloudinary is not configured, refuses the file or cannot be
// reached. The API secret is used only to sign and is never sent or logged.
// File type and size are checked before this is called (T6.2); the size check
// here is a last guard.
// `remove(publicId)` (T6.5) deletes one stored cover with a signed `destroy` request. It resolves when
// Cloudinary says the image is gone or was already gone, and throws otherwise. Callers treat it as
// best effort: a failed removal must never fail the person's save or delete.
function createCloudinary(config, fetchImpl = fetch, now = () => Date.now()) {
  const configured = Boolean(config.cloudName && config.cloudApiKey && config.cloudApiSecret);

  async function upload({ buffer, mimetype }) {
    if (!configured) throw new Error('Image upload is not configured (CLOUDINARY_* is not set)');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Image upload needs a file');
    if (buffer.length > MAX_BYTES) throw new Error('Image is too large to upload');

    const timestamp = String(Math.floor(now() / 1000));
    const signed = { folder: FOLDER, timestamp };

    const form = new FormData();
    form.set('file', new Blob([buffer], { type: mimetype || 'application/octet-stream' }), 'cover');
    form.set('api_key', config.cloudApiKey);
    form.set('timestamp', timestamp);
    form.set('folder', FOLDER);
    form.set('signature', sign(signed, config.cloudApiSecret));

    let res;
    try {
      res = await fetchImpl(uploadUrl(config.cloudName), {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new Error(`Could not reach Cloudinary: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data && data.error && typeof data.error.message === 'string' ? `: ${data.error.message.slice(0, 200)}` : '';
      throw new Error(`Cloudinary refused the image (HTTP ${res.status}${detail})`);
    }
    if (typeof data.secure_url !== 'string' || !data.secure_url.startsWith('https://') || typeof data.public_id !== 'string' || !data.public_id) {
      throw new Error('Cloudinary gave an unexpected answer');
    }
    return { url: data.secure_url, publicId: data.public_id };
  }

  async function remove(publicId) {
    if (!configured) throw new Error('Image removal is not configured (CLOUDINARY_* is not set)');
    if (typeof publicId !== 'string' || !COVER_PUBLIC_ID.test(publicId)) throw new Error('Refusing to remove an image outside the cover folder');

    const timestamp = String(Math.floor(now() / 1000));
    const form = new FormData();
    form.set('public_id', publicId);
    form.set('api_key', config.cloudApiKey);
    form.set('timestamp', timestamp);
    form.set('signature', sign({ public_id: publicId, timestamp }, config.cloudApiSecret));

    let res;
    try {
      res = await fetchImpl(destroyUrl(config.cloudName), {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new Error(`Could not reach Cloudinary: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data && data.error && typeof data.error.message === 'string' ? `: ${data.error.message.slice(0, 200)}` : '';
      throw new Error(`Cloudinary refused to remove the image (HTTP ${res.status}${detail})`);
    }
    // 'not found' means it is already gone, which is the state we wanted.
    if (data.result !== 'ok' && data.result !== 'not found') throw new Error('Cloudinary gave an unexpected answer');
  }

  return { configured, upload, remove };
}

// Delivery URL for a stored cover (T6.4). The stored value is the plain upload URL; this adds
// Cloudinary's automatic format and quality (`f_auto,q_auto`) and a width cap (`c_limit` never
// enlarges), so phones get small files. Only a https Cloudinary image URL is accepted, and the width
// must be one of WIDTHS, so nothing arbitrary can be put into a page. Anything else gives ''
// (the view then shows no image). The URL is built from the stored string only, never from a request.
const WIDTHS = [320, 640, 960, 1280];
const UPLOAD_URL = /^(https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/image\/upload\/)(v\d+\/[A-Za-z0-9_\-\/.]+)$/;

function deliveryUrl(url, width = 960) {
  if (typeof url !== 'string' || !WIDTHS.includes(width)) return '';
  const m = UPLOAD_URL.exec(url);
  return m ? `${m[1]}f_auto,q_auto,c_limit,w_${width}/${m[2]}` : '';
}

// `srcset` text for the same image at every width, or '' for an unusable URL.
function deliverySrcset(url) {
  return WIDTHS.map((w) => [deliveryUrl(url, w), w]).filter(([u]) => u).map(([u, w]) => `${u} ${w}w`).join(', ');
}

module.exports = { deliveryUrl, deliverySrcset, WIDTHS, createCloudinary, sign, uploadUrl, destroyUrl, FOLDER, MAX_BYTES };
