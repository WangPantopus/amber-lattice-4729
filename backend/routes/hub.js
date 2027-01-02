// ============================================================
// HUB ENDPOINT — Aggregation for the Pantopus Hub (Mission Control)
// Endpoints:
//   GET /api/hub              — Aggregated hub payload
//   GET /api/hub/today        — Hub Today context card
//   GET /api/hub/briefings/:id — Saved briefing delivery detail
//   GET /api/hub/preferences  — Notification preferences
//   PUT /api/hub/preferences  — Update notification preferences
//   GET /api/hub/discovery    — Nearby discovery items (gigs, people, businesses, posts)
// ============================================================

const express = require('express');
const router = express.Router();
const Joi = require('joi');
const supabaseAdmin = require('../config/supabaseAdmin');
const directDb = require('../config/directDb');
const homeRecordService = require('../services/homeRecordService');
const homeListService = require('../services/homeListService');
const { unreadMailQuery } = require('../services/homeDashboardService');
const { staleAffectsTrust } = require('../utils/verificationAge');
const { MAIL_PROVEN_SOURCES } = require('../utils/homeMailAccess');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const { inWords } = require('../utils/inWords');
const { wantedText } = require('../utils/wantedBudget');
const { getHubToday, clearHubTodayCache } = require('../services/context/providerOrchestrator');
const { dayBriefWithin, publicBrief, briefStoryIds, BRIEF_KIDS } = require('../services/context/dayBrief');
const { excludeHiddenLaunchNotifications, isLaunchFeatureEnabled } = require('../utils/featureFlags');
const { UNPROVEN_SOURCES, notEndedYet } = require('../utils/homeAccessPolicy');
const { fastVerified, fastCheckStands, fastVerifyOn, FAST_CHECK_COLUMNS } = require('../utils/homePermissions');
const homeFastCheckService = require('../services/homeFastCheckService');
const { stableEtag } = require('../utils/stableEtag');
const { recordFunnelEvent, APP_POSTABLE_EVENT_TYPES, PULSE_EVENT_VALUES } = require('../services/funnelEvents');
const { sharesUsage } = require('../services/usageAnalytics');
const { validTimezone } = require('../utils/timezone');
const { resolveNotificationTimezone } = require('../services/context/locationResolver');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const { onlyHousehold } = require('../utils/homeMailAccess');
const { loadChatPeople, reviewerRow, loadListedPeople, listedPerson } = require('../services/chatPeople');

// Authenticated pilot beacons: account identity comes only from verifyToken.
// The app-wide JSON parser runs first, so enforce the small body here.
const PILOT_EVENT_META_KEYS = ['platform', 'trigger', 'push_type', 'kind', 'action', 'date', 'suggestion', 'decision'];
router.post('/funnel-events', verifyToken, async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || JSON.stringify(body).length > 2048
    || !APP_POSTABLE_EVENT_TYPES.includes(body.event_type)) {
    return res.status(204).end();
  }
  const input = body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta) ? body.meta : {};
  // A Pulse event keeps only the values it may say.
  const known = PULSE_EVENT_VALUES[body.event_type];
  const meta = Object.fromEntries(PILOT_EVENT_META_KEYS
    .filter(key => typeof input[key] === 'string' && input[key].length <= 40 && (!known || known[key]?.includes(input[key])))
    .map(key => [key, input[key]]));
  // Whose it was is kept only for someone who shares how they use Pantopus (Settings → Privacy).
  await recordFunnelEvent(body.event_type, { userId: (await sharesUsage(req.user.id)) ? req.user.id : null, meta });
  return res.status(204).end();
});

/**
 * GET /api/hub
 * Aggregated hub payload for the authenticated user.
 */
