'use strict';

// Cover image upload parsing (T6.2). `multer` keeps the file in memory only (nothing is
// written to disk); T6.3 hands the buffer to lib/cloudinary.js.
//
// What counts as an image is decided from the file's first bytes, not from the name or the
// type the browser claims, and only JPEG, PNG and WebP are accepted (no SVG, which can carry
// script, and no GIF). The size limit is enforced while the file streams in.
//
// The middleware never fails the request itself. It leaves:
//   req.file         { buffer, mimetype, size } for a good image (mimetype is the detected one)
//   req.uploadError  'too_large' | 'bad_type' | 'invalid' when the upload was refused
// and the route shows the form again with the matching message (UPLOAD_ERROR_KEYS).
// Put the `_csrf` field first and the file last in the form: if the file is refused, the
// fields that came before it are still in req.body, so the CSRF check and the re-shown form work.

const multer = require('multer');

const MAX_COVER_BYTES = 5 * 1024 * 1024;
const MAX_FIELD_BYTES = 1024 * 1024; // a post is at most 100000 characters (about 300 KB in Amharic)
const FIELD_NAME = 'cover';

const UPLOAD_ERROR_KEYS = {
  too_large: 'form.errorCoverSize',
  bad_type: 'form.errorCoverType',
  invalid: 'form.errorCoverInvalid',
};

// Returns the detected type, or null when the bytes are none of the accepted images.
function sniffImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function parseCover() {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_COVER_BYTES, files: 1, fields: 20, parts: 22, fieldSize: MAX_FIELD_BYTES },
  }).single(FIELD_NAME);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    upload(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'too_large' : 'invalid';
        } else {
          // A broken or cut-off body: not our bug to hide, but not a reason to show a stack either.
          req.uploadError = 'invalid';
        }
        req.body = req.body || {};
        return next();
      }
      if (req.file) {
        const type = sniffImageType(req.file.buffer);
        if (!type) {
          req.uploadError = 'bad_type';
          req.file = undefined;
        } else {
          req.file.mimetype = type;
        }
      }
      req.body = req.body || {};
      return next();
    });
  };
}

module.exports = { parseCover, sniffImageType, MAX_COVER_BYTES, MAX_FIELD_BYTES, FIELD_NAME, UPLOAD_ERROR_KEYS };
