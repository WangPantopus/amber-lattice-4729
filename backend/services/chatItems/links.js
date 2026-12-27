'use strict';

/** A Pantopus address in a message is the thing it opens: the same card as sending it (services/chatItems). */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { UUID } = require('./shape');
const { allKinds } = require('./kinds');

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;
const OUR_HOSTS = new Set(['pantopus.com', 'www.pantopus.com']);

/** Also the address this server's own web app answers at (staging, a local run). */
function isOurs(host) {
  if (OUR_HOSTS.has(host.toLowerCase().replace(/:\d+$/, ''))) return true;
  try { return new URL(process.env.APP_URL || '').host.toLowerCase() === host.toLowerCase(); } catch { return false; }
}

/** A link without the punctuation a sentence ends it with. Counted from the end: a pattern takes far longer on a run of ")". */
function withoutEnding(link) {
  let end = link.length;
  while (end > 0 && '.,!?;:)]}'.includes(link[end - 1])) end -= 1;
  return link.slice(0, end);
}

/** The first link in `text`, without the punctuation a sentence ends it with. Null when there is none. */
function firstLink(text) {
  const found = withoutEnding(URL_IN_TEXT.exec(String(text || ''))?.[0] || '');
  if (!found) return null;
  try { return new URL(found); } catch { return null; }
}

/**
 * What a Pantopus address points to, read from the address alone: { kind, id }, or { kind, name } for an address that
 * names a thing by its username or slug (`idsForNames`). Null for any other address.
 */
function refFromLink(url) {
  if (!url || !isOurs(url.host)) return null;
  const segments = url.pathname.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  for (const kind of allKinds()) {
    const id = kind.linkId?.(segments, url.searchParams);
    if (id) return { kind: kind.kind, id };
    const name = kind.linkName?.(segments, url.searchParams);
    if (name) return { kind: kind.kind, name };
  }
  return null;
}

const NAMED = {
  business: (names) => ['User', 'username', names],
  person: (names) => ['User', 'username', names],
  booking_page: (names) => ['BookingPage', 'slug', names],
  beacon: (names) => ['PublicPersona', 'handle_normalized', names.map((name) => name.toLowerCase())],
  story: (names) => ['around_you_stories', 'slug', names.map((name) => name.split('/').pop())],
};

/** The ids behind the names these refs carry; a name nobody has is left out. Throws on a failed read. */
async function withIds(refs) {
  const wanted = new Map();
  for (const ref of refs) if (!ref.id && ref.name) wanted.set(ref.kind, [...(wanted.get(ref.kind) || []), ref.name]);
  const found = new Map();
  await Promise.all([...wanted].map(async ([kind, names]) => {
    const [table, column, values] = NAMED[kind](names);
    const { data, error } = await supabaseAdmin.from(table).select(`id, ${column}`).in(column, [...new Set(values)].slice(0, 100));
    if (error) throw error;
    values.forEach((value, index) => {
      const row = (data || []).find((one) => one[column] === value);
      if (row) found.set(`${kind}:${names[index]}`, String(row.id));
    });
  }));
  return refs.map((ref) => (ref.id ? ref : { kind: ref.kind, id: found.get(`${ref.kind}:${ref.name}`) || null })).map((ref) => (ref.id ? ref : null));
}

/** Whether a client may name this: a kind that is on here, and an id. */
const isRef = (ref) => Boolean(ref) && typeof ref.kind === 'string' && UUID.test(String(ref.id || ''));

module.exports = { firstLink, refFromLink, withIds, isRef, isOurs };