router.get('/', verifyToken, async (req, res) => {
  const userId = req.user.id;

  try {
    // ── Parallel batch 1: User-level data (no dependencies) ──
    // The BusinessTeam rows (used when the person has no seats) and the verified-owner fallback below are read
    // in this batch too, rather than after it: neither depends on it.
    const businessTeamRead = Promise.resolve(supabaseAdmin
      .from('BusinessTeam')
      .select('business_user_id, role_base, title, business:business_user_id(id, username, name, profile_picture_url)')
      .eq('user_id', userId)
      .eq('is_active', true)).then((value) => ({ value }), (error) => ({ error }));
    // The person's row brings what hangs on it alone, in one read: their wallet, their payout account, whether they have
    // a skill (one is enough to know) and their business seats.
    const userRead = Promise.resolve(supabaseAdmin
      .from('User')
      .select('id, email, username, name, first_name, last_name, profile_picture_url, bio, account_type, average_rating, review_count, '
        + 'wallet:Wallet!user_id(balance, lifetime_received), payouts:StripeAccount!user_id(id, payouts_enabled), '
        + 'skills:UserSkill!user_id(id), seats:SeatBinding!user_id(seat_id)')
      .eq('id', userId)
      .limit(1, { referencedTable: 'skills' })
      .single());
    const [userResult, earningsRpcResult, occupancyResult, bizTeamResult, ownerResult] =
      await Promise.all([
        userRead,
        Promise.resolve(
          require('../services/earningsService').getEarningsForUser(userId, null, null)
        ).catch(() => null),
        supabaseAdmin
          .from('HomeOccupancy')
          .select(`home_id, user_id, role, is_active, verification_status, verification_source, verified_at, ${FAST_CHECK_COLUMNS}, home:home_id(id, name, address, city, state, zipcode, map_center_lat, map_center_lng)`)
          .eq('user_id', userId)
          .eq('is_active', true).or(notEndedYet()),
        // Seat-based business memberships (with fallback to BusinessTeam format)
        (async () => {
          const { getAllSeatsForUser } = require('../utils/seatPermissions');
          const { data: person } = await userRead;
          const seats = await getAllSeatsForUser(userId, person?.seats || []);
          if (seats.length > 0) {
            return { data: seats.map(s => ({
              business_user_id: s.business_user_id,
              role_base: s.role_base,
              title: s.display_name,
              business: {
                id: s.business_user_id,
                username: s.business_username,
                name: s.business_name,
                profile_picture_url: null,
              },
            })) };
          }
          const { value, error } = await businessTeamRead;
          if (error) throw error;
          return value;
        })(),
        supabaseAdmin
          .from('HomeOwner')
          .select('home_id')
          .eq('subject_id', userId)
          .eq('owner_status', 'verified'),
      ]);

    const { data: user, error: userErr } = userResult;
    if (userErr || !user) {
      logger.error('Hub: user lookup failed', { userId, error: userErr?.message });
      return res.status(404).json({ error: 'User not found' });
    }
    // One wallet and one payout account a person: PostgREST gives such a row itself, or a list where it can't tell.
    const [wallet] = [user.wallet].flat();
    const [payoutAccount] = [user.payouts].flat();

    // What can be withdrawn: income held for an open payment dispute is not ready, and what is still owed for a
    // refunded or disputed payment is paid first. Both are read alongside the Home states below.
    const walletService = require('../services/walletService');
    const walletHoldsRead = wallet?.balance
      ? Promise.all([
        walletService.getDisputeHold(userId).then((hold) => hold.cents).catch(() => 0),
        Promise.all([walletService.getOpenDebt(userId).catch(() => 0), require('../services/campaignMoney/earn').rewardHold(userId).catch(() => ({ cents: 0 })),
          require('../services/businessMoney/afterPayout').heldForReturns(userId).catch(() => ({ cents: 0 }))]).then(([owed, rewards, returns]) => owed + rewards.cents + returns.cents),
      ])
      : Promise.resolve([0, 0]);
    const lifetimeReceived = wallet?.lifetime_received ?? 0;
    const earningsFromPayments = (earningsRpcResult && typeof earningsRpcResult === 'object' && earningsRpcResult.total_earned != null)
      ? Number(earningsRpcResult.total_earned) || 0
      : 0;
    // Use the higher of: earnings from Payment records, or wallet lifetime_received.
    // lifetime_received covers direct credits, seeder funds, etc. that aren't Payment rows.
    const totalEarnedCents = Math.max(earningsFromPayments, lifetimeReceived);

    // Home has no latitude/longitude columns (its coordinates are
    // map_center_lat/lng). A failed occupancy read must not look like "no
    // homes": that turned every resident's hub into the unverified first-run
    // state.
    if (occupancyResult.error) {
      logger.error('Hub: occupancy lookup failed', { userId, error: occupancyResult.error.message });
      return res.status(503).json({ error: 'Could not load your homes. Please retry.' });
    }

    // FASTVERIFY: with home_fast_verify on for this person, a claim with a standing fast check is verified too
    // (homePermissions.isVerified), and each home says how (verified_by), when, and whether letters and home Mail
    // still need a mailed code (needs_mail). Off: the same fields as before, and nothing more.
    const occupancyRows = (occupancyResult.data || []).filter((o) => o.home);
    const fastOn = await fastVerifyOn(req.user);
    const fastRows = new Set();
    if (fastOn) {
      await Promise.all(occupancyRows.filter((o) => fastCheckStands(o))
        .map(async (o) => { if (await fastVerified(o)) fastRows.add(o); }));
    }
    const provenRows = occupancyRows.filter((o) => o.verification_status === 'verified' && !UNPROVEN_SOURCES.has(o.verification_source));
    const provenHow = fastOn && provenRows.length
      ? await homeFastCheckService.provenBy(userId, provenRows.map((o) => o.home_id)).catch(() => new Map()) : new Map();
    const verifiedHow = (o) => {
      if (fastRows.has(o)) {
        return { verified_by: homeFastCheckService.FAST_BY[o.fast_check_kind], verified_at: o.fast_check_at, needs_mail: true };
      }
      if (provenRows.includes(o)) {
        const how = provenHow.get(o.home_id);
        return { verified_by: how ? how.by : null, verified_at: how ? how.at : o.verified_at || null, needs_mail: false };
      }
      return { verified_by: null, verified_at: null, needs_mail: false };
    };
    const homes = occupancyRows
      .map((o) => ({
        id: o.home.id,
        name: o.home.name || o.home.address,
        addressShort: [o.home.address, o.home.city].filter(Boolean).join(', '),
        city: o.home.city || null,
        state: o.home.state || null,
        latitude: o.home.map_center_lat ?? null,
        longitude: o.home.map_center_lng ?? null,
        isPrimary: false,
        roleBase: o.role || 'member',
        // Address proof only: household consent and a claim are verified access, not a verified address.
        verified: (o.verification_status === 'verified' && !UNPROVEN_SOURCES.has(o.verification_source)) || fastRows.has(o),
        ...(fastOn ? verifiedHow(o) : {}),
      }));

    // Include homes where user is a verified owner (in case occupancy is missing or out of sync after claim approval)
    const occupancyHomeIds = new Set(homes.map((h) => h.id));
    const { data: ownerRows, error: ownerErr } = ownerResult;
    if (ownerErr) {
      logger.warn('Hub: HomeOwner fallback query failed', { userId, error: ownerErr.message });
    }
    const ownerHomeIds = [...new Set((ownerRows || []).map((r) => r.home_id).filter((id) => id && !occupancyHomeIds.has(id)))];
    // Home data follows the Home list's access state (GET /api/homes/my-homes
    // and /primary). The states are read in the same round as the owner-only
    // Homes' rows; a state counts only for a Home that ends up in the list.
    const roles = homeListService.roleRowsOnce();
    const stateReads = new Map([...homes.map((home) => home.id), ...ownerHomeIds].map((homeId) => [homeId,
      homeListService.readAccessState(homeId, userId, { roles }).then((value) => ({ value }), (error) => ({ error }))]));
    const [ownerHomesResult, [disputeHoldCents, owedCents]] = await Promise.all([
      ownerHomeIds.length > 0
        ? supabaseAdmin
          .from('Home')
          .select('id, name, address, city, state, zipcode, map_center_lat, map_center_lng')
          .in('id', ownerHomeIds)
        : null,
      walletHoldsRead,
    ]);
    const walletBalance = Math.max(0, (wallet?.balance || 0) - disputeHoldCents - owedCents);
    if (ownerHomesResult) {
      const { data: ownerHomes, error: homeErr } = ownerHomesResult;
      if (homeErr) {
        logger.warn('Hub: Home fetch for owner fallback failed', { ownerHomeIds, error: homeErr.message });
      }
      for (const home of ownerHomes || []) {
        homes.push({
          id: home.id,
          name: home.name || home.address,
          addressShort: [home.address, home.city].filter(Boolean).join(', '),
          city: home.city || null,
          state: home.state || null,
          latitude: home.map_center_lat ?? null,
          longitude: home.map_center_lng ?? null,
          isPrimary: false,
          roleBase: 'owner',
        });
      }
    }

    // Only a Home the caller currently shares can be primary and
    // feed the Home card. Any other entry (a pending application, ended or
    // fenced access) stays for the setup steps with the list's safe projection
    // instead of the Home's name, address and location; the caller's own
    // private setup keeps its details.
    const homeStates = await Promise.all(homes.map(async (home) => {
      const { value, error } = await stateReads.get(home.id);
      if (error) throw error;
      return value;
    }));
    homes.forEach((home, i) => {
      if (['shared', 'private_setup'].includes(homeStates[i].mode)) return;
      Object.assign(home, { name: 'Home verification', addressShort: '', city: null, state: null, latitude: null, longitude: null });
    });
    const primaryIndex = homeStates.findIndex((state) => state.mode === 'shared');
    if (primaryIndex >= 0) homes[primaryIndex].isPrimary = true;
    const primaryHome = homes[primaryIndex] || null;
    const primaryPermissions = new Set(primaryHome ? homeStates[primaryIndex].access.permissions : []);

    const businesses = (bizTeamResult.data || [])
      .filter((t) => t.business)
      .map((t) => ({
        id: t.business.id,
        name: t.business.name,
        username: t.business.username,
        roleBase: t.role_base,
      }));

    if (!Array.isArray(user.skills)) {
      return res.status(503).json({ error: 'Could not load your profile setup. Please retry.' });
    }
    const hasSkills = user.skills.length > 0;
    // An account row exists from the moment onboarding starts; the step is done only once Stripe can pay out.
    const hasPayoutAccount = !!payoutAccount;
    const hasPayoutMethod = !!payoutAccount?.payouts_enabled;

    // ── Personal profile completeness ──────────────────────────
    const profileChecks = {
      firstName: !!user.first_name,
      lastName: !!user.last_name,
      photo: !!user.profile_picture_url,
      bio: !!(user.bio && user.bio.length >= 10),
      skills: hasSkills,
    };
    const profileTotal = Object.keys(profileChecks).length;
    const profileDone = Object.values(profileChecks).filter(Boolean).length;
    const profileComplete = profileDone >= profileTotal;
    const profileCompleteness = Math.round((profileDone / profileTotal) * 100);

    // Wedge order (Phase 1 follow-up): claim → verify → profile. The
    // gig-worker items (skills, payout) leave the new-user path and only
    // appear once the person is already on the earning side.
    const hasVerifiedHome = homes.some((h) => h.verified) || ownerHomeIds.length > 0;
    const onEarningPath = hasSkills || hasPayoutAccount || businesses.length > 0;
    const setupSteps = [
      { key: 'home', done: homes.length > 0 },
      { key: 'verify', done: hasVerifiedHome },
      { key: 'complete_profile', done: profileComplete },
      { key: 'profile_photo', done: !!user.profile_picture_url },
      ...(onEarningPath
        ? [
          { key: 'skills', done: hasSkills },
          { key: 'payout_method', done: hasPayoutMethod },
        ]
        : []),
    ];

    // ── Parallel batch 2: Status counts + card data ──────────
    // Build all independent queries, then run in parallel.
    const now = new Date();
    const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    const batch2 = {
      chatParts: Promise.resolve(
        supabaseAdmin
          .from('ChatParticipant')
          .select('room_id, unread_count')
          .eq('user_id', userId)
          .gt('unread_count', 0)
      ).catch(() => ({ data: null })),
      // Launch cuts: hidden notification types are not counted or listed.
      notifCount: Promise.resolve(
        excludeHiddenLaunchNotifications(supabaseAdmin
          .from('Notification')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('is_read', false))
      ).catch(() => ({ count: 0 })),
      // Unread personal mail, as the mailbox counts it (Mail has no status or
      // is_read column; those names made this read fail and show nothing).
      // The same unread rule as the Mailbox's Personal drawer badge (GET /api/mailbox/v2/drawers),
      // which this row opens. Home and Business mail are counted where they are shown.
      // Launch cut #10 (Mailbox): no mail rows while the mailbox is off.
      personalMail: !isLaunchFeatureEnabled('mailbox') ? Promise.resolve({ data: [] }) : Promise.resolve(
        supabaseAdmin
          .from('Mail')
          .select('id, type')
          .eq('recipient_user_id', userId)
          .eq('drawer', 'personal')
          .eq('viewed', false)
          .in('lifecycle', ['delivered', 'opened'])
          .eq('archived', false)
          .is('deleted_at', null)
          // A piece waiting for its morning round isn't there yet (SRV-1).
          .lte('delivered_at', new Date().toISOString())
      ).catch(() => ({ data: null })),
      // Launch cut #4 (Open Gigs): the open-tasks-nearby count is hidden for the first launch.
      gigsNearby: !isLaunchFeatureEnabled('open_gigs') ? Promise.resolve({ count: 0 }) : Promise.resolve(
        supabaseAdmin
          .from('Gig')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'open')
          .neq('user_id', userId)
      ).catch(() => ({ count: 0 })),
      recentNotifs: Promise.resolve(
        excludeHiddenLaunchNotifications(supabaseAdmin
          .from('Notification')
          .select('id, type, title, body, link, metadata, created_at, is_read')
          .eq('user_id', userId))
          .order('created_at', { ascending: false })
          .limit(8)
      ).catch(() => ({ data: null })),
      recentGigs: Promise.resolve(
        require('../services/gigSides').withoutRequests(supabaseAdmin
          .from('Gig')
          .select('id, title, status, created_at'))
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(10)
      ).catch(() => ({ data: null })),
    };

    // Home-specific queries (only if user has a home)
    if (primaryHome) {
      // The same permission gates as the Home dashboard: bills need
      // finance.view, mail needs mailbox.view, the roster needs members.view.
      const homeCan = (permission) => primaryPermissions.has(permission);
      // Home mail uses the dashboard's unread badge and gate (mailbox.view on a
      // current, verified occupancy whose address is proven, never a claim), which also hides other members' private
      // and attention-only mail. Mail has no home_id or status column.
      const primaryOccupancy = homeStates[primaryIndex].access.occupancy;
      if (isLaunchFeatureEnabled('mailbox') && homeCan('mailbox.view') && primaryOccupancy?.verification_status === 'verified'
        && MAIL_PROVEN_SOURCES.includes(primaryOccupancy.verification_source)
        && !staleAffectsTrust(primaryOccupancy.verified_at)) {
        batch2.homeMail = Promise.resolve(unreadMailQuery(primaryHome.id, userId, now.toISOString()))
          .catch(() => ({ count: 0 }));
      }
      // Launch cut #7 (Household extras): bill management is hidden for the first launch.
      if (homeCan('finance.view') && isLaunchFeatureEnabled('household_extras')) batch2.dueBills = Promise.resolve(
        supabaseAdmin
          .from('HomeBill')
          .select('id, bill_type, provider_name, amount, due_date, status')
          .eq('home_id', primaryHome.id)
          .in('status', ['due', 'overdue'])
          .not('due_date', 'is', null)
          .lte('due_date', weekFromNow.toISOString())
          .order('due_date', { ascending: true })
          .limit(3)
      ).catch(() => ({ data: null }));
      batch2.dueTasks = homeRecordService.visibleRecords({ homeId: primaryHome.id, actorId: userId, kind: 'task' })
        .then(tasks => ({ data: tasks.filter(t => t.due_at && Date.parse(t.due_at) <= weekFromNow.getTime()
          && !['done', 'canceled'].includes(t.status))
          .sort((a, b) => new Date(a.due_at) - new Date(b.due_at)).slice(0, 2) }))
        // Like the reads beside it: the rest of the Hub still opens when the tasks can't be read.
        .catch((error) => {
          logger.warn('Hub: tasks due lookup failed', { userId, homeId: primaryHome.id, code: error.code });
          return { data: null };
        });
      if (homeCan('members.view')) batch2.memberCount = Promise.resolve(
        onlyHousehold(supabaseAdmin
          .from('HomeOccupancy')
          .select('id', { count: 'exact', head: true })
          .eq('home_id', primaryHome.id))
      ).catch(() => ({ count: 0 }));

      // Neighbor density: people with an active occupancy within ~1 mile via PostGIS (count_neighbors_within counts
      // every active occupancy, verified or not, including the viewer's own).
      const homeLat = primaryHome.latitude;
      const homeLng = primaryHome.longitude;
      if (homeLat && homeLng) {
        batch2.neighborDensity = Promise.resolve(
          supabaseAdmin.rpc('count_neighbors_within', {
            center_lat: homeLat,
            center_lng: homeLng,
            radius_meters: 1609, // ~1 mile
          })
        ).catch(() => ({ data: 0 }));
      }
    }

    // Business-specific queries
    if (businesses.length > 0) {
      batch2.bizChats = Promise.resolve(
        supabaseAdmin
          .from('ChatParticipant')
          .select('room_id', { count: 'exact', head: true })
          .eq('user_id', businesses[0].id)
      ).catch(() => ({ count: 0 }));
    }

    // Execute all queries in parallel
    const keys = Object.keys(batch2);
    const results = await Promise.all(Object.values(batch2));
    const b2 = {};
    keys.forEach((k, i) => { b2[k] = results[i]; });

    // ── 5. Build status items from batch results ─────────────
    const statusItems = [];

    const unreadChats = (b2.chatParts.data || []).length;
    if (unreadChats > 0) {
      statusItems.push({
        id: 'chat_unread', type: 'chat_unread', pillar: 'personal',
        title: `${unreadChats} unread chat${unreadChats > 1 ? 's' : ''}`,
        subtitle: 'Tap to view messages', severity: 'info', count: unreadChats,
        route: '/app/chat',
      });
    }

    const notifCount = b2.notifCount.count || 0;
    if (notifCount > 0) {
      statusItems.push({
        id: 'notifications', type: 'system_alert', pillar: 'personal',
        title: `${notifCount} notification${notifCount > 1 ? 's' : ''}`,
        subtitle: 'View updates', severity: 'info', count: notifCount,
        route: '/app/notifications',
      });
    }

    if (walletBalance > 0) {
      statusItems.push({
        id: 'wallet_withdraw', type: 'system_alert', pillar: 'personal',
        title: `$${(walletBalance / 100).toFixed(2)} ready`,
        subtitle: 'Tap to withdraw', severity: 'info', count: 1,
        route: '/app/settings/payments',
      });
    }

    // Home mail
    if (primaryHome) {
      const mailCount = b2.homeMail?.count || 0;
      if (mailCount > 0) {
        statusItems.push({
          id: 'mail_new', type: 'mail_new', pillar: 'home',
          title: `${mailCount} new mail`, subtitle: 'View in mailbox',
          severity: 'info', count: mailCount,
          route: `/app/mailbox?scope=home&homeId=${primaryHome.id}`,
        });
      }
    }

    // Bills due (reuse single query for both status items and card)
    const dueBills = (primaryHome && b2.dueBills?.data) || [];
    for (const bill of dueBills) {
      if (bill.status === 'paid') continue;
      // A due_date is a calendar day and a Home has no time zone, so a bill is overdue only once
      // its due day has ended everywhere: the last zone is UTC−12, so from 12:00 UTC the next day.
      const isOverdue = bill.status === 'overdue' || now.getTime() >= Date.parse(bill.due_date) + 36 * 60 * 60 * 1000;
      const billName = bill.provider_name || bill.bill_type || 'Bill';
      statusItems.push({
        id: `bill_${bill.id}`, type: 'bill_due', pillar: 'home',
        title: isOverdue ? `Bill overdue: ${billName}` : `Bill due soon: ${billName}`,
        subtitle: bill.amount != null ? `$${Number(bill.amount).toFixed(2)}` : undefined,
        severity: isOverdue ? 'critical' : 'warning',
        dueAt: bill.due_date,
        route: `/app/homes/${primaryHome.id}/dashboard?tab=bills`,
        entityRef: { kind: 'bill', id: bill.id },
      });
    }

    // Tasks due (reuse single query)
    const dueTasks = (primaryHome && b2.dueTasks?.data) || [];
    for (const task of dueTasks) {
      statusItems.push({
        id: `task_${task.id}`, type: 'task_due', pillar: 'home',
        title: `Task due: ${task.title}`, subtitle: 'View task details',
        severity: 'warning', dueAt: task.due_at,
        route: `/app/homes/${primaryHome.id}/dashboard?tab=tasks`,
        entityRef: { kind: 'task', id: task.id },
      });
    }

    // Personal inbox
    const mailItems = b2.personalMail.data || [];
    const unreadPersonal = mailItems.length;
    const offerItems = mailItems.filter((m) => m.type === 'ad' || m.type === 'newsletter');
    if (unreadPersonal > 0) {
      statusItems.push({
        id: 'inbox_personal', type: 'mail_new', pillar: 'personal',
        title: `${unreadPersonal} unread in inbox`, subtitle: 'Open inbox',
        severity: 'info', count: unreadPersonal, route: '/app/mailbox',
      });
    }
    if (offerItems.length > 0 && isLaunchFeatureEnabled('mail_extras')) {
      statusItems.push({
        id: 'inbox_offers', type: 'system_alert', pillar: 'personal',
        title: `${offerItems.length} offer${offerItems.length > 1 ? 's' : ''} available`,
        subtitle: 'Earn today', severity: 'info', count: offerItems.length,
        route: '/app/mailbox',
      });
    }

    // Sort status items: critical > warning > info, then by dueAt
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    statusItems.sort((a, b) => {
      const sa = severityOrder[a.severity] ?? 2;
      const sb = severityOrder[b.severity] ?? 2;
      if (sa !== sb) return sa - sb;
      if (a.dueAt && b.dueAt) return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
      if (a.dueAt) return -1;
      if (b.dueAt) return 1;
      return 0;
    });

    // ── 6. Pillar card data (built from batch results) ───────
    const personalCard = {
      unreadChats,
      earnings: totalEarnedCents,
      gigsNearby: b2.gigsNearby.count || 0,
      rating: user.average_rating || 0,
      reviewCount: user.review_count || 0,
    };

    let homeCard = null;
    if (primaryHome) {
      homeCard = {
        // The Home card counts Home mail only (the personal inbox item shares
        // the mail_new type).
        newMail: b2.homeMail?.count || 0,
        billsDue: dueBills
          .filter((b) => b.status !== 'paid')
          .slice(0, 2)
          .map((b) => ({
            id: b.id,
            name: b.provider_name || b.bill_type || 'Bill',
            amount: Number(b.amount) || 0,
            dueAt: b.due_date,
          })),
        tasksDue: dueTasks.map((t) => ({ id: t.id, title: t.title, dueAt: t.due_at })),
        memberCount: b2.memberCount?.count || 0,
      };
    }

    let businessCard = null;
    if (businesses.length > 0) {
      businessCard = {
        newOrders: 0,
        unreadThreads: b2.bizChats?.count || 0,
        pendingPayout: 0,
      };
    }

    // ── 7. Jump Back In (static for v1) ──────────────────────
    const jumpBackIn = [];
    // Launch cut #4 (Open Gigs): public task posting is hidden for the first launch.
    if (isLaunchFeatureEnabled('open_gigs')) jumpBackIn.push({ title: 'Post a Task', route: '/gigs/new', icon: 'hammer' });
    jumpBackIn.push({ title: 'Messages', route: '/app/chat', icon: 'chatbubbles' });

    if (primaryHome) {
      if (isLaunchFeatureEnabled('mailbox')) {
        jumpBackIn.push({ title: 'Mailbox', route: `/app/mailbox?scope=home&homeId=${primaryHome.id}`, icon: 'mail' });
      }
      jumpBackIn.push({ title: 'My Home', route: `/app/homes/${primaryHome.id}/dashboard`, icon: 'home' });
    }

    if (businesses.length > 0) {
      jumpBackIn.push({ title: `${businesses[0].name}`, route: `/app/businesses/${businesses[0].id}/dashboard`, icon: 'storefront' });
    }

    jumpBackIn.push({ title: 'Explore Map', route: '/app/map', icon: 'map' });

    // ── 8. Activity log (from batch2 results) ────────────────
    let activity = [];
    try {
      for (const n of b2.recentNotifs.data || []) {
        let pillar = 'personal';
        if (n.type?.includes('home') || n.type?.includes('mail') || n.type?.includes('bill') || n.type?.includes('task') || n.type?.includes('residency')) {
          pillar = 'home';
        } else if (n.type?.includes('business') || n.type?.includes('order')) {
          pillar = 'business';
        }

        // Normalize links: /homes/... -> /app/homes/... so in-app routes don't 404
        let route = n.link || '/app/notifications';
        if (route.startsWith('/homes/') && !route.startsWith('/app/homes/')) {
          route = '/app' + route;
        }
        activity.push({
          id: n.id,
          pillar,
          title: n.title || n.body || n.type,
          at: n.created_at,
          read: !!n.is_read,
          route,
          notificationType: n.type || null,
        });
      }

      if (activity.length < 10) {
        for (const g of (b2.recentGigs.data || []).slice(0, 10 - activity.length)) {
          activity.push({
            id: `gig_${g.id}`,
            pillar: 'personal',
            title: `Task posted: ${g.title}`,
            at: g.created_at,
            read: true,
            route: `/gigs/${g.id}`,
          });
        }
      }

      activity.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
      activity = activity.slice(0, 10);
    } catch (e) {
      logger.warn('Hub: activity log failed', { error: e.message });
    }

    // ── 8b. Neighbor density + milestone ─────────────────────
    let neighborDensity = null;
    if (primaryHome && b2.neighborDensity !== undefined) {
      const count = typeof b2.neighborDensity.data === 'number'
        ? b2.neighborDensity.data
        : (Number(b2.neighborDensity.data) || 0);
      // The person's own row at this Home, read with its access state above.
      const milestoneSeen = homeStates[primaryIndex].access.occupancy?.density_milestone_seen || 0;

      const MILESTONES = [500, 200, 100, 50, 25, 10];
      let milestone = null;
      for (const m of MILESTONES) {
        if (count >= m && milestoneSeen < m) {
          milestone = `${m} homes near you are now verified!`;
          break;
        }
      }

      neighborDensity = { count, radiusMiles: 1, milestone };
    }

    // ── 9. Assemble response ─────────────────────────────────
    const payload = {
      user: {
        id: user.id,
        name: user.name || [user.first_name, user.last_name].filter(Boolean).join(' '),
        firstName: user.first_name || (user.name ? user.name.split(' ')[0] : null),
        username: user.username,
        avatarUrl: user.profile_picture_url,
        email: user.email,
      },
      context: {
        activeHomeId: primaryHome?.id || null,
        activePersona: { type: 'personal' },
      },
      availability: {
        hasHome: homes.length > 0,
        hasBusiness: businesses.length > 0,
        hasPayoutMethod,
      },
      homes,
      businesses,
      setup: {
        steps: setupSteps,
        allDone: setupSteps.every((s) => s.done),
        profileCompleteness: {
          score: profileCompleteness,
          checks: profileChecks,
          missingFields: Object.entries(profileChecks)
            .filter(([, done]) => !done)
            .map(([field]) => field),
        },
      },
      statusItems: statusItems.slice(0, 6),
      cards: {
        personal: personalCard,
        ...(homeCard ? { home: homeCard } : {}),
        ...(businessCard ? { business: businessCard } : {}),
      },
      jumpBackIn: jumpBackIn.slice(0, 6),
      activity,
      neighborDensity,
    };

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json(payload);
  } catch (err) {
    logger.error('Hub endpoint error', { error: err.message, stack: err.stack });
    if (err.code === 'HOME_RECORD_UNAVAILABLE') return homeRecordService.sendError(res, err);
    if (['HOME_ACCESS_UNAVAILABLE', 'HOME_LIST_UNAVAILABLE', 'HOME_LIST_ACCESS_CHANGED'].includes(err.code)) {
      return homeListService.sendError(res, err);
    }
    res.status(500).json({ error: 'Failed to load hub data' });
  }
});

