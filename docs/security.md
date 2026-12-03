# Security checklist (Task 12)

Last reviewed: 2026-12-03. Re-run this review after adding any route.

## T12.3 Every write route

| Method | Route | File | Guard | Rate limit | Ownership / reason |
|---|---|---|---|---|---|
| POST | `/login` | auth.js | none (open, see reason) | by address (AUTH_PATHS) | open: visitors sign in |
| POST | `/forgot-password` | auth.js | none (open, see reason) | by address (AUTH_PATHS) | open: signed-out people |
| POST | `/reset-password` | auth.js | none (open, see reason) | by address (AUTH_PATHS) | open: the emailed link is the credential |
| POST | `/register` | auth.js | none (open, see reason) | by address (AUTH_PATHS) | open: visitors register |
| POST | `/account/edit` | auth.js | requireVerified | per person | writes only `req.user.id` |
| POST | `/logout` | auth.js | none (open, see reason) | none | open: anyone may sign out |
| POST | `/resend-verification` | auth.js | requireLogin | by address (AUTH_PATHS) | open: unconfirmed people need it (login required) |
| POST | `/posts/:id/comments` | community.js | requireVerified | per person | author is `req.user.id`; post must be published |
| POST | `/comments/:id/delete` | community.js | requireVerified | per person | SQL: own comment, or moderator/admin role from the session (never from the request) |
| POST | `/posts/:id/react` | community.js | requireVerified | per person | person is `req.user.id`; post must be published |
| POST | `/write` | write.js | requireVerified | per person | author is `req.user.id`; status and date never read from the form |
| POST | `/posts/:id/publish` | write.js | requireVerified | per person | SQL filters `user_id = $2` |
| POST | `/posts/:id/unpublish` | write.js | requireVerified | per person | SQL filters `user_id = $2` |
| POST | `/posts/:id/edit` | write.js | requireVerified | per person | SQL filters `user_id = $2`; extra fields ignored |
| POST | `/posts/:id/delete` | write.js | requireVerified | per person | SQL filters `user_id = $2` |

`tests/write-routes.test.js` fails if a write route is not classified or lacks `requireVerified`; `tests/security.test.js` fails if a write route has no rate limit; `tests/ownership.test.js` and `tests/community-db.test.js` check the ownership filters.

## T12.1 Content security policy (helmet)

- Helmet defaults, plus `img-src` allows `https://res.cloudinary.com` (covers), plus `style-src 'self'`: no inline styles anywhere. Scripts: `'self'` only, and the site uses none.
- Views contain no `style=`, `<style>`, `<script>` or `on…=` attributes (`tests/security.test.js` enforces it); small helper classes live in `public/css/main.css`.
- Unescaped output (`<%- … %>`) is limited to includes, `renderBody` (escapes first) and a choice between two fixed strings (also enforced by a test).
- Defaults kept: HSTS, `frame-ancestors 'self'`, `form-action 'self'`, `X-Content-Type-Options`, no `X-Powered-By`.

## T12.2 Rate limits

- Sign-in paths: 20 POSTs per 15 minutes per address (`AUTH_PATHS`).
- Comments 10 a minute; likes 30; deleting a comment 30; saving the profile 30; saving, publishing, editing and deleting posts 120, all per signed-in person (counted after the confirmed-email check).
- Not limited: reading pages and `/healthz`. Limits are in memory and reset on restart (one instance).
- Open choice: a stricter cap on image uploads (each one calls Cloudinary). Today an upload counts as one of the 120 a minute.

## T12.4 Uploads

- JPEG, PNG and WebP only, decided from the file's first bytes (not name or claimed type); SVG and GIF refused. 5 MB while streaming, one file, 20 fields, memory only (nothing on disk).
- Cloudinary: signed server-side upload into `qinebet/covers`; only ids inside that folder with plain characters can be removed; the secret is never sent or logged. Delivery URLs are built only from https Cloudinary image URLs.

## T12.5 Errors

- The error handler logs only the message and shows a fixed page (`pages/error.ejs`, `no-store`, `noindex`): 500, or the 4xx status for malformed or oversized requests. No message or stack reaches the browser.

## Accepted for now

- Registration tells a visitor when an email is already taken (the usual trade-off for a clear message). Forgot-password does not reveal whether an email exists.
- A cached page is served without a view being counted.
