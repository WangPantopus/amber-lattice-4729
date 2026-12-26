'use strict';

/**
 * businessFileAlerts (F2, fast business onboarding): each night, tells a business's owners when an official record
 * linked to it by a proof (PublicBusinessRecord.business_user_id) has a licence, bond or insurance policy ending within
 * 30 days, or a status change the public records loader noted (a licence suspended, a bond cancelled). In the app and
 * by push, through the notification service, opening the business file.
 *
 *   - Behind `business_file`: with the switch off for everyone it does nothing (one cached read of the flag row); with
 *     it on for some owners, only they are told.
 *   - Never a business that hasn't claimed: only records a proof linked; nothing is sent about anyone else.
 *   - One notice per (business, record, fact, end date or new status) per owner, whatever the number of runs: the
 *     notification's idempotency key holds it.
 */

const logger = require('../utils/logger');

const JOB = 'businessFileAlerts';
const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
const LICENCE_KINDS = new Set(['contractor_licence', 'health_credential', 'childcare_licence', 'liquor_licence']);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const isoDay = (date) => date.toISOString().slice(0, 10);
const longDate = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const dollars = (cents) => (Number.isFinite(cents) ? `$${Math.round(cents / 100).toLocaleString('en-US')}` : null);
const fileLink = (businessId) => `/app/businesses/${businessId}/dashboard?tab=file`;

async function onForAnyone() {
  const { getFlag } = require('../services/featureFlagService');
  const flag = await getFlag('business_file');
  return Boolean(flag && (flag.enabled_globally || flag.enabled_for_internal_team
    || (Array.isArray(flag.beta_user_ids) && flag.beta_user_ids.length)));
}

/** What each fact is called, by source. */
function words(row) {
  const label = require('../services/publicRecords').sourceLabel(row.source);
  const number = row.identifiers?.licence || row.identifiers?.npi || row.identifiers?.usdot || null;
  const licence = row.kind === 'contractor_licence' ? 'contractor license' : row.kind.replace('_', ' ').replace('licence', 'license');
  return { label, number, licence };
}

/** Notices for facts ending within the window, from the linked records as they stand today. */
function endingNotices(rows, today, horizon) {
  const notices = [];
  for (const row of rows) {
    const { label, number, licence } = words(row);
    const ending = (iso) => Boolean(iso) && iso >= today && iso <= horizon;
    const licenceEnds = row.licence?.expires || row.valid_until || null;
    if (LICENCE_KINDS.has(row.kind) && ending(licenceEnds) && !/suspend|revok|cancel|expired/i.test(row.status || '')) {
      notices.push({
        row, fact: 'licence', key: licenceEnds,
        title: `Your ${licence} ends ${longDate(licenceEnds)}`,
        body: `${label} lists ${number ? `license ${number}` : 'your license'} for {business} as ending ${longDate(licenceEnds)}.`,
      });
    }
    for (const [fact, word] of [['bond', 'bond'], ['insurance', 'insurance policy']]) {
      const value = row[fact];
      if (!value || value.status !== 'current' || !ending(value.expires)) continue;
      const amount = dollars(value.amount_cents);
      notices.push({
        row, fact, key: value.expires,
        title: `Your ${fact === 'bond' ? 'bond' : 'insurance'} ends ${longDate(value.expires)}`,
        body: `${label} lists the ${amount ? `${amount} ` : ''}${word} for {business} as ending ${longDate(value.expires)}.`,
      });
    }
  }
  return notices;
}

/** Notices for status changes the loader noted, for records still linked to the same business. */
function changeNotices(changes, rowsById) {
  const notices = [];
  for (const change of changes) {
    const row = rowsById.get(change.record_id);
    if (!row || row.business_user_id !== change.business_user_id) continue;
    const { label, number, licence } = words(row);
    if (change.fact === 'status' && change.to !== change.from) {
      const to = change.to === 'NOT LISTED' ? 'no longer listed' : String(change.to || '').toLowerCase();
      notices.push({
        row, fact: 'status', key: `status-${change.to}`,
        title: `Your ${licence} is ${change.to === 'NOT LISTED' ? '' : 'now '}${to}`,
        body: `${label} now lists ${number ? `license ${number}` : 'the license'} for {business} as ${to}${change.from ? ` (it was ${String(change.from).toLowerCase()})` : ''}.`,
      });
    } else if ((change.fact === 'bond' || change.fact === 'insurance') && change.to?.status !== change.from?.status
      && change.to && ['cancelled', 'impaired', 'expired'].includes(change.to.status)) {
      const thing = change.fact === 'bond' ? 'bond' : 'insurance';
      notices.push({
        row, fact: change.fact, key: `status-${change.to.status}-${change.to.cancelled || change.to.expires || ''}`,
        title: `Your ${thing} is ${change.to.status}`,
        body: `${label} lists the ${thing} for {business} as ${change.to.status}.`,
      });
    }
  }
  return notices;
}