// ============================================================
// GET /api/hub/today
// Hub Today context card — weather, AQI, alerts, signals.
// ============================================================
// "Top local briefs around you" waits this long at most beside Today's own reads; past it, Today goes without them.
const LOCAL_BRIEFS_BUDGET_MS = 400;

// How long Today waits for each of weather, air quality and alerts (getHubToday's providerBudgetMs):
// enough for WeatherKit to be given up on (1.2 s) and Open-Meteo to answer instead. Past it Today opens without that one,
// and the request goes on to fill its cache for the next read. Without a budget, a service that never answered held Today
// for its own limit, up to six seconds.
const TODAY_PROVIDER_BUDGET_MS = 2500;

// `promise`'s answer, or `fallback` once `ms` has passed.
async function withinBudget(promise, ms, fallback) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  const answer = await Promise.race([Promise.resolve(promise).catch(() => fallback), late]);
  clearTimeout(timer);
  return answer;
}

// The person's top one or two Around you stories for their Today location (services/aroundYouService.js localBriefs).
async function localBriefsFor(userId, point = null) {
  const { localBriefs } = require('../services/aroundYouService');
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve([]), LOCAL_BRIEFS_BUDGET_MS); });
  const read = (async () => {
    const location = point || await require('../services/context/locationResolver').resolveLocation(userId);
    if (!location || location.source === 'none' || location.latitude == null) return [];
    return localBriefs({ latitude: location.latitude, longitude: location.longitude, town: location.town || null, userId });
  })().catch(() => []);
  const briefs = await Promise.race([read, late]);
  clearTimeout(timer);
  return Array.isArray(briefs) ? briefs : [];
}

