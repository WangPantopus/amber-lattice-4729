/**
 * Address review queue.
 *
 * SCN-11: `manual_review` is emitted as the next action by six rungs of the
 * decision ladder and was consumed by nothing — no queue, no route, no admin
 * surface. Every escalation was a dead end, which is what made the design's
 * "route to manual review" remedies non-functional (audit 2026-08-22).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const adminAlerts = require('../adminAlerts');

const OPEN_STATUSES = ['open', 'in_review'];
const POSTCARD_REPORT = 'postcard_report';
// Cases that hold a person, or everyone new to a home when the case names nobody. The hold is in force while the case
// is in OPEN_STATUSES. "It looks wrong" keeps it (founder decision 2026-12-23): the case is decided (resolved_at) and
// stays in_review, which nothing else writes, so everything that honors an open hold honors a kept one the same way
// (postcardReportOpen, watchHolds, homeListService, processClaimWindows, admit_home_residency_probation). Lifting it
// makes the case rejected, as cases closed that way before this decision are: their hold ended.
const HOLD_TRIGGERS = ['address_watch', POSTCARD_REPORT];
const holdKept = (row) => HOLD_TRIGGERS.includes(row.trigger) && row.status === 'in_review' && Boolean(row.resolved_at);

/** Does this verdict ask for a human? */
function needsReview(verdict) {
  if (!verdict) return false;
  const actions = Array.isArray(verdict.next_actions) ? verdict.next_actions : [];
  return actions.includes('manual_review');
}

/**
 * Open a review case, unless this user already has one open for this address.
 *
 * Never throws: a queue failure must not break the request that triggered it.
 * Returns null when nothing was created.
 */
async function openCase({ addressId, homeId = null, userId, verdict, trigger = null }) {
  if (!needsReview(verdict)) return null;

  const { data, error } = await supabaseAdmin
    .from('AddressReviewCase')
    .insert({
      address_id: addressId || null,
      home_id: homeId,
      user_id: userId || null,
      verdict_status: verdict.status,
      reasons: Array.isArray(verdict.reasons) ? verdict.reasons : [],
      trigger,
      status: 'open',
    })
    .select('id')
    .single();

  if (error) {
    // 23505 is the partial unique index: a case is already open for this
    // (address, user), which is the desired outcome, not a failure.
    if (error.code === '23505') {
      logger.info('addressReview: case already open', { addressId, userId });
      return null;
    }
    logger.error('addressReview: failed to open case', {
      addressId, userId, error: error.message,
    });
    return null;
  }

  logger.info('addressReview: case opened', {
    caseId: data.id, addressId, verdictStatus: verdict.status,
  });

  return data.id;
}