async function businessFileAlerts({ now = new Date() } = {}) {
  if (!(await onForAnyone())) return { skipped: 'business_file is off' };
  const db = require('../services/publicRecords/db');
  if (!db.available()) return { skipped: 'public records unavailable' };
  const { withJobLock, readState, writeState } = require('./jobLock');
  const records = require('../services/publicRecords/state');
  const { isFeatureEnabled } = require('../services/featureFlagService');
  const { getBusinessMemberIdsByRole } = require('../utils/businessPermissions');
  const notificationService = require('../services/notificationService');
  const supabaseAdmin = require('../config/supabaseAdmin');

  return withJobLock(JOB, 30 * 60, async () => {
    const today = isoDay(now);
    const horizon = isoDay(new Date(now.getTime() + WINDOW_DAYS * DAY_MS));
    const kept = (await readState(JOB)) || {};
    const rows = await db.read('file_alerts_linked', `
      SELECT id, source, kind, business_user_id, identifiers, status, valid_until::text AS valid_until, gone_at,
             facts->'licence' AS licence, facts->'bond' AS bond, facts->'insurance' AS insurance
        FROM public."PublicBusinessRecord"
       WHERE business_user_id IS NOT NULL`);
    const changes = await records.changesSince(kept.cursor || null);
    const notices = [
      // One the registry no longer lists has nothing left to end; that it is gone is one of the changes.
      ...endingNotices(rows.filter((row) => !row.gone_at), today, horizon),
      ...changeNotices(changes, new Map(rows.map((row) => [row.id, row]))),
    ];

    let sent = 0;
    if (notices.length) {
      const businessIds = [...new Set(notices.map((notice) => notice.row.business_user_id))];
      // A hundred ids at a time: hundreds in one address are refused, and then nobody would be told anything.
      const { readByIds } = require('../services/businessMoney/shared');
      const businesses = await readByIds(businessIds, (ids) => supabaseAdmin.from('User').select('id, name, account_type').in('id', ids))
        .catch((error) => { throw new Error(`businesses unavailable: ${error.message}`); });
      const names = new Map((businesses || []).filter((b) => b.account_type === 'business').map((b) => [b.id, b.name]));
      const owners = new Map();
      for (const notice of notices) {
        const businessId = notice.row.business_user_id;
        if (!names.has(businessId)) continue;
        if (!owners.has(businessId)) owners.set(businessId, await getBusinessMemberIdsByRole(businessId, ['owner']));
        for (const ownerId of owners.get(businessId)) {
          if (!(await isFeatureEnabled('business_file', ownerId))) continue;
          const made = await notificationService.createNotification({
            userId: ownerId,
            type: 'business_file_alert',
            title: notice.title,
            body: notice.body.replace('{business}', names.get(businessId) || 'your business'),
            icon: '📋',
            link: fileLink(businessId),
            metadata: { business_id: businessId, record_id: notice.row.id, fact: notice.fact, key: notice.key },
            context: 'personal',
            idempotencyKey: `business-file:${businessId}:${notice.row.id}:${notice.fact}:${notice.key}:${ownerId}`,
          });
          if (made) sent += 1;
        }
      }
    }
    const cursor = changes.length ? changes[changes.length - 1].at : kept.cursor || null;
    await writeState(JOB, { cursor, last_run_at: now.toISOString() });
    const outcome = { linked: rows.length, changes: changes.length, notices: notices.length, sent };
    logger.info('businessFileAlerts: done', outcome);
    return outcome;
  });
}

module.exports = businessFileAlerts;
module.exports.endingNotices = endingNotices;
module.exports.changeNotices = changeNotices;
