'use strict';

const express = require('express');
const { t } = require('../lib/strings');
const { markPublic } = require('../lib/public');

// Static Terms and Privacy pages (linked from the footer). All text lives in lib/strings.js.
function legalRouter() {
  const router = express.Router();
  const page = (titleKey, keys) => (req, res) => {
    markPublic(res);
    res.render('pages/legal', { title: t(titleKey), heading: t(titleKey), paragraphs: keys.map((k) => t(k)) });
  };
  router.get('/terms', page('legal.termsTitle', ['legal.termsP1', 'legal.termsP2', 'legal.termsP3', 'legal.termsP4']));
  router.get('/privacy', page('legal.privacyTitle', ['legal.privacyP1', 'legal.privacyP2', 'legal.privacyP3', 'legal.privacyP4', 'legal.privacyP5']));
  return router;
}

module.exports = { legalRouter };
