'use strict';

// Public pages show the day as "3 December 2026" (day first, so it is never read as month first), in UTC
// so the day never depends on the server's time zone. Not a date (null, invalid) gives ''.
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function formatDay(value) {
  const d = value instanceof Date ? value : new Date(value);
  return value == null || Number.isNaN(d.getTime()) ? '' : dayMonthYear.format(d);
}

module.exports = { formatDay };