router.get('/today', verifyToken, async (req, res) => {
  try {
    const { resolveLocation } = require('../services/context/locationResolver');
    const { todayAround } = require('../services/aroundYouService');
    const located = resolveLocation(req.user.id).catch(() => null);
    const weatherOut = {};
    const hub = getHubToday(req.user.id, { weatherOut, locationRead: located, providerBudgetMs: TODAY_PROVIDER_BUDGET_MS });
    // Around you read once for both "Top local briefs around you" and Today's long brief (founder, 2026-12-04).
    const around = located.then((location) => (location && location.source !== 'none' && location.latitude != null
      ? todayAround({ latitude: location.latitude, longitude: location.longitude, town: location.town || null, userId: req.user.id })
      : { localBriefs: [], dayItems: null })).catch(() => ({ localBriefs: [], dayItems: null }));
    // The brief is read beside Today's own reads and waited for briefly after them; it takes the forecast Today fetched.
    const brief = located.then((location) => (location && location.source !== 'none'
      ? dayBriefWithin({
        userId: req.user.id, location, hub, around: around.then((read) => read.dayItems),
        // `false`: Today asked and has no forecast, so the brief doesn't ask, and wait, again.
        weather: hub.then(() => ('weather' in weatherOut ? weatherOut.weather || false : null)),
      }) : null));
    const [today, localBriefs, morningBrief] = await Promise.all([hub, withinBudget(around.then((read) => read.localBriefs), LOCAL_BRIEFS_BUDGET_MS, []), brief]);
    const shownBrief = today && today.display_mode !== 'hidden' ? morningBrief : null;
    // A story the brief already lists isn't listed again under it.
    const listed = briefStoryIds(shownBrief);
    const result = today && typeof today === 'object' && !Array.isArray(today)
      ? {
        ...today,
        local_briefs: (localBriefs || []).filter((story) => !listed.has(story.story_id)).slice(0, 2),
        morning_brief: publicBrief(shownBrief),
      } : today;
    // Revalidate on every read (the ETag keeps an unchanged payload cheap): the
    // payload is the viewer's own area and home signals, so a device cache must
    // never hand it to the next account or keep it after an area change. The
    // ETag leaves out the build timestamps, so unchanged content answers 304.
    res.set('Cache-Control', 'private, no-cache');
    res.set('ETag', stableEtag(result));
    res.json(result);
  } catch (err) {
    logger.error('Hub today error', { error: err.message, userId: req.user.id });
    res.json({ today: null, error: 'CONTEXT_UNAVAILABLE' });
  }
});

