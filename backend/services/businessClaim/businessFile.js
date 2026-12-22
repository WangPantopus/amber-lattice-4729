'use strict';

// "Your business file" (contract §5.4, board F1): every public fact Pantopus holds about the business, each with its
// source, the date it was read and the owner's answer (confirmed, fixed, hidden). The answers live, dated, in
// BusinessProfile.attributes.file_overrides. A fix or a hide changes the profile field the page shows, never the
// record or the listing; licence, bond and insurance lines (and the other official ones) can be confirmed only.

const supabaseAdmin = require('../../config/supabaseAdmin');
const { writeAuditLog } = require('../../utils/businessPermissions');
const { calculateAndStoreCompleteness } = require('../../utils/businessCompleteness');
const sources = require('./sources');
const { displayPhone, domainOf, isoDay, httpsUrl, recordFromCatalog } = require('./proofs');
const { linkedRecordCandidates } = require('./ladder');
const { ClaimError } = require('./evidence');
const { lineKeys, publicResponse } = require('./trust');

const RESPONSE_MAX = 280;

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const OFFICIAL_KINDS = new Set(['licence', 'bond', 'insurance', 'registration', 'nonprofit', 'health_credential', 'carrier']);

// The lines the owner can fix or hide, and the profile field each one writes.
const EDITABLE = {
  description: { label: 'Description', column: 'description', canHide: false, max: 2000 },
  public_phone: { label: 'Phone', column: 'public_phone', canHide: true, max: 30 },
  public_email: { label: 'Email', column: 'public_email', canHide: true, max: 254 },
  website: { label: 'Website', column: 'website', canHide: true, max: 200 },
};
const READ_ONLY = {
  name: 'Name',
  categories: 'Categories',
  address: 'Address',
  hours: 'Hours',
};

const day = isoDay;
const blank = (value) => value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);

function hoursText(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  return [...rows].sort((a, b) => a.day_of_week - b.day_of_week)
    .map((h) => (h.is_closed ? `${DAY_NAMES[h.day_of_week]} closed`
      : `${DAY_NAMES[h.day_of_week]} ${String(h.open_time).slice(0, 5)}–${String(h.close_time).slice(0, 5)}`))
    .join(', ');
}

const addressText = (a) => (a && a.street ? [a.street, a.city, [a.state, a.zipcode].filter(Boolean).join(' ')]
  .filter(Boolean).join(', ') : null);

async function loadBusiness(businessUserId) {
  const [{ data: user, error: userError }, { data: profile, error: profileError }] = await Promise.all([
    supabaseAdmin.from('User').select('name').eq('id', businessUserId).maybeSingle(),
    supabaseAdmin.from('BusinessProfile')
      .select('description, public_phone, public_email, website, categories, attributes, primary_location_id, updated_at')
      .eq('business_user_id', businessUserId).maybeSingle(),
  ]);
  if (userError || profileError) throw userError || profileError;
  if (!profile) throw new ClaimError(404, 'not_found', 'We couldn\'t find that business.');
  let location = null;
  let hours = [];
  if (profile.primary_location_id) {
    const [{ data: loc }, { data: rows }] = await Promise.all([
      supabaseAdmin.from('BusinessLocation').select('address, city, state, zipcode, updated_at')
        .eq('id', profile.primary_location_id).maybeSingle(),
      supabaseAdmin.from('BusinessHours').select('day_of_week, open_time, close_time, is_closed')
        .eq('location_id', profile.primary_location_id),
    ]);
    location = loc || null;
    hours = rows || [];
  }
  return { user, profile, location, hours };
}

