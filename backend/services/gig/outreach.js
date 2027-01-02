'use strict';

const db = require('../../config/supabaseAdmin');
const { isUuid } = require('../../utils/pagingValues');
const { inquiryTask } = require('./publication');
const { canAskQuote } = require('../quotes/askForQuote');
const { payeeRefusal } = require('../gigEligibility');
const { poolC, licenceForAll } = require('../dispatch/candidates');
const trades = require('../dispatch/trades');

async function eligibleBusiness(task, actorId, entry, licensed) {
  const id = entry.business.id;
  if (!isUuid(id) || !entry.business.name || id === actorId || (licensed && !entry.license_verified)
    || await task.excludes(id) || await payeeRefusal(id) !== null) return null;
  if (task.licences?.length && !(await licenceForAll(id, task.licences)).active) return null;
  const { data, error } = await db.from('BusinessProfile').select('business_type')
    .eq('business_user_id', id).eq('is_published', true).maybeSingle();
  if (error) throw error;
  if (!data || !(await canAskQuote({ businessId: id, businessType: data.business_type, viewerId: actorId }))) return null;
  // Never include a payment record, service location, staff list, or private Task fields.
  return {
    businessId: id, name: entry.business.name, distance: entry.distance_text,
    rating: entry.rating, reviewCount: entry.review_count, licenseVerified: licensed && entry.license_verified,
  };
}

// A room, a draft, or a matching text is not evidence that this Task was
// sent. Read only receipts for businesses the poster could still contact.
async function sentTimes(gigId, actorId, version, businesses) {
  const times = new Map();
  if (businesses.length === 0) return times;
  const { data: receipts, error } = await db.from('BusinessAuditLog')
    .select('business_user_id, target_id, metadata, created_at')
    .eq('actor_user_id', actorId).eq('action', 'quote.request_sent').eq('target_type', 'ChatMessage')
    .in('business_user_id', businesses.map(entry => entry.businessId))
    .eq('metadata->>gig_id', gigId).eq('metadata->>scope_version', String(version));
  if (error) throw error;
  const linked = receipts.filter(row => isUuid(row.target_id) && row.metadata.gig_id === gigId
    && row.metadata.scope_version === version && isUuid(row.metadata.room_id));
  if (!linked.length) return times;
  const { data: messages, error: unread } = await db.from('ChatMessage')
    .select('id, room_id, created_at').in('id', linked.map(row => row.target_id))
    .eq('user_id', actorId).is('actor_user_id', null).eq('type', 'text').not('client_message_id', 'is', null);
  if (unread) throw unread;
  for (const receipt of linked) {
    const message = messages.find(row => row.id === receipt.target_id);
    if (message && message.room_id === receipt.metadata.room_id && message.created_at === receipt.created_at) {
      times.set(receipt.business_user_id, message.created_at);
    }
  }
  return times;
}

// The shortlist for a personal inquiry uses the Task's shown point. It isn't
// an appointment search and cannot promise a provider is free.
async function shortlist(gigId, actorId, scopeVersion, question) {
  const task = await inquiryTask(gigId, actorId, scopeVersion, question);
  if (!task) return null;
  const kind = trades.classify([task.category, task.title, task.description].join(' '));
  if (kind.dispatchKind !== 'service' || kind.category === 'home_other'
    || task.licences?.includes('home_inspector') || task.licences?.includes(null)) return null;
  // Editing the message cannot add a new regulated line of work to a Task.
  if (question && trades.regulatedTradesNamed(question).some(key =>
    key !== kind.category && !task.licences?.includes(key))) return null;
  const licensed = Boolean(task.licences?.length || trades.licenseRequiredFor(kind.category, task.work));
  const { candidates, locations } = await poolC({
    userId: actorId, home: { lat: task.point.latitude, lon: task.point.longitude },
    category: kind.category, licenseRequired: licensed, words: [task.work],
    // An edited message still counts for licence checks, but cannot widen the original cleaning search.
    cleaningPrompt: [task.title, task.description].join(' '),
  });
  const entries = await Promise.all(candidates.map(entry => eligibleBusiness(task, actorId, entry, licensed)));
  return { task, service: kind.categoryLabel, businesses: entries.filter(Boolean), locations };
}

async function businessChoices(gigId, actorId) {
  const state = await shortlist(gigId, actorId);
  if (!state) return null;
  const { task, businesses, service } = state;
  const sent = await sentTimes(gigId, actorId, task.scopeVersion, businesses);
  if (!(await task.current())) return null;
  return {
    scopeVersion: task.scopeVersion, updatedAt: task.updatedAt, service,
    businesses: businesses.map(entry => ({ ...entry, sentAt: sent.get(entry.businessId) || null })),
  };
}

// Repeat the same list at send time, never the wider named rebooking search.
// The chat service owns proof that a particular message was actually sent.
// Answers null, or the business's own location that is near the Task: for its record, never for the person who asks.
async function mayAskBusiness({ gigId, scopeVersion, businessUserId }, actorId, question) {
  if (!Number.isSafeInteger(scopeVersion) || !isUuid(businessUserId)
    || typeof question !== 'string' || !question.trim()) return null;
  const state = await shortlist(gigId, actorId, scopeVersion, question);
  const allowed = state?.businesses.some(entry => entry.businessId === businessUserId) === true && await state.task.current();
  return allowed ? { locationId: state.locations?.get(businessUserId) || null } : null;
}

module.exports = { businessChoices, mayAskBusiness };