// ============================================================
// GET /api/hub/today/brief
// Today's long brief alone, for the iPhone and Android Today tabs, which draw the weather, alerts and the household's
// calendar from Place and never read GET /today: { morning_brief, listed_story_ids }, for the home (?home_id=) or saved
// place (?saved_place_id=) the tab shows, so it is always about the place under its sky. It skips Today's own reads (the
// brief's alerts, pickups and dues come from them, and those screens show them in their own cards), so it costs a
// fraction of GET /today. `listed_story_ids` are the Around you stories the brief lists, which "Top local briefs around
// you" under it leaves out. morning_brief is null when there is no place or the brief can't be read in time.
// ============================================================
const BRIEF_ONLY_BUDGET_MS = 1500;
const UUID_PARAM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The place a phone's Today tab shows, as a location for the brief: ?home_id= (with the same access check as
 * GET /api/homes/:id/around) or ?saved_place_id= (the person's own saved place). Without either, the person's location
 * (resolveLocation), as web's Today. { status } for a refusal; { location: null } when the place has no point.
 */
async function briefPlace(req) {
  const { locationFromCoordinates, resolveLocation } = require('../services/context/locationResolver');
  const homeId = typeof req.query.home_id === 'string' ? req.query.home_id : null;
  const savedPlaceId = typeof req.query.saved_place_id === 'string' ? req.query.saved_place_id : null;
  if (homeId && savedPlaceId) return { status: 400, error: 'Give one place' };
  if (homeId) {
    if (!UUID_PARAM.test(homeId)) return { status: 400, error: 'Invalid Home id' };
    const placeIntelligenceService = require('../services/placeIntelligenceService');
    const [reader, home] = await Promise.all([
      placeIntelligenceService.readAccess(homeId, req.user.id),
      supabaseAdmin.from('Home').select('map_center_lat, map_center_lng').eq('id', homeId).maybeSingle(),
    ]);
    if (!reader) return { status: 403, error: 'You do not have access to this place.' };
    if (home.error) throw home.error;
    if (!home.data) return { status: 404, error: 'Home not found' };
    return { location: locationFromCoordinates({ latitude: home.data.map_center_lat, longitude: home.data.map_center_lng, homeId }) };
  }
  if (savedPlaceId) {
    if (!UUID_PARAM.test(savedPlaceId)) return { status: 400, error: 'Invalid saved place id' };
    const { data: place, error } = await supabaseAdmin.from('SavedPlace').select('latitude, longitude')
      .eq('id', savedPlaceId).eq('user_id', req.user.id).maybeSingle();
    if (error) throw error;
    if (!place) return { status: 404, error: 'Saved place not found' };
    return { location: locationFromCoordinates({ latitude: place.latitude, longitude: place.longitude, label: 'Saved place' }) };
  }
  const location = await resolveLocation(req.user.id).catch(() => null);
  return { location: location && location.source !== 'none' ? location : null };
}

router.get('/today/brief', verifyToken, async (req, res) => {
  try {
    const place = await briefPlace(req);
    if (place.status) return res.status(place.status).json({ error: place.error });
    const brief = place.location
      ? await dayBriefWithin({ userId: req.user.id, location: place.location, hub: null }, BRIEF_ONLY_BUDGET_MS) : null;
    const result = { morning_brief: publicBrief(brief), listed_story_ids: [...briefStoryIds(brief)] };
    res.set('Cache-Control', 'private, no-cache');
    res.set('ETag', stableEtag(result));
    return res.json(result);
  } catch (err) {
    logger.error('Hub today brief error', { error: err.message, userId: req.user.id });
    return res.json({ morning_brief: null, listed_story_ids: [] });
  }
});

// ============================================================
// GET /api/hub/today/around
// Around you (Today's second half) for the place GET /today resolves for the
// viewer: local headlines that link to their outlets
// (services/aroundYouService.js). `available` false means no switch shows.
// ?list=<all|talked|a topic>&before=<next> reads a list behind the first page.
// ============================================================
router.get('/today/around', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { resolveLocation } = require('../services/context/locationResolver');
    const { aroundYou, listQuery, EMPTY } = require('../services/aroundYouService');
    const location = await resolveLocation(req.user.id);
    return res.json(location.source === 'none' ? EMPTY
      : await aroundYou({ ...location, userId: req.user.id, ...listQuery(req.query) }));
  } catch (err) {
    logger.error('Hub around error', { error: err.message, userId: req.user.id });
    return res.status(500).json({ error: 'Failed to load what is around you' });
  }
});