/** What the linked listing and records say, per line key: { value, source, source_label, checked_on, official }. */
async function sourceFacts(businessUserId, profile) {
  const facts = {};
  const put = (key, fact) => { if (!facts[key] && fact.value != null && fact.value !== '') facts[key] = fact; };
  const { data: linked } = await supabaseAdmin.from('PublicBusinessRecord').select('id')
    .eq('business_user_id', businessUserId).limit(8);
  const records = (await Promise.all((linked || []).map((r) => sources.call('records', 'getRecord', [r.id], null))))
    .map((r) => r.value).filter(Boolean);
  for (const record of records) {
    const base = { source: record.source, source_label: record.source_label || 'Public record',
      checked_on: record.checked_on || day(record.fetched_at), official: true };
    put('name', { value: record.name, ...base });
    if (record.website_domain) put('website', { value: `https://${record.website_domain}`, ...base });
    if (!record.is_home_like && !record.is_individual && record.address) {
      put('address', { value: addressText({ street: record.address, city: record.city, state: record.state,
        zipcode: record.zipcode }), ...base });
    }
  }
  const pantopusId = profile.attributes?.catalog_ids?.pantopus_id;
  let catalogPlace = null;
  if (pantopusId) {
    const { value: place } = await sources.call('catalog', 'byId', [pantopusId], null);
    catalogPlace = place || null;
    if (place) {
      const reg = recordFromCatalog(place);
      if (reg && !records.length) {
        const regBase = { source: reg.source, source_label: reg.source_label || 'Public record',
          checked_on: reg.checked_on || day(place.source_date), official: true };
        put('name', { value: reg.name, ...regBase });
        if (reg.website_domain) put('website', { value: `https://${reg.website_domain}`, ...regBase });
        if (!reg.is_home_like && !reg.is_individual && reg.address) {
          put('address', { value: addressText({ street: reg.address, city: reg.city, state: reg.state,
            zipcode: reg.zipcode }), ...regBase });
        }
      }
      if (place.has_place_listing !== false) {
        const base = { source: place.source || 'overture', source_label: place.source_label || 'Business listing',
          checked_on: day(place.source_date), official: false };
        put('name', { value: place.name, ...base });
        if (place.phone_e164) put('public_phone', { value: displayPhone(place.phone_e164), ...base });
        if (httpsUrl(place.website)) put('website', { value: httpsUrl(place.website), ...base });
        if (!place.home_like && place.street) {
          put('address', { value: addressText({ street: place.street, city: place.city, state: place.state,
            zipcode: place.zipcode }), ...base });
        }
        if (place.hours?.length) put('hours', { value: hoursText(place.hours), ...base });
        const categories = place.categories?.length ? place.categories : place.category ? [place.category] : [];
        if (categories.length) put('categories', { value: categories.join(', '), ...base });
      }
    }
  }
  return { facts, records, catalogPlace };
}

/** The profile's own value of a line, as text. */
function ownValue(key, { user, profile, location, hours }) {
  switch (key) {
    case 'name': return user?.name || null;
    case 'categories': return blank(profile.categories) ? null : profile.categories.join(', ');
    case 'address': return location ? addressText({ street: location.address, city: location.city,
      state: location.state, zipcode: location.zipcode }) : null;
    case 'hours': return hoursText(hours);
    case 'public_phone': return blank(profile.public_phone) ? null : (displayPhone(profile.public_phone) || profile.public_phone);
    default: return blank(profile[key]) ? null : profile[key];
  }
}

const sameText = (a, b) => String(a || '').trim().toLowerCase().replace(/\s+/g, ' ')
  === String(b || '').trim().toLowerCase().replace(/\s+/g, ' ');

