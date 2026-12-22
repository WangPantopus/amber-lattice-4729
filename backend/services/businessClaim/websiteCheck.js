'use strict';

// "Check your website" on the business file: the business's own website, read once when its owner asks, and only the
// lines it says differently from the page: its phone, email and opening hours, and its description while the page has
// none. Nothing is saved here. Each line the owner takes goes through the save it always had: a `fix` on the file, or
// the location's weekly hours. A line the owner hid stays out of it.

const { checkBusinessPermission } = require('../../utils/businessPermissions');
const { normalizeUsNumber } = require('../fastCheck/phoneProvider');
const { weeklyHoursProblem } = require('../scheduling/businessHours');
const sources = require('./sources');
const { displayPhone } = require('./proofs');
const { ClaimError } = require('./evidence');
const { loadBusiness, readFile, hoursText, addressText } = require('./businessFile');

const NOT_READ = {
  robots_disallowed: 'Your website asks apps not to read it, so we didn\'t.',
  timeout: 'Your website took too long to answer. Try again in a minute.',
  not_html: 'That address isn\'t a web page we can read. Check your website line.',
};
const NOT_OPENED = 'We couldn\'t open your website. Check its address, or try again later.';

/** The open times of a week, whatever order or closed days its rows come with. */
const openTimes = (rows) => (rows || []).filter((row) => !row.is_closed && row.open_time && row.close_time)
  .map((row) => `${row.day_of_week} ${String(row.open_time).slice(0, 5)} ${String(row.close_time).slice(0, 5)}`).sort().join('|');

/** The website's address when it is another place than the page's: a branch's, a head office's, or a new one. */
function otherAddress(site, location) {
  if (!site?.street || !location?.address) return null;
  const number = (street) => (/^\s*(\d+)/.exec(String(street)) || [])[1] || null;
  const zip = (value) => String(value || '').slice(0, 5);
  const differs = (a, b) => Boolean(a && b && a !== b);
  return differs(number(site.street), number(location.address)) || differs(zip(site.zipcode), zip(location.zipcode))
    ? addressText(site) : null;
}

/**
 * POST /:businessId/file/website-check → { website, read, read_at, message, changes }. `changes`: what the website says
 * differently, [{ key, label, now, found, value }], hours with { location_id, hours } (rows the hours save takes) in
 * place of `value`. `message`: one sentence, when there is something to say beside the changes.
 */
async function checkWebsite(businessUserId, actorUserId, { signal } = {}) {
  const [file, business, mayEditHours] = await Promise.all([
    readFile(businessUserId),
    loadBusiness(businessUserId),
    checkBusinessPermission(businessUserId, actorUserId, 'hours.edit').then((access) => access.hasAccess, () => false),
  ]);
  const line = (key) => file.lines.find((entry) => entry.key === key) || { key, status: 'missing', value: null };
  const url = line('website').status === 'hidden' ? null : line('website').value;
  if (!url) throw new ClaimError(422, 'no_website', 'Add your website first, then check it here.');

  const { value: read } = await sources.call('enrichment', 'enrichFromWebsite', [{
    url, userId: actorUserId, signal, ai: false,
    known: { phone_e164: normalizeUsNumber(line('public_phone').value), city: business.location?.city || null },
  }], null);
  const answer = { website: url, read: Boolean(read?.website?.fetched), read_at: read?.website?.fetched_at || null,
    message: null, changes: [] };
  if (!answer.read) return { ...answer, message: NOT_READ[read?.website?.reason] || NOT_OPENED };

  const said = (key) => read.fields.find((field) => field.key === key)?.value ?? null;
  const compared = [];
  const compare = (key, found, same, rest) => {
    const { label, value: now, status } = line(key);
    if (!found || status === 'hidden') return;
    compared.push(key);
    if (!same(now)) answer.changes.push({ key, label, now: now ?? null, found, ...rest });
  };

  // A phone and hours belong to a place: a website about another address says nothing about this one's.
  const elsewhere = otherAddress(said('address'), business.location);
  if (!elsewhere) {
    const phone = normalizeUsNumber(said('public_phone'));
    compare('public_phone', phone && displayPhone(phone), (now) => normalizeUsNumber(now) === phone, { value: displayPhone(phone) });
  }
  const email = said('public_email')?.toLowerCase();
  compare('public_email', email, (now) => String(now || '').trim().toLowerCase() === email, { value: email });
  // The owner's own words stay: a website's one line about itself only fills an empty description.
  if (line('description').status === 'missing') {
    const description = said('description');
    compare('description', description, () => false, { value: description });
  }
  const hours = read.suggested_hours.map(({ day_of_week, open_time, close_time, is_closed }) => (
    is_closed ? { day_of_week, is_closed } : { day_of_week, is_closed, open_time, close_time }));
  const locationId = business.profile.primary_location_id;
  if (!elsewhere && mayEditHours && locationId && hours.length && !weeklyHoursProblem(hours)) {
    compare('hours', hoursText(hours), () => openTimes(business.hours) === openTimes(hours), { location_id: locationId, hours });
  }

  if (elsewhere) {
    answer.message = `Your website gives another address, ${elsewhere}. If you moved, change it in Locations & Hours first.`;
  } else if (!compared.length) {
    answer.message = 'Your website doesn\'t give a phone, an email or hours in a way we can read.';
  } else if (!answer.changes.length) {
    answer.message = 'Your page already says what your website says.';
  }
  return answer;
}

module.exports = { checkWebsite };