// ============================================================
// GET /api/hub/briefings/:id
// Saved daily/evening briefing delivery detail for notification taps.
// ============================================================
router.get('/briefings/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(id)) {
      return res.status(400).json({ error: 'Invalid briefing id' });
    }

    const { data, error } = await supabaseAdmin
      .from('DailyBriefingDelivery')
      .select('id, briefing_date_local, briefing_kind, summary_text, signals_snapshot, location_geohash, composition_mode, status, delivered_at, created_at')
      .eq('id', id)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (error) {
      logger.error('Briefing delivery read error', { error: error.message, userId: req.user.id, briefingId: id });
      return res.status(500).json({ error: 'Failed to fetch briefing' });
    }

    if (!data || !data.summary_text) {
      return res.status(404).json({ error: 'Briefing not found' });
    }

    // Top local briefs around where the briefing was made (its ~1 km cell), else where the person is now (AYM).
    let point = null;
    if (typeof data.location_geohash === 'string' && data.location_geohash.length >= 4) {
      const { decodeGeohashBbox } = require('../utils/geohash');
      const box = decodeGeohashBbox(data.location_geohash);
      point = { latitude: (box.minLat + box.maxLat) / 2, longitude: (box.minLng + box.maxLng) / 2, source: 'briefing' };
    }
    const localBriefs = await localBriefsFor(req.user.id, point);
    // Same as /today: a stored briefing belongs to one account.
    res.set('Cache-Control', 'private, no-cache');
    res.json({ briefing: data, local_briefs: localBriefs });
  } catch (err) {
    logger.error('Briefing delivery error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch briefing' });
  }
});

// ============================================================
// GET /api/hub/preferences
// Returns the user's notification preferences (or defaults).
// ============================================================
// Postgres `time` columns read back as HH:MM:SS, but the apps offer, send
// (the PUT schema below) and compare HH:MM, so a saved briefing time never
// showed as the selected chip. Answer in the form the apps use.
const PREFERENCE_TIME_FIELDS = [
  'daily_briefing_time_local',
  'evening_briefing_time_local',
  'quiet_hours_start_local',
  'quiet_hours_end_local',
];

// `autopilot_paused_at` ("Pause all" on Taken care of) is told by GET /api/ai/taken-care-of, never here: installed apps
// see the row they always did.
function withHhmmTimes({ autopilot_paused_at: _pausedAt, ...prefs }) {
  const out = { ...prefs };
  for (const key of PREFERENCE_TIME_FIELDS) {
    if (typeof out[key] === 'string') out[key] = out[key].slice(0, 5);
  }
  return out;
}

// The person's preferences row, through the Data API or, when DIRECT_DB_READS (config/directDb.js) says so, on a
// direct connection as the Home access check does: "on" reads direct and falls back to the Data API on any failure,
// "shadow" answers from the Data API and compares. to_json gives the row's columns in the order `select('*')` does.
const PREFERENCES_ROW_SQL = 'select to_json(p) as row from "UserNotificationPreferences" p where p.user_id = $1';
function apiPreferencesRow(userId) {
  return supabaseAdmin.from('UserNotificationPreferences').select('*').eq('user_id', userId).maybeSingle();
}
async function directPreferencesRow(userId) {
  const rows = await directDb.read('hub_preferences', PREFERENCES_ROW_SQL, [userId]);
  return { data: rows[0]?.row || null, error: null };
}
async function preferencesRow(userId) {
  const mode = directDb.mode();
  if (mode === 'on') {
    try {
      return await directPreferencesRow(userId);
    } catch (error) {
      directDb.fellBack('hub_preferences', error);
      return apiPreferencesRow(userId);
    }
  }
  if (mode !== 'shadow') return apiPreferencesRow(userId);
  const started = performance.now();
  const direct = directPreferencesRow(userId)
    .then((read) => ({ read, ms: performance.now() - started }), (error) => ({ error }));
  const answer = await apiPreferencesRow(userId);
  const apiMs = performance.now() - started;
  direct.then(({ read, ms, error }) => directDb.compared('hub_preferences', error ? { error }
    : { differs: answer.error || JSON.stringify(read.data) === JSON.stringify(answer.data) ? [] : ['row'], directMs: ms, apiMs }));
  return answer;
}

router.get('/preferences', verifyToken, async (req, res) => {
  try {
    const { data, error } = await preferencesRow(req.user.id);

    if (error) {
      logger.error('Hub preferences read error', { error: error.message, userId: req.user.id });
      return res.status(500).json({ error: 'Failed to fetch preferences' });
    }

    // Return row or defaults
    const prefs = data ? {
      ...data,
      beacon_push_enabled: data.beacon_push_enabled ?? true,
      // "Moments from your connections" (services/moments/momentNotify.js): on unless the person turned it off.
      moments_enabled: data.moments_enabled ?? true,
      // "How was your visit?" a day after paying or visiting a business (services/businessReviews.js): on unless turned off.
      review_reminders_enabled: data.review_reminders_enabled ?? true,
      evening_briefing_enabled: data.evening_briefing_enabled ?? true,
      evening_briefing_time_local: data.evening_briefing_time_local || '18:00',
    } : {
      user_id: req.user.id,
      daily_briefing_enabled: true,
      daily_briefing_time_local: '07:30',
      daily_briefing_timezone: null,
      daily_briefing_prompted_at: null,
      evening_briefing_enabled: true,
      evening_briefing_time_local: '18:00',
      weather_alerts_enabled: true,
      aqi_alerts_enabled: true,
      mail_summary_enabled: true,
      gig_updates_enabled: true,
      beacon_push_enabled: true,
      moments_enabled: true,
      review_reminders_enabled: true,
      home_reminders_enabled: true,
      quiet_hours_start_local: null,
      quiet_hours_end_local: null,
      location_mode: 'primary_home',
      custom_latitude: null,
      custom_longitude: null,
      custom_label: null,
      // Suggestions from Pantopus: null until the person chooses (treated as off).
      suggestions_enabled: null,
      suggestions_muted: {},
      brief_interests: null,
    };

    prefs.daily_briefing_timezone = await resolveNotificationTimezone(req.user.id, prefs) || 'UTC';
    res.json({ preferences: withHhmmTimes(prefs) });
  } catch (err) {
    logger.error('Hub preferences error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch preferences' });
  }
});