/** The address-watch case in force about this person at this home, or about the home itself (userId null): open or kept. */
async function openWatchCase(homeId, userId) {
  let query = supabaseAdmin
    .from('AddressReviewCase')
    .select('id, reasons')
    .eq('trigger', 'address_watch')
    .eq('home_id', homeId)
    .in('status', OPEN_STATUSES);
  query = userId ? query.eq('user_id', userId) : query.is('user_id', null);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

/** Does an address-watch case in force hold this person at this home, or everyone new to it? Throws when it can't be read. */
async function watchHolds(homeId, userId) {
  return Boolean(await openWatchCase(homeId, userId) || await openWatchCase(homeId, null));
}

/**
 * Email the admins about a new address-watch case. A case about the home always
 * emails. A case about a person doesn't when their home or their account already had one waiting for a decision, so a
 * flood of accounts at one home is an email for the first of them and one for the home, not one per account.
 */
async function alertNewWatchCase({ caseId, createdAt, homeId, userId, signals }) {
  try {
    if (userId) {
      const { data: others, error } = await supabaseAdmin
        .from('AddressReviewCase')
        .select('id')
        .eq('trigger', 'address_watch')
        .in('status', OPEN_STATUSES)
        .is('resolved_at', null)
        .or(`home_id.eq.${homeId},user_id.eq.${userId}`)
        .lt('created_at', createdAt)
        .limit(1);
      if (error) throw error;
      if (others.length) return;
    }
    const { data: home } = await supabaseAdmin.from('Home').select('city, state').eq('id', homeId).maybeSingle();
    adminAlerts.notifyAddressWatchCase({ caseId, homeId, userId, signals, home }).catch(() => {});
  } catch (error) {
    logger.warn('addressReview: address watch alert not sent', { caseId, error: error.message });
  }
}

/**
 * The address watch (homeSecurityPolicy.watchResidencyRequest) found a high-risk request to live at a home: a
 * person should look at it, the way trustAnomalyDetection flags providers. A case is about one person at the home,
 * or, with no userId, about the home itself (many people asking to live there, a mail drop). There is one open case
 * of each (idx_address_review_case_one_open_watch); a later request refreshes it, adding its signals, instead of
 * adding a row. A kept hold counts as that one, so someone blocked who asks again makes no new case and no email. The
 * case has no address_id, so it never takes the slot of the validation case the same person may have open for the
 * address (idx_address_review_case_one_open). A new case emails the admins (alertNewWatchCase).
 *
 * Never throws: the request it watches is already saved. Returns the case id, or null when nothing was written.
 */
async function flagAddressWatch({ homeId, userId = null, signals, source = null }) {
  const refresh = async (open) => {
    const { error } = await supabaseAdmin
      .from('AddressReviewCase')
      .update({ reasons: [...new Set([...(open.reasons || []), ...signals])], updated_at: new Date().toISOString() })
      .eq('id', open.id)
      .in('status', OPEN_STATUSES);
    if (error) throw error;
    logger.info('addressReview: address watch case refreshed', { caseId: open.id, homeId, signals, source });
    return open.id;
  };
  try {
    const open = await openWatchCase(homeId, userId);
    if (open) return await refresh(open);

    const { data, error } = await supabaseAdmin
      .from('AddressReviewCase')
      .insert({
        home_id: homeId,
        user_id: userId,
        verdict_status: 'ADDRESS_WATCH',
        reasons: signals,
        trigger: 'address_watch',
        status: 'open',
      })
      .select('id, created_at')
      .single();
    if (error?.code === '23505') {
      // A request at the same moment opened it first.
      const winner = await openWatchCase(homeId, userId);
      return winner ? await refresh(winner) : null;
    }
    if (error) throw error;
    logger.warn('addressReview: address watch case opened', { caseId: data.id, homeId, userId, signals, source });
    await alertNewWatchCase({ caseId: data.id, createdAt: data.created_at, homeId, userId, signals });
    return data.id;
  } catch (error) {
    logger.error('addressReview: address watch case not written', { homeId, userId, error: error.message });
    return null;
  }
}

// "This wasn't me" (FASTVERIFY): a resident reported a verify postcard someone else asked for. One case per report,
// about the person who asked (user_id) at the home. While one is open or kept, that person can't make a fast check there.

/** Open a case for a reported postcard. Returns its id, or null when it couldn't be written (never throws). */
async function flagPostcardReport({ homeId, userId }) {
  try {
    const { data, error } = await supabaseAdmin
      .from('AddressReviewCase')
      .insert({ home_id: homeId, user_id: userId, verdict_status: 'POSTCARD_REPORTED', reasons: ['POSTCARD_REPORTED'],
        trigger: POSTCARD_REPORT, status: 'open' })
      .select('id')
      .single();
    if (error) throw error;
    logger.warn('addressReview: postcard report case opened', { caseId: data.id, homeId, userId });
    return data.id;
  } catch (error) {
    logger.error('addressReview: postcard report case not written', { homeId, error: error.message });
    return null;
  }
}

/** Is a reported-postcard case open or kept about this person at this home? Throws when it can't be read. */
async function postcardReportOpen(homeId, userId) {
  const { data, error } = await supabaseAdmin
    .from('AddressReviewCase')
    .select('id')
    .eq('trigger', POSTCARD_REPORT)
    .eq('home_id', homeId)
    .eq('user_id', userId)
    .in('status', OPEN_STATUSES)
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

const RECORD_PROBLEM = 'record_problem';
const MAX_RECORD_PROBLEMS = 30;

async function openRecordProblemCase(homeId, userId) {
  const { data, error } = await supabaseAdmin
    .from('AddressReviewCase')
    .select('id, reasons')
    .eq('trigger', RECORD_PROBLEM)
    .eq('home_id', homeId)
    .eq('user_id', userId)
    .in('status', OPEN_STATUSES)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

/** What this person has open about a Home's record, oldest first, for the page to say so. A failed read says nothing. */
async function openRecordProblems(homeId, userId) {
  try {
    return (await openRecordProblemCase(homeId, userId))?.reasons || [];
  } catch (error) {
    logger.warn('addressReview: record problems unread', { homeId, error: error.message });
    return [];
  }
}

/**
 * Something on a Home's county record looks wrong: a person reported it ("Report a problem"), or a household's entry
 * disagrees with a fact the record keeps showing (services/householdFacts.js). Nothing on the page changes; a person
 * here looks at it. One open case per person and Home, as with the address watch, and with no address_id, so it never
 * takes the slot of a validation case (idx_address_review_case_one_open). A new case emails the admins.
 *
 * Never throws. Returns the case id, or null when nothing was written.
 */
async function flagRecordProblem({ homeId, userId, reason }) {
  try {
    const open = await openRecordProblemCase(homeId, userId);
    if (open) {
      const { error } = await supabaseAdmin
        .from('AddressReviewCase')
        .update({ reasons: [...(open.reasons || []), reason].slice(-MAX_RECORD_PROBLEMS), updated_at: new Date().toISOString() })
        .eq('id', open.id)
        .in('status', OPEN_STATUSES);
      if (error) throw error;
      return open.id;
    }
    const { data, error } = await supabaseAdmin
      .from('AddressReviewCase')
      .insert({ home_id: homeId, user_id: userId, verdict_status: 'RECORD_PROBLEM', reasons: [reason], trigger: RECORD_PROBLEM, status: 'open' })
      .select('id')
      .single();
    if (error) throw error;
    logger.info('addressReview: record problem case opened', { caseId: data.id, homeId });
    const { data: home } = await supabaseAdmin.from('Home').select('city, state').eq('id', homeId).maybeSingle();
    adminAlerts.notifyRecordProblemToReview({ caseId: data.id, home, floorPlan: reason.kind === 'floor_plan_no' }).catch(() => {});
    return data.id;
  } catch (error) {
    logger.error('addressReview: record problem not written', { homeId, error: error.message });
    return null;
  }
}

const FLOOR_PLAN_SHEET = 'floor_plan_sheet';

/**
 * A building's floor-plan sheet, sent to be published. A person reads it and its permission, and nothing reaches a
 * screen until a release is built from it (scripts/property-index/build-floor-plans.cjs). No address_id, as with record
 * problems, and no Home: a manager needn't live there. Who granted permission stays here, never in a release.
 *
 * Never throws. Returns the case id, or null when nothing was written.
 */
async function flagFloorPlanSheet({ userId, sheet, permission, summary, original, fips_hint: fipsHint, area }) {
  try {
    const { data, error } = await supabaseAdmin
      .from('AddressReviewCase')
      .insert({
        user_id: userId,
        verdict_status: 'FLOOR_PLAN_SHEET',
        reasons: [{ kind: FLOOR_PLAN_SHEET, sheet, permission, summary, original, fips_hint: fipsHint, at: new Date().toISOString() }],
        trigger: FLOOR_PLAN_SHEET,
        status: 'open',
      })
      .select('id')
      .single();
    if (error) throw error;
    logger.info('addressReview: floor plan sheet case opened', { caseId: data.id });
    adminAlerts.notifyFloorPlanSheetToReview({ caseId: data.id, area, summary }).catch(() => {});
    return data.id;
  } catch (error) {
    logger.error('addressReview: floor plan sheet not written', { error: error.message });
    return null;
  }
}

// Cases that decide something for a person: whether they get into a home or stay in it, or a hold on their request. The
// rest (a county record, a floor-plan sheet, an address check) only record what a reviewer found.
const MEMBERSHIP_TRIGGERS = ['probation_dispute', 'moved_out_report', 'removal_vote', 'owner_objection', 'sale_recorded'];
const PEOPLE_TRIGGERS = [...MEMBERSHIP_TRIGGERS, ...HOLD_TRIGGERS];
// people and records wait for a decision; blocked are the holds a reviewer kept, until one lifts them.
const GROUPS = ['people', 'records', 'blocked'];

function inGroup(query, group) {
  if (group === 'people') return query.in('trigger', PEOPLE_TRIGGERS);
  if (group === 'records') return query.or(`trigger.is.null,trigger.not.in.(${PEOPLE_TRIGGERS.join(',')})`);
  return query;
}
const waiting = (query, group) => (group === 'blocked'
  ? query.eq('status', 'in_review').not('resolved_at', 'is', null).in('trigger', HOLD_TRIGGERS)
  : inGroup(query.in('status', OPEN_STATUSES).is('resolved_at', null), group));

/** Oldest-first page of cases awaiting a reviewer, or of the holds one kept (group blocked). */
async function listOpenCases({ limit = 50, offset = 0, status = null, group = null } = {}) {
  let query = supabaseAdmin
    .from('AddressReviewCase')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(offset, offset + limit - 1);

  query = status ? inGroup(query.eq('status', status), group) : waiting(query, group);

  const { data, error, count } = await query;

  if (error) {
    logger.error('addressReview: failed to list cases', { error: error.message });
    return { cases: [], error: error.message };
  }

  return { cases: data || [], total: count ?? (data || []).length };
}

/** How many cases each part of the queue has. */
async function countOpenCases() {
  const counts = await Promise.all(GROUPS.map(async (group) => {
    const { count, error } = await waiting(supabaseAdmin.from('AddressReviewCase')
      .select('id', { count: 'exact', head: true }), group);
    if (error) throw error;
    return [group, count || 0];
  }));
  return Object.fromEntries(counts);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSON_COLUMNS = 'id, username, name, email, created_at, profile_picture_url';
const HOME_COLUMNS = 'id, name, address, address2, city, state, zipcode';
const ADDRESS_COLUMNS = 'id, address_line1_norm, address_line2_norm, city_norm, state, postal_code';

async function read(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

async function byId(table, columns, ids) {
  const wanted = [...new Set(ids.filter((id) => UUID.test(String(id || ''))))];
  if (!wanted.length) return new Map();
  return new Map((await read(supabaseAdmin.from(table).select(columns).in('id', wanted)) || []).map((row) => [row.id, row]));
}

const reasonOf = (row, code) => (Array.isArray(row.reasons) ? row.reasons : []).find((reason) => reason?.code === code) || null;
const liftOf = (row) => reasonOf(row, 'HOLD_LIFTED');
const REPORTS = { moved_out_report: 'MOVED_OUT_REPORTED', owner_objection: 'OWNER_OBJECTED' };
const reporterOf = (row) => (REPORTS[row.trigger] ? reasonOf(row, REPORTS[row.trigger])?.reporter_id || null : null);

/** Cases with the home, the address and the people they name, as the claims queue shows them (routes/admin.js). */
async function describeCases(cases) {
  const [homes, addresses, people] = await Promise.all([
    byId('Home', HOME_COLUMNS, cases.map((row) => row.home_id)),
    byId('HomeAddress', ADDRESS_COLUMNS, cases.map((row) => row.address_id)),
    byId('User', PERSON_COLUMNS, cases.flatMap((row) => [row.user_id, reporterOf(row), row.resolved_by, liftOf(row)?.by])),
  ]);
  const admin = (id) => { const found = people.get(id); return found ? { id: found.id, name: found.name, username: found.username } : null; };
  return cases.map((row) => {
    const address = addresses.get(row.address_id);
    const lift = liftOf(row);
    return {
      ...row,
      home: homes.get(row.home_id) || null,
      address: address ? { line1: address.address_line1_norm, line2: address.address_line2_norm, city: address.city_norm,
        state: address.state, zip: address.postal_code } : null,
      person: people.get(row.user_id) || null,
      reporter: people.get(reporterOf(row)) || null,
      resolver: admin(row.resolved_by),
      hold_kept: holdKept(row),
      hold_lifted: lift ? { by: admin(lift.by), at: lift.at, note: lift.note || null } : null,
    };
  });
}

/** Who lives at or owns the home on Pantopus now, by name. */
async function householdOf(homeId) {
  const [members, owners] = await Promise.all([
    read(supabaseAdmin.from('HomeOccupancy').select('user_id, role, role_base, verification_source').eq('home_id', homeId)
      .eq('is_active', true).eq('verification_status', 'verified')),
    read(supabaseAdmin.from('HomeOwner').select('subject_id').eq('home_id', homeId).eq('subject_type', 'user').eq('owner_status', 'verified')),
  ]);
  const owning = new Set((owners || []).map((owner) => owner.subject_id));
  const people = new Map((members || []).map((member) => [member.user_id, member]));
  for (const id of owning) if (!people.has(id)) people.set(id, null);
  const names = await byId('User', 'id, name, username', [...people.keys()]);
  return [...people].map(([id, member]) => ({
    id, name: names.get(id)?.name || null, username: names.get(id)?.username || null, owner: owning.has(id),
    role: member?.role_base || member?.role || null, verified_by: member?.verification_source || null,
  })).sort((a, b) => Number(b.owner) - Number(a.owner) || String(a.name || a.username).localeCompare(String(b.name || b.username)));
}

/** A dispute's two sides: the postcard that proves the address (never its code), and who in the household said no. */
async function disputeOf(row, home, membership) {
  const postcardId = reasonOf(row, 'PROBATION_DISPUTED')?.postcard_id;
  const [request, postcard, challenge] = await Promise.all([
    read(supabaseAdmin.from('HomeResidencyClaim').select('status, claimed_role, created_at, reviewed_at, reviewed_by, review_note')
      .eq('home_id', row.home_id).eq('user_id', row.user_id).maybeSingle()),
    UUID.test(String(postcardId || '')) ? read(supabaseAdmin.from('HomePostcardCode')
      .select('status, requested_at, verified_at, destination, reported_at').eq('id', postcardId).eq('home_id', row.home_id)
      .eq('user_id', row.user_id).maybeSingle()) : null,
    membership?.id ? read(supabaseAdmin.from('HomeAuditLog').select('actor_user_id, created_at').eq('home_id', row.home_id)
      .eq('action', 'MEMBER_CHALLENGED').eq('target_id', membership.id).order('created_at', { ascending: false }).limit(1)) : [],
  ]);
  const declined = request?.status === 'rejected' && request.reviewed_by;
  const answer = declined ? { by: request.reviewed_by, at: request.reviewed_at, note: request.review_note || null }
    : challenge?.[0] ? { by: challenge[0].actor_user_id, at: challenge[0].created_at, note: null } : null;
  const person = answer && (await byId('User', 'id, name, username', [answer.by])).get(answer.by);
  const sentTo = postcard?.destination || null;
  return {
    request: request ? { status: request.status, claimed_role: request.claimed_role, created_at: request.created_at } : null,
    household_answer: answer ? { by: person || null, at: answer.at, note: answer.note } : null,
    postcard: postcard ? { status: postcard.status, requested_at: postcard.requested_at, verified_at: postcard.verified_at,
      reported_at: postcard.reported_at, sent_to: sentTo,
      matches_home: Boolean(sentTo && home) && ['address', 'address2', 'city', 'state', 'zipcode']
        .every((field) => (sentTo[field] ?? null) === (home[field] ?? null)) } : null,
  };
}

/**
 * When the person a hold is about last proved this address, or null: a mailed code they entered, or the proof their
 * membership rests on. After a household turns someone like that down, mail is their way back, and a kept
 * reported-postcard hold closes it, so the reviewer is told first.
 */
async function provedAt(row, membership) {
  const cards = await read(supabaseAdmin.from('HomePostcardCode').select('verified_at').eq('home_id', row.home_id)
    .eq('user_id', row.user_id).eq('status', 'verified').not('verified_at', 'is', null)
    .order('verified_at', { ascending: false }).limit(1));
  return cards?.[0]?.verified_at || (membership?.verification_source === 'address' ? membership.verified_at : null) || null;
}

/** Nobody decides who gets into their own home: not the people in the case, and nobody who owns or belongs to it now. */
async function decidesOwnHome(row, reviewerId) {
  if (!PEOPLE_TRIGGERS.includes(row.trigger)) return false;
  if ([row.user_id, reporterOf(row)].includes(reviewerId)) return true;
  if (!row.home_id) return false;
  const [home, owner, member] = await Promise.all([
    read(supabaseAdmin.from('Home').select('id').eq('id', row.home_id).eq('owner_id', reviewerId).limit(1)),
    read(supabaseAdmin.from('HomeOwner').select('id').eq('home_id', row.home_id).eq('subject_type', 'user')
      .eq('subject_id', reviewerId).eq('owner_status', 'verified').limit(1)),
    read(supabaseAdmin.from('HomeOccupancy').select('id').eq('home_id', row.home_id).eq('user_id', reviewerId).eq('is_active', true).limit(1)),
  ]);
  return [home, owner, member].some((rows) => rows?.length > 0);
}

async function findCase(caseId) {
  if (!UUID.test(String(caseId))) return null;
  return read(supabaseAdmin.from('AddressReviewCase').select('*').eq('id', caseId).maybeSingle());
}

/** One case, open or decided, with what a reviewer needs to decide it. Null when there is none. Throws when it can't be read. */
async function readCase({ caseId, reviewerId }) {
  const row = await findCase(caseId);
  if (!row) return null;
  const aboutPerson = row.home_id && row.user_id && PEOPLE_TRIGGERS.includes(row.trigger);
  const [[described], membership, household, ownHome] = await Promise.all([
    describeCases([row]),
    aboutPerson ? read(supabaseAdmin.from('HomeOccupancy').select('id, role, role_base, is_active, verification_status, verification_source, verified_at, start_at, end_at')
      .eq('home_id', row.home_id).eq('user_id', row.user_id).maybeSingle()) : null,
    row.home_id && PEOPLE_TRIGGERS.includes(row.trigger) ? householdOf(row.home_id) : null,
    decidesOwnHome(row, reviewerId),
  ]);
  return { ...described, membership, household, can_decide: !ownHome,
    // Ending a hold on a person leaves the one on everyone new to the home, when there is one.
    ...(row.trigger === 'address_watch' && aboutPerson ? { home_held: Boolean(await openWatchCase(row.home_id, null)) } : {}),
    // Their cards are held here, so mail isn't a way in for them while this is decided or after.
    ...(['address_watch', 'probation_dispute'].includes(row.trigger) && aboutPerson
      ? { mail_held: await postcardReportOpen(row.home_id, row.user_id) } : {}),
    ...(row.trigger === POSTCARD_REPORT && aboutPerson ? { proved_at: await provedAt(row, membership) } : {}),
    ...(row.trigger === 'probation_dispute' && aboutPerson ? await disputeOf(row, described.home, membership) : {}) };
}

/**
 * Why this reviewer can't decide this case as they see it, or null. `seen` is the updated_at of the case they read: an
 * answer that came in since is read before anyone's access changes. A missing or decided case is left to its resolver.
 */
async function decisionRefusal({ caseId, reviewerId, seen = null }) {
  const row = await findCase(caseId);
  if (!row || !OPEN_STATUSES.includes(row.status)) return null;
  if (await decidesOwnHome(row, reviewerId)) {
    return { status: 403, code: 'REVIEW_CASE_OWN_HOME', error: 'You can\'t decide a case about your own home. Another Pantopus admin has to.' };
  }
  if (seen && Date.parse(seen) !== Date.parse(row.updated_at)) {
    return { status: 409, code: 'REVIEW_CASE_CHANGED', error: 'Something was added to this case since you opened it. Read it again, then decide.' };
  }
  return null;
}

/**
 * Resolve a case. Rejecting a hold keeps it in force (holdKept) until liftHold.
 *
 * Scoped to an open, undecided case so two reviewers acting at once cannot both record
 * an outcome.
 */
async function resolveCase({ caseId, reviewerId, outcome, note = null }) {
  if (!['approved', 'rejected', 'dismissed'].includes(outcome)) {
    return { success: false, error: 'Invalid outcome' };
  }
  const keep = outcome === 'rejected' && HOLD_TRIGGERS.includes((await findCase(caseId))?.trigger);

  const { data, error } = await supabaseAdmin
    .from('AddressReviewCase')
    .update({
      status: keep ? 'in_review' : outcome,
      resolved_by: reviewerId,
      resolved_at: new Date().toISOString(),
      resolution_note: note,
      updated_at: new Date().toISOString(),
    })
    .eq('id', caseId)
    .in('status', OPEN_STATUSES)
    .is('resolved_at', null)
    .select('id');

  if (error) {
    logger.error('addressReview: failed to resolve case', { caseId, error: error.message });
    return { success: false, error: error.message };
  }

  if (!data || data.length === 0) {
    return { success: false, error: 'Case not found or already resolved' };
  }

  logger.info('addressReview: case resolved', { caseId, reviewerId, outcome, holdKept: keep });
  return { success: true, holdKept: keep };
}

/** End a hold a reviewer kept. The decision and its note stay on the case, with who lifted it and why beside them. */
async function liftHold({ caseId, reviewerId, note = null }) {
  const row = await findCase(caseId);
  if (!row || !holdKept(row)) return { success: false, status: 409, error: 'This block has already ended.' };
  const at = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('AddressReviewCase')
    .update({ status: 'rejected', reasons: [...(Array.isArray(row.reasons) ? row.reasons : []), { code: 'HOLD_LIFTED', by: reviewerId, at, note }], updated_at: at })
    .eq('id', caseId)
    .eq('status', 'in_review')
    .eq('updated_at', row.updated_at)
    .select('id');
  if (error) {
    logger.error('addressReview: failed to lift hold', { caseId, error: error.message });
    return { success: false, error: error.message };
  }
  if (!data?.length) return { success: false, status: 409, error: 'Something was added to this case just now. Read it again, then decide.' };
  logger.info('addressReview: hold lifted', { caseId, reviewerId });
  return { success: true };
}

module.exports = { needsReview, openCase, flagAddressWatch, flagPostcardReport, postcardReportOpen, flagRecordProblem, flagFloorPlanSheet, openRecordProblems, listOpenCases, countOpenCases,
  describeCases, readCase, decisionRefusal, resolveCase, liftHold, watchHolds, GROUPS, OPEN_STATUSES };