function lineFor(key, label, business, fact, override, { canFix, canHide }) {
  const hidden = override?.state === 'hidden';
  // A hidden line is off the page but still the team's: the file shows what was hidden.
  const hiddenValue = hidden && override.value_before != null
    ? (key === 'public_phone' ? displayPhone(override.value_before) || String(override.value_before) : String(override.value_before))
    : null;
  const owner = hidden ? hiddenValue : ownValue(key, business);
  const sourceValue = fact?.value ?? null;
  let status;
  if (hidden) status = 'hidden';
  else if (override?.state === 'fixed') status = 'fixed';
  else if (override?.state === 'confirmed' && (override.value == null || sameText(override.value, owner ?? sourceValue))) status = 'confirmed';
  else status = owner || sourceValue ? 'found' : 'missing';
  // Where the line's fact came from. A fixed line keeps its fact's source and date (the page shows the owner's
  // answer over it); a line only the owner gave says "You".
  const fromSource = fact && (status === 'fixed' || !owner || sameText(owner, sourceValue)
    || (key === 'website' && domainOf(owner) && domainOf(owner) === domainOf(sourceValue)));
  return {
    key,
    label,
    value: owner ?? sourceValue,
    source: fromSource ? fact.source : owner ? 'owner' : null,
    source_label: fromSource ? fact.source_label : owner ? 'You' : null,
    checked_on: fromSource ? fact.checked_on : null,
    status,
    official: Boolean(fromSource && fact.official && status !== 'fixed'),
    can_fix: canFix,
    can_hide: canHide,
    source_value: sourceValue,
    owner_value: owner,
    at: override?.at || null,
  };
}

/** The file (GET /:businessId/file). */
async function readFile(businessUserId) {
  const business = await loadBusiness(businessUserId);
  const overrides = business.profile.attributes?.file_overrides || {};
  const { facts, catalogPlace } = await sourceFacts(businessUserId, business.profile);
  const lines = [];
  for (const [key, label] of Object.entries(READ_ONLY)) {
    lines.push(lineFor(key, label, business, facts[key], overrides[key], { canFix: false, canHide: false }));
  }
  for (const [key, rule] of Object.entries(EDITABLE)) {
    lines.push(lineFor(key, rule.label, business, facts[key], overrides[key], { canFix: true, canHide: rule.canHide }));
  }
  // No `today`: the records module takes the day in the record's own state, as YYYY-MM-DD (a Date never matched).
  let { value: trust } = await sources.call('records', 'trustLinesFor', [businessUserId, {}], null);
  if ((!trust || !trust.trust_lines?.length) && catalogPlace?.registry) {
    const reg = recordFromCatalog(catalogPlace);
    if (reg) {
      const res = await sources.call('records', 'trustLinesForRecord', [reg, {}], null);
      if (res.value?.trust_lines?.length) trust = res.value;
    }
  }
  const trustLines = trust?.trust_lines || [];
  const keys = lineKeys(trustLines);
  for (const [i, line] of trustLines.entries()) {
    const key = keys[i];
    const override = overrides[key];
    lines.push({
      key, label: line.kind[0].toUpperCase() + line.kind.slice(1), value: line.text, source: line.kind,
      source_label: line.source_label || trust.trust_source || null, checked_on: line.checked_on || trust.trust_checked_on || null,
      status: override?.state === 'confirmed' ? 'confirmed' : 'found', official: true, can_fix: false, can_hide: false,
      can_respond: true, response: publicResponse(override),
      state: line.state, source_value: line.text, owner_value: null, at: override?.at || null,
    });
  }
  const ats = Object.values(overrides).map((o) => o?.at).filter(Boolean).sort();
  return {
    lines,
    records: await linkedRecordCandidates(businessUserId),
    updated_at: ats[ats.length - 1] || business.profile.updated_at || null,
  };
}

function cleanValue(key, value) {
  const rule = EDITABLE[key];
  const text = String(value ?? '').trim();
  if (!text) throw new ClaimError(400, 'bad_value', 'Type the right value, or hide the line instead.');
  if (text.length > rule.max) throw new ClaimError(400, 'bad_value', 'That\'s too long.');
  if (key === 'public_email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
    throw new ClaimError(400, 'bad_value', 'That doesn\'t look like an email address.');
  }
  if (key === 'website' && !domainOf(text)) throw new ClaimError(400, 'bad_value', 'That doesn\'t look like a website.');
  return key === 'website' && !/^https?:\/\//i.test(text) ? `https://${text}` : text;
}