// ============================================================
// PUT /api/hub/preferences
// Update notification preferences (partial update via upsert).
// ============================================================
const preferencesSchema = Joi.object({
  expected_user_id: Joi.string().uuid(),
  daily_briefing_enabled: Joi.boolean(),
  daily_briefing_time_local: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  daily_briefing_timezone: Joi.string().max(100).custom((value, helpers) => validTimezone(value) ? value : helpers.error('any.invalid')).allow(null),
  // Records that the briefing notice was shown. Sent as a boolean so
  // the server stamps the time — a client-supplied timestamp would let a
  // skewed clock re-arm or permanently suppress the ask.
  daily_briefing_prompted: Joi.boolean(),
  // Device fallback only fills an unset clock; the selected place still wins.
  device_timezone: Joi.string().max(100).custom((value, helpers) => validTimezone(value) ? value : helpers.error('any.invalid')),
  evening_briefing_enabled: Joi.boolean(),
  evening_briefing_time_local: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  weather_alerts_enabled: Joi.boolean(),
  aqi_alerts_enabled: Joi.boolean(),
  mail_summary_enabled: Joi.boolean(),
  gig_updates_enabled: Joi.boolean(),
  beacon_push_enabled: Joi.boolean(),
  // "Moments from your connections": the push when a connection adds a Moment. Only app builds with Moments send it.
  moments_enabled: Joi.boolean(),
  // "Review reminders": the one notice asking for a review of a business. Only app builds with it send it.
  review_reminders_enabled: Joi.boolean(),
  home_reminders_enabled: Joi.boolean(),
  quiet_hours_start_local: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/).allow(null),
  quiet_hours_end_local: Joi.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/).allow(null),
  location_mode: Joi.string().valid('viewing_location', 'primary_home', 'device_location', 'custom'),
  custom_latitude: Joi.number().min(-90).max(90).allow(null),
  custom_longitude: Joi.number().min(-180).max(180).allow(null),
  custom_label: Joi.string().max(255).allow(null, ''),
  // Suggestions from Pantopus (the AI morning brief and nudges). Only new app builds send it.
  suggestions_enabled: Joi.boolean(),
  // "Reset 'Fewer like this'": an empty object clears every mute; mutes are set by
  // POST /api/ai/nudges/:id/fewer, never here.
  suggestions_muted: Joi.object().max(0),
  // What Today's brief watches for (the once-only question on At home). An empty object is "Not now": it records the
  // ask, so the question isn't asked again. The server stamps asked_at.
  brief_interests: Joi.object({
    kids: Joi.array().items(Joi.string().valid(...BRIEF_KIDS)).unique().max(BRIEF_KIDS.length),
    roads: Joi.array().items(Joi.string().trim().min(1).max(80)).unique().max(6),
    outdoors: Joi.boolean(),
    pets: Joi.boolean(),
    government: Joi.boolean(),
  }),
}).min(1);

