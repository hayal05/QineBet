'use strict';

const { MAX_PASSWORD_LENGTH } = require('./password');
const { cleanText, cleanTitle } = require('./text');

const MIN_PASSWORD_LENGTH = 8;
const MAX_DISPLAY_NAME = 60; // users_display_name_length
const MAX_EMAIL = 254;       // users_email_length
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHARS = /\p{Cc}/u;

function text(value) {
  return typeof value === 'string' ? value : '';
}

const MAX_BIO = 500; // users_bio_length
// Posts (006_posts.sql). Counted in characters, like the database.
const MAX_TITLE = 200;
const MAX_POST_BODY = 100000;
const POST_TYPES = ['poem', 'story', 'essay'];
const POST_LANGUAGES = ['am', 'en'];

// Error key for a trimmed display name, or null. Lengths count characters.
function displayNameError(displayName) {
  const length = [...displayName].length;
  return length < 1 || length > MAX_DISPLAY_NAME || CONTROL_CHARS.test(displayName) ? 'form.errorDisplayName' : null;
}

// Returns an error key from lib/strings.js, or null when the password is fine.
function passwordError(password) {
  if (password.length < MIN_PASSWORD_LENGTH) return 'form.errorPasswordShort';
  if (password.length > MAX_PASSWORD_LENGTH) return 'form.errorPasswordLong';
  return null;
}

// Checks the new-password field of the reset form (T4.2). Same rules as registration.
function validateNewPassword(body) {
  const input = body && typeof body === 'object' ? body : {};
  const password = text(input.password);
  return { password, error: passwordError(password) };
}

// Checks the profile form (T4.4). Browsers send line breaks as CRLF; they are
// stored as a single LF so a bio counts the same characters the person sees.
// Line breaks are the only control characters allowed in a bio. Returns cleaned
// values and an object of error keys (empty when everything is fine).
function validateProfile(body) {
  const input = body && typeof body === 'object' ? body : {};
  const displayName = text(input.display_name).trim();
  const bio = text(input.bio).replace(/\r\n?/g, '\n').trim();

  const errors = {};
  if (displayNameError(displayName)) errors.display_name = 'form.errorDisplayName';
  if ([...bio].length > MAX_BIO || CONTROL_CHARS.test(bio.replace(/\n/g, ''))) errors.bio = 'form.errorBio';
  return { values: { display_name: displayName, bio }, errors };
}

// Checks the write form (T5.5). Title and body are cleaned first (lib/text.js) and the
// lengths are checked on the cleaned values, counted in characters like char_length.
// A draft may have an empty body (publishing will require one, T5.6). The category is
// only checked for shape here (digits that fit a bigint); that it exists is decided by
// the foreign key when the row is inserted. Returns cleaned values and an object of
// error keys (empty when everything is fine). Never throws on odd input.
function validatePost(body) {
  const input = body && typeof body === 'object' ? body : {};
  const title = cleanTitle(input.title);
  const postBody = cleanText(input.body);
  const type = text(input.type);
  const language = text(input.language);
  const categoryId = text(input.category_id).trim();

  const errors = {};
  const titleLength = [...title].length;
  if (titleLength < 1 || titleLength > MAX_TITLE) errors.title = 'form.errorPostTitle';
  if (!POST_TYPES.includes(type)) errors.type = 'form.errorPostType';
  if (!POST_LANGUAGES.includes(language)) errors.language = 'form.errorPostLanguage';
  if (!/^[1-9]\d{0,14}$/.test(categoryId)) errors.category_id = 'form.errorPostCategory';
  if ([...postBody].length > MAX_POST_BODY) errors.body = 'form.errorPostBody';
  return { values: { title, body: postBody, type, language, category_id: categoryId }, errors };
}

// Checks the registration form. Returns cleaned values (never the password)
// and an object of error keys (empty when everything is fine). Error values are
// string keys from lib/strings.js. Lengths count characters, like the database.
function validateRegistration(body) {
  const input = body && typeof body === 'object' ? body : {};
  const displayName = text(input.display_name).trim();
  const email = text(input.email).trim().toLowerCase();
  const password = text(input.password);

  const errors = {};
  if (displayNameError(displayName)) errors.display_name = 'form.errorDisplayName';
  if (email.length < 3 || email.length > MAX_EMAIL || !EMAIL_PATTERN.test(email)) {
    errors.email = 'form.errorEmail';
  }
  const passwordProblem = passwordError(password);
  if (passwordProblem) errors.password = passwordProblem;

  return { values: { display_name: displayName, email }, password, errors };
}

module.exports = { validateRegistration, validateNewPassword, validateProfile, validatePost, MAX_BIO, MAX_TITLE, MAX_POST_BODY, POST_TYPES, POST_LANGUAGES, MIN_PASSWORD_LENGTH, MAX_DISPLAY_NAME, MAX_EMAIL, EMAIL_PATTERN };