/** PATCH /:businessId/file { key, action: 'confirm'|'fix'|'hide'|'unhide', value? }: answers the file again. */
async function changeFile(businessUserId, actorUserId, { key, action, value }) {
  if (!['confirm', 'fix', 'hide', 'unhide', 'respond', 'unrespond'].includes(action)) {
    throw new ClaimError(400, 'bad_action', 'Choose confirm, fix, hide, unhide, respond or unrespond.');
  }
  const current = await readFile(businessUserId);
  const line = current.lines.find((l) => l.key === key);
  if (!line) throw new ClaimError(404, 'not_found', 'That line isn\'t in your business file.');
  if (action === 'fix' && !line.can_fix) {
    throw new ClaimError(422, 'cannot_fix', line.official && OFFICIAL_KINDS.has(line.source)
      ? 'This line comes from an official record. You can confirm it; to change it, contact the agency that keeps it.'
      : 'Change this one from your business\'s profile.');
  }
  if ((action === 'hide' || action === 'unhide') && !line.can_hide) {
    throw new ClaimError(422, 'cannot_hide', 'This line can\'t be hidden.');
  }
  if ((action === 'respond' || action === 'unrespond') && !line.can_respond) {
    throw new ClaimError(422, 'cannot_respond', 'You can answer only an official record\'s line.');
  }
  let responseText = null;
  if (action === 'respond') {
    // Plain text on one line: no control characters, spaces collapsed.
    responseText = String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!responseText) throw new ClaimError(400, 'bad_value', 'Write a short answer, or remove it instead.');
    if (responseText.length > RESPONSE_MAX) {
      throw new ClaimError(400, 'bad_value', `Keep your answer to ${RESPONSE_MAX} characters.`);
    }
  }

  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile')
    .select('attributes, description, public_phone, public_email, website')
    .eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw error;
  const attributes = { ...(profile?.attributes || {}) };
  const overrides = { ...(attributes.file_overrides || {}) };
  const at = new Date().toISOString();
  const profileChanges = {};
  const column = EDITABLE[key]?.column;

  if (action === 'confirm') {
    const kept = overrides[key]?.response ? { response: overrides[key].response } : {};
    overrides[key] = { ...kept, state: 'confirmed', value: line.value ?? line.source_value, at, by: actorUserId };
    if (column && blank(line.owner_value) && line.source_value) profileChanges[column] = line.source_value;
  } else if (action === 'fix') {
    const fixed = cleanValue(key, value);
    overrides[key] = { state: 'fixed', value: fixed, at, by: actorUserId };
    profileChanges[column] = fixed;
  } else if (action === 'hide') {
    const before = overrides[key]?.state === 'hidden' ? overrides[key].value_before : profile?.[column];
    overrides[key] = { state: 'hidden', value_before: before ?? null, at, by: actorUserId };
    profileChanges[column] = null;
  } else if (action === 'respond') {
    overrides[key] = { ...(overrides[key] || {}), response: { text: responseText, at, by: actorUserId } };
  } else if (action === 'unrespond') {
    if (overrides[key]) {
      const { response: _dropped, ...rest } = overrides[key];
      if (Object.keys(rest).length) overrides[key] = rest;
      else delete overrides[key];
    }
  } else if (action === 'unhide') {
    const before = overrides[key]?.value_before;
    delete overrides[key];
    if (before && blank(profile?.[column])) profileChanges[column] = before;
  }
  attributes.file_overrides = overrides;
  const { error: updateError } = await supabaseAdmin.from('BusinessProfile')
    .update({ ...profileChanges, attributes, updated_at: at }).eq('business_user_id', businessUserId);
  if (updateError) throw updateError;
  await writeAuditLog(businessUserId, actorUserId, `business_file.${action}`, 'BusinessProfile', businessUserId, { key });
  if (Object.keys(profileChanges).length) {
    calculateAndStoreCompleteness(businessUserId).catch(() => {});
  }
  return readFile(businessUserId);
}

module.exports = { loadBusiness, readFile, changeFile, hoursText, addressText };
