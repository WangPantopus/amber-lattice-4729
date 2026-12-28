'use strict';

/**
 * Automatic write-back to a home's shared maintenance ledger (HomeMaintenanceLog) when a Crew Day visit is paid.
 * Mirrors backend/services/dispatch/writeBack.js: deterministic id per booking so repeats never duplicate,
 * enforces adult household membership with maintenance.edit on a shared home, and never writes an address or access note.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');

const MAX_TASK = 200;
const MAX_NOTES = 4000;
const LOG_CATEGORIES = new Set([
  'hvac', 'plumbing', 'electrical', 'roof', 'gutter', 'appliance',
  'pest', 'landscape', 'cleaning', 'painting', 'safety', 'chimney', 'generic',
]);

function homeLogId(bookingId) {
  const hex = crypto.createHash('sha256')
    .update(`pantopus:crew-day-home-log:v1:${String(bookingId).toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function clip(value, max) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

async function mayRecord(homeId, userId) {
  const [contextRes, occRes] = await Promise.all([
    supabaseAdmin.rpc('home_record_context', { p_home_id: homeId, p_user_id: userId }),
    supabaseAdmin.from('HomeOccupancy').select('age_band').eq('home_id', homeId).eq('user_id', userId).maybeSingle(),
  ]);
  if (contextRes.error || occRes.error) return false;
  const ctx = contextRes.data;
  const permissions = Array.isArray(ctx?.permissions) ? ctx.permissions : [];
  return ctx?.allowed === true && ctx?.private !== true && permissions.includes('maintenance.edit')
    && !['child', 'teen'].includes(occRes.data?.age_band);
}

/**
 * Records a paid Crew Day visit in the home's HomeMaintenanceLog (once, idempotently).
 * Never throws: a failed log write must never block or undo payment settlement.
 */
async function recordCompletedVisit(booking, day) {
  try {
    if (!booking?.id || !day?.id) return { home_log_id: null, skipped: 'missing' };
    if (booking.home_log_id) return { home_log_id: booking.home_log_id, skipped: null };
    if (!booking.home_id || !booking.household_user_id) return { home_log_id: null, skipped: 'no_home' };
    if (!(await mayRecord(booking.home_id, booking.household_user_id))) return { home_log_id: null, skipped: 'no_home_access' };

    const { data: biz } = await supabaseAdmin.from('User').select('name, username').eq('id', day.business_user_id).maybeSingle();
    const vendor = clip(biz?.name, 120) || clip(biz?.username, 120) || null;
    const svc = rules.SERVICES[day.service] || rules.SERVICES.other;
    const category = LOG_CATEGORIES.has(svc.log_category) ? svc.log_category : 'generic';
    const itemsText = (booking.line_items || []).filter((i) => i.kind !== 'credit').map((i) => i.label).filter(Boolean).join(', ');
    const task = clip(itemsText ? `${svc.label}: ${itemsText}` : (day.title || svc.label), MAX_TASK) || 'Crew Day service';
    const photoCount = Array.isArray(booking.photo_paths) ? booking.photo_paths.length : 0;
    const notes = clip([
      booking.done_note ? clip(booking.done_note, 1500) : null,
      photoCount ? `${photoCount} completion ${photoCount === 1 ? 'photo is' : 'photos are'} on the Crew Day visit in Pantopus.` : null,
      'Completed through Pantopus Crew Day.',
    ].filter(Boolean).join(' '), MAX_NOTES);

    const id = homeLogId(booking.id);
    const performedAt = booking.done_at || booking.paid_at || new Date().toISOString();
    const row = {
      id,
      home_id: booking.home_id,
      task,
      performed_at: new Date(performedAt).toISOString(),
      performed_by: day.business_user_id || null,
      vendor,
      cost: Number(booking.price_cents) > 0 ? Number(booking.price_cents) / 100 : null,
      category,
      notes,
      status: 'completed',
      recurrence: 'one_time',
      created_by: booking.household_user_id,
    };

    const { error: upsertErr } = await supabaseAdmin.from('HomeMaintenanceLog')
      .upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select('id');
    if (upsertErr) {
      logger.warn('crewDay.homeLog.write_failed', { bookingId: booking.id, error: upsertErr.message });
      return { home_log_id: null, skipped: 'write_failed' };
    }

    await supabaseAdmin.from('CrewDayBooking').update({ home_log_id: id })
      .eq('id', booking.id).is('home_log_id', null);
    logger.info('crewDay.homeLog.recorded', { bookingId: booking.id, homeLogId: id });
    return { home_log_id: id, skipped: null };
  } catch (err) {
    logger.warn('crewDay.homeLog.error', { bookingId: booking?.id, error: err.message });
    return { home_log_id: null, skipped: 'error' };
  }
}

module.exports = { recordCompletedVisit, homeLogId };