router.put('/preferences', verifyToken, validate(preferencesSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const updates = req.body;
    if (updates.expected_user_id && updates.expected_user_id !== userId) {
      return res.status(409).json({ error: 'Your account changed. Reload notification settings.' });
    }

    // If location_mode is 'custom', require custom coords
    if (updates.location_mode === 'custom') {
      if (updates.custom_latitude == null || updates.custom_longitude == null) {
        return res.status(400).json({
          error: 'Validation failed',
          message: 'Custom location mode requires custom_latitude and custom_longitude.',
        });
      }
    }

    // `daily_briefing_prompted` is a client-facing boolean; the stored
    // value is a server-stamped timestamp. Translate it here so a skewed
    // client clock can neither re-arm the ask nor suppress it forever.
    const { daily_briefing_prompted: prompted, device_timezone: deviceTimezone, expected_user_id: _expectedUserId, ...rest } = updates;
    const patch = { ...rest };
    // Choosing a new briefing location also chooses its local clock. Older
    // accounts may still have the former database-wide Pacific default.
    if (!Object.hasOwn(rest, 'daily_briefing_timezone')
      && ['location_mode', 'custom_latitude', 'custom_longitude'].some(key => Object.hasOwn(rest, key))) {
      patch.daily_briefing_timezone = null;
    }
    if (patch.brief_interests) patch.brief_interests = { ...patch.brief_interests, asked_at: new Date().toISOString() };
    if (prompted === true) patch.daily_briefing_prompted_at = new Date().toISOString();
    if (prompted === false) patch.daily_briefing_prompted_at = null;

    const { data: existing, error: readError } = await supabaseAdmin
      .from('UserNotificationPreferences').select('user_id').eq('user_id', userId).maybeSingle();
    if (readError) throw readError;
    if (!existing) {
      // Default on for new preferences, without changing any existing choice.
      const { error: createError } = await supabaseAdmin.from('UserNotificationPreferences')
        .upsert({ user_id: userId, daily_briefing_enabled: true, evening_briefing_enabled: true,
          daily_briefing_timezone: deviceTimezone || null },
          { onConflict: 'user_id', ignoreDuplicates: true });
      if (createError) throw createError;
    }
    if (deviceTimezone && !Object.hasOwn(rest, 'daily_briefing_timezone')) {
      // The notice may initialize a row created by saving a place. Never replace
      // a clock already saved by settings or a concurrent write.
      const { error: timezoneError } = await supabaseAdmin.from('UserNotificationPreferences')
        .update({ daily_briefing_timezone: deviceTimezone }).eq('user_id', userId)
        .is('daily_briefing_timezone', null);
      if (timezoneError) throw timezoneError;
    }
    // Apply only explicit choices. The insert-only default above cannot
    // overwrite a row created concurrently by another preference write.
    const { data, error } = await supabaseAdmin
      .from('UserNotificationPreferences')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error) {
      logger.error('Hub preferences update error', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to update preferences' });
    }

    // The briefing location mode feeds Hub Today; drop this user's cached copy.
    clearHubTodayCache(userId);
    res.json({ preferences: withHhmmTimes({ ...data, daily_briefing_timezone: await resolveNotificationTimezone(userId, data) || 'UTC' }) });
  } catch (err) {
    logger.error('Hub preferences update error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

// ============================================================
// GET /api/hub/discovery
// Returns curated nearby items for the Discovery module + the new
// Discover hub screen (T5.4.1 — iOS / Android / web).
// Query params: filter (gigs|people|businesses|posts|listings), lat, lng,
// limit, since (today), verified (true), freeOrWanted (true).
// Per-item structured fields (subtitle, price, rating, locality,
// verified, isFree, isWanted, createdAt) are additive — `meta` is kept
// as the flattened legacy string so the existing Hub Discovery rail
// keeps rendering unchanged.
// ============================================================
router.get('/discovery', verifyToken, async (req, res) => {
  const {
    filter = 'gigs',
    lat,
    lng,
    limit = 3,
    since,
    verified,
    freeOrWanted,
  } = req.query;
  const userId = req.user.id;
  const parsedLimit = Math.min(parseInt(limit) || 3, 10);
  const sinceToday = since === 'today';
  const verifiedOnly = verified === 'true';
  const freeOrWantedOnly = freeOrWanted === 'true';
  const todayCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  try {
    let items = [];

    // Launch cuts #3 (Marketplace), #4 (Open Gigs), #6 (Business directory):
    // these discovery rails are hidden for the first launch, so they come back empty.
    const hiddenFilter = { gigs: 'open_gigs', businesses: 'business_directory', listings: 'marketplace' }[filter];
    if (hiddenFilter && !isLaunchFeatureEnabled(hiddenFilter)) return res.json({ filter, items });

    switch (filter) {
      case 'gigs': {
        let query = supabaseAdmin
          .from('Gig')
          .select('id, title, price, category, status, created_at, description, user_id')
          .eq('status', 'open')
          .neq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(parsedLimit);
        if (sinceToday) query = query.gte('created_at', todayCutoff);
        if (freeOrWantedOnly) query = query.or('price.eq.0,price.is.null');
        const { data: gigs } = await query;

        const posterIds = Array.from(
          new Set((gigs || []).map((g) => g.user_id).filter(Boolean))
        );
        const [posters, posterPeople] = await Promise.all([
          posterIds.length
            ? supabaseAdmin.from('User').select('id, name, first_name, username').in('id', posterIds)
            : { data: [] },
          loadChatPeople(posterIds),
        ]);
        // Someone with a Local Profile goes by its name, as on their tasks and posts, and not by the account's first
        // name (services/chatPeople.js; reviewerRow names review writers the same way). A business, or anyone without
        // one, keeps the account row, so their name reads as before.
        const posterById = new Map((posters.data || []).map((u) => [u.id, reviewerRow(u, posterPeople)]));
        const posterDisplayName = (id) => {
          const u = posterById.get(id);
          if (!u) return null;
          return u.first_name || u.name || chosenUsernameOrNull(u.username) || null;
        };

        items = (gigs || []).map((g) => {
          const priceStr = g.price != null ? `$${Number(g.price).toFixed(0)}` : null;
          const isFree = g.price == null || Number(g.price) === 0;
          const postedBy = posterDisplayName(g.user_id);
          return {
            id: g.id,
            type: 'gig',
            title: g.title,
            meta: [priceStr, g.category].filter(Boolean).join(' · '),
            subtitle: postedBy ? `Posted by ${postedBy}` : (g.category || null),
            price: priceStr,
            category: g.category || 'General',
            createdAt: g.created_at,
            isFree,
            route: `/gigs/${g.id}`,
          };
        });
        break;
      }

      case 'people': {
        // No people directory: this query had no area, privacy or block rule and only ever
        // matched no one ('personal' isn't an account_type the column allows). Correcting the
        // value would list every account to any caller, so the lane lists no one.
        items = [];
        break;
      }

      case 'businesses': {
        // Discovery = OTHER users' published businesses near the current user.
        // 1) Get the set of business IDs the current user owns or has a seat in — exclude those.
        // 2) Only include businesses with a published BusinessProfile (paginated past 1,000 rows).
        const PROFILE_PAGE_SIZE = 1000;
        const [{ data: myTeams }, publishedProfiles] = await Promise.all([
          supabaseAdmin
            .from('BusinessTeam')
            .select('business_user_id')
            .eq('user_id', userId)
            .eq('is_active', true),
          (async () => {
            const profiles = [];
            for (let offset = 0; ; offset += PROFILE_PAGE_SIZE) {
              const { data: pageProfiles, error: profErr } = await supabaseAdmin
                .from('BusinessProfile')
                .select('business_user_id, categories')
                .eq('is_published', true)
                .order('business_user_id', { ascending: true })
                .range(offset, offset + PROFILE_PAGE_SIZE - 1);
              if (profErr || !pageProfiles?.length) break;
              profiles.push(...pageProfiles);
              if (pageProfiles.length < PROFILE_PAGE_SIZE) break;
            }
            return profiles;
          })(),
        ]);

        const myBusinessIds = new Set(
          (myTeams || []).map((t) => t.business_user_id).filter(Boolean)
        );
        const profileById = new Map(
          publishedProfiles
            .filter((p) => p.business_user_id && !myBusinessIds.has(p.business_user_id))
            .map((p) => [p.business_user_id, p])
        );
        const publishedIds = Array.from(profileById.keys());

        if (publishedIds.length === 0) {
          items = [];
          break;
        }

        // Chunk .in('id', ...) to <=100 UUIDs to stay safely under PostgREST URL length limits.
        // Each chunk returns its own top `parsedLimit`; a few chunks are read at a time.
        const IN_CHUNK = 100;
        const CHUNKS_AT_ONCE = 5;
        const idChunks = [];
        for (let i = 0; i < publishedIds.length; i += IN_CHUNK) {
          idChunks.push(publishedIds.slice(i, i + IN_CHUNK));
        }
        const bizUsers = [];
        for (let i = 0; i < idChunks.length; i += CHUNKS_AT_ONCE) {
          const results = await Promise.all(idChunks.slice(i, i + CHUNKS_AT_ONCE).map((idChunk) => {
            let query = supabaseAdmin
              .from('User')
              .select('id, username, name, profile_picture_url, average_rating, city, state, bio, created_at')
              .eq('account_type', 'business')
              .in('id', idChunk)
              .order('average_rating', { ascending: false, nullsFirst: false })
              .limit(parsedLimit);
            if (sinceToday) query = query.gte('created_at', todayCutoff);
            return query;
          }));
          for (const { data: chunkUsers } of results) {
            if (chunkUsers?.length) bizUsers.push(...chunkUsers);
          }
        }

        bizUsers.sort((a, b) => {
          const ra = a.average_rating ?? -Infinity;
          const rb = b.average_rating ?? -Infinity;
          return rb - ra;
        });

        items = bizUsers.slice(0, parsedLimit).map((b) => {
          const profile = profileById.get(b.id);
          // BusinessProfile stores a `categories` array; the rail shows the first.
          const category = (Array.isArray(profile?.categories) && profile.categories[0]) || null;
          const ratingStr = b.average_rating ? `${b.average_rating.toFixed(1)} stars` : null;
          // Published businesses on the discover page count as
          // "verified" for the chip — the publish gate already filters
          // unprofiled businesses out.
          return {
            id: b.id,
            type: 'business',
            title: b.name || b.username,
            meta: [ratingStr, b.city].filter(Boolean).join(' · '),
            subtitle: [inWords(category), b.city].filter(Boolean).join(' · ') || null,
            category,
            rating: b.average_rating != null ? Number(b.average_rating.toFixed(1)) : null,
            avatarUrl: b.profile_picture_url,
            createdAt: b.created_at,
            verified: true,
            // Web opens the public business page by handle (/b/:username).
            username: b.username || null,
            route: `/businesses/${b.id}`,
          };
        }).filter((p) => !verifiedOnly || p.verified);
        break;
      }

      case 'posts': {
        // Posts live in Pulse, which applies the viewer's area and each post's visibility;
        // every client's Posts tab points there. This lane has no such rules, so it lists
        // nothing rather than the newest posts of everyone.
        items = [];
        break;
      }

      case 'listings': {
        let query = supabaseAdmin
          .from('Listing')
          .select('id, title, price, category, condition, created_at, user_id, is_wanted, budget_max, status, media_urls')
          .eq('status', 'active')
          .neq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(parsedLimit);
        if (sinceToday) query = query.gte('created_at', todayCutoff);
        if (freeOrWantedOnly) query = query.or('price.eq.0,price.is.null,is_wanted.eq.true');
        const { data: listings } = await query;

        const sellerIds = Array.from(
          new Set((listings || []).map((l) => l.user_id).filter(Boolean))
        );
        const [sellers, listedSellers] = await Promise.all([
          sellerIds.length
            ? supabaseAdmin.from('User').select('id, name, first_name, username, city').in('id', sellerIds)
            : { data: [] },
          loadListedPeople(sellerIds),
        ]);
        // Named as the gigs rail names posters, and placed as in people lists: a seller with a Local Profile only where
        // it shows them, and only by a username they chose (services/chatPeople.js listedPerson).
        const sellerById = new Map((sellers.data || []).map((u) => [u.id, listedPerson(u, listedSellers)]));

        items = (listings || []).map((l) => {
          const seller = sellerById.get(l.user_id);
          const sellerName = seller?.first_name || seller?.name || seller?.username || null;
          const isWanted = l.is_wanted === true;
          const isFree = !isWanted && (l.price == null || Number(l.price) === 0);
          const priceStr = isWanted
            ? wantedText(l)
            : (isFree ? 'Free' : `$${Number(l.price).toFixed(0)}`);
          const subtitleParts = [sellerName, seller?.city].filter(Boolean);
          const mediaUrl = Array.isArray(l.media_urls) && l.media_urls.length > 0
            ? l.media_urls[0]
            : null;
          return {
            id: l.id,
            type: 'listing',
            title: l.title,
            meta: [priceStr, l.category].filter(Boolean).join(' · '),
            subtitle: subtitleParts.length ? subtitleParts.join(' · ') : (l.category || null),
            price: priceStr,
            category: l.category || 'General',
            avatarUrl: mediaUrl,
            createdAt: l.created_at,
            isFree,
            isWanted,
            route: `/listings/${l.id}`,
          };
        });
        break;
      }

      default:
        return res.status(400).json({
          error: 'Invalid filter. Use: gigs, people, businesses, posts, listings',
        });
    }

    res.json({ filter, items });
  } catch (err) {
    logger.error('Hub discovery error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Discovery failed' });
  }
});

// ============================================================
// POST /api/hub/dismiss-density-milestone
// Marks the current density milestone as seen so it won't show again.
// Body: { homeId: string, milestone: number }
// ============================================================
router.post('/dismiss-density-milestone', verifyToken, async (req, res) => {
  const userId = req.user.id;
  const { homeId, milestone } = req.body;

  if (!homeId || !milestone || typeof milestone !== 'number') {
    return res.status(400).json({ error: 'homeId and numeric milestone required' });
  }

  try {
    const { error } = await supabaseAdmin
      .from('HomeOccupancy')
      .update({ density_milestone_seen: milestone })
      .eq('home_id', homeId)
      .eq('user_id', userId)
      .eq('is_active', true);

    if (error) {
      logger.warn('Failed to dismiss density milestone', { userId, homeId, error: error.message });
      return res.status(500).json({ error: 'Failed to dismiss milestone' });
    }

    res.json({ ok: true });
  } catch (err) {
    logger.error('Dismiss density milestone error', { error: err.message });
    res.status(500).json({ error: 'Failed to dismiss milestone' });
  }
});

module.exports = router;
