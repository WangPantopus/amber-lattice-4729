/**
 * Block Founders (Wave 3, final slice) — the growth mechanic.
 *
 * Three moves, all riding live infrastructure:
 *   RANKS   "Verified home #2 on your block" — a permanent, scarce
 *           claim per geohash-6 cell, assigned first-come on a
 *           verified home's first read. The UNIQUE (geohash6, rank)
 *           constraint is the arbiter: racing instances retry into
 *           the next free rank, nobody mints a duplicate. Founding
 *           order is recorded from feature launch (documented — we do
 *           not fake historical order).
 *   METERS  per-section unlock progress ("bill benchmark: 4 of 10
 *           verified homes") from the density primitive's insider
 *           read. Shown ONLY to a T4 occupant of the cell — the route
 *           enforces it; previews and lower tiers keep the k-anon
 *           buckets.
 *   INVITES real postcards to nearby addresses, wearing the
 *           neighbor-messaging safeguards wholesale: template-only
 *           content, sender anonymized to their street (never name or
 *           unit), 3/sender/week cap, 90-day per-recipient dedup
 *           across ALL senders (no pile-on), a permanent per-address
 *           opt-out registry checked before every send, and no
 *           invites to addresses already on Pantopus.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { encodeGeohash } = require('../utils/geohash');
const { computeAddressHash } = require('../utils/normalizeAddress');
const { readRawCountForVerifiedInsider } = require('./place/densityReader');
const realRentService = require('./realRentService');
const foundingWindow = require('./place/foundingWindow');
const { mailVendorService } = require('./addressValidation');
const { UNIT_TOKEN_RE, suppressionHashFor } = require('./addressValidation/mailSuppression');
const { outcomeFor, RECONCILE_GRACE_MS, AUTO_RESEND_WINDOW_MS, RECONCILE_BATCH } = require('./addressValidation/mailEvents');
const { generateLetterCode } = require('./residencyLetterService');

const WEEKLY_INVITE_CAP = 3;
const RECIPIENT_DEDUP_DAYS = 90;
const RANK_RETRY_LIMIT = 5;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// The unlock meters.
//
// Two different readings, deliberately:
//   * `real_rent` counts RENT REPORTS in the cell, not verified homes.
//     It is the flagship unlock and the only meter whose progress the
//     resident can move by asking a neighbor — a block of 25 verified
//     owner-occupiers has no rents to pool, and a meter that claimed
//     otherwise would be a lie the section then fails to honor.
//   * the others count VERIFIED HOMES, which is what actually gates
//     them: bill_benchmark's floor is the audited k-anon minimum, and
//     the density bucket flips 'few' → 'growing' at 25.
const METERS = [
  { id: 'real_rent', label: 'Real rents on your block', needed: 10, source: 'rent_reports' },
  // Labelled for what it MEASURES, not for a section it does not
  // actually gate. bill_benchmark's real gate is BillBenchmark rows with
  // household_count >= 10, which needs neighbours to opt in and have
  // paid bills on file — a cell can hold 12 verified homes and still
  // have no benchmark. A meter reading "Bill benchmark 12 of 10 ·
  // unlocked" beside a section that says "not available" is the kind of
  // small lie that costs a product its credibility, so this one now
  // names the verified-home milestone it genuinely tracks.
  { id: 'verified_homes', label: 'Ten verified homes', needed: 10, source: 'verified_homes' },
  { id: 'block_growing', label: '“Growing block” status', needed: 25, source: 'verified_homes' },
];

class BlockFoundersError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function cellForHome(home) {
  // Number(null) is 0 — a finite value — so a missing coordinate must
  // be rejected BEFORE coercion or the home lands in the (0,0) cell.
  if (home.map_center_lat == null || home.map_center_lng == null) return null;
  const lat = Number(home.map_center_lat);
  const lng = Number(home.map_center_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return encodeGeohash(lat, lng, 6);
}

/** HTML-escape. Every interpolation into a postcard template goes through this. */
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STREET_MAX_LEN = 40;

// A printable street must LOOK like a street, not merely end in one.
//
// Red-teaming the first version of this proved that a trailing street
// type is not a shape test: "Way", "Walk", "Run", "Row", "Path" and
// "Loop" are ordinary English words, so "Claim $500 at
// pantopus-refund.com Way" and "MIKE ROSSI AT 14B IS A MOLESTER - Way"
// both passed and were printed, in bold, on physical mail. The channel
// carries whatever language fits in the character whitelist.
//
// So the shape is now constrained the way a real street name is:
//   * at most 4 tokens before the street type (covers
//     "Martin Luther King Jr Blvd");
//   * no token longer than 15 characters;
//   * no run of 3+ digits anywhere (kills phone numbers);
//   * no token containing a dot followed by 2-4 letters (kills domains).
const STREET_TYPES = 'st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|ct|court'
  + '|pl|place|ter|terrace|pkwy|parkway|cir|circle|hwy|highway|way|trl|trail|loop|run|row|walk|path';
const STREET_SUFFIX_RE = new RegExp(`^[A-Za-z0-9 .'-]{1,40}\\b(${STREET_TYPES})\\.?$`, 'i');
const DIGIT_RUN_RE = /\d{3,}/;
const DOMAINISH_RE = /\.[A-Za-z]{2,4}\b/;
const STREET_TOKEN_MAX = 15;
const STREET_TOKENS_BEFORE_TYPE_MAX = 4;

/** Does this look like a street NAME, rather than a sentence ending in one? */
function looksLikeStreetName(value) {
  const v = String(value || '').trim();
  if (!v || !STREET_SUFFIX_RE.test(v)) return false;
  if (DIGIT_RUN_RE.test(v)) return false;
  if (DOMAINISH_RE.test(v)) return false;
  const tokens = v.split(/\s+/);
  if (tokens.length - 1 > STREET_TOKENS_BEFORE_TYPE_MAX) return false;
  return tokens.every((t) => t.length <= STREET_TOKEN_MAX);
}

/**
 * The ONLY sender-derived text that reaches a printed card: their street.
 *
 * SOURCE MATTERS MORE THAN SANITIZING. This used to read the free-text
 * `Home.address` (Joi accepts any 5-255 characters) and try to prove the
 * result was a street name. That cannot work: several real street types
 * are also ordinary English words, so "1 Call 555 0100 Now Free Money
 * Way" passes every shape check and prints verbatim on physical mail
 * sent under Pantopus's return address. An allowlist over attacker-
 * controlled prose is not a control.
 *
 * So the text now comes from `HomeAddress.address_line1_norm` — the
 * VENDOR-VALIDATED, normalized address. The sender's home is verified,
 * which means a postcard was physically delivered to it, so its
 * canonical address is a real deliverable street by construction; a
 * slogan cannot occupy that column. When it is missing for any reason
 * the card falls back to "your street" and reads perfectly well.
 *
 * The house-number strip, the unit strip, the character whitelist and
 * the HTML escape all remain, as defence in depth behind that source.
 *
 * @returns {Promise<string>}
 */
async function streetOnly(home) {
  let line1 = '';
  try {
    if (home && home.address_hash) {
      const { data } = await supabaseAdmin
        .from('HomeAddress')
        .select('address_line1_norm')
        .eq('address_hash', home.address_hash)
        .maybeSingle();
      line1 = String((data && data.address_line1_norm) || '');
    }
  } catch (err) {
    logger.warn('blockFounders: canonical street lookup failed', { homeId: home && home.id, error: err.message });
  }
  return sanitizeStreet(line1);
}

/** Pure: the printable street for an already-canonical line 1. */
function sanitizeStreet(line1) {
  const first = String(line1 || '').split(',')[0].trim();
  const withoutNumber = first.replace(/^[0-9][0-9A-Za-z-]*\s+/, '');
  const withoutUnit = withoutNumber.replace(UNIT_TOKEN_RE, '');
  const safe = withoutUnit
    .replace(/[^A-Za-z0-9 .'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, STREET_MAX_LEN)
    .trim();
  return looksLikeStreetName(safe) ? safe : 'your street';
}

/**
 * Assign (or return) the home's permanent founding rank in its cell.
 * First-come: one past the highest rank given, retried on the unique
 * constraint when instances race — the loser takes the next number, so
 * no rank is skipped.
 * @returns {Promise<object|null>} the BlockFounder row, or null when
 *   the home has no usable coordinates.
 */
async function ensureFounderRank({ home, userId }) {
  const geohash6 = cellForHome(home);
  if (!geohash6) return null;

  const { data: existing } = await supabaseAdmin
    .from('BlockFounder')
    .select('*')
    .eq('home_id', home.id)
    .maybeSingle();
  if (existing) return existing;

  for (let attempt = 0; attempt < RANK_RETRY_LIMIT; attempt += 1) {
    const { data: last } = await supabaseAdmin
      .from('BlockFounder')
      .select('rank')
      .eq('geohash6', geohash6)
      .order('rank', { ascending: false })
      .limit(1)
      .maybeSingle();
    const rank = (last?.rank || 0) + 1;

    const { data: inserted, error } = await supabaseAdmin
      .from('BlockFounder')
      .insert({
        id: crypto.randomUUID(),
        home_id: home.id,
        user_id: userId,
        geohash6,
        rank,
        established_at: new Date().toISOString(),
      })
      .select()
      .maybeSingle();
    if (inserted) return inserted;
    // Unique violation on (geohash6, rank) → someone else took it; on
    // (home_id) → someone else ranked THIS home concurrently: re-read.
    const { data: raced } = await supabaseAdmin
      .from('BlockFounder')
      .select('*')
      .eq('home_id', home.id)
      .maybeSingle();
    if (raced) return raced;
    if (error) logger.warn('blockFounders: rank insert retry', { homeId: home.id, rank, error: error.message });
  }
  logger.error('blockFounders: rank assignment exhausted retries', { homeId: home.id, geohash6 });
  return null;
}

/**
 * The founders panel for a VERIFIED occupant (route-gated T4):
 * their permanent rank, the cell's verified count, the unlock meters,
 * and this week's remaining invite budget.
 */
async function getBlockStatus({ home, userId }) {
  const geohash6 = cellForHome(home);
  if (!geohash6) return { available: false, reason: 'NO_COORDINATES' };

  // Rank first (it may insert), then everything else in parallel — including
  // the founding window, which must see the freshly assigned rank.
  const founder = await ensureFounderRank({ home, userId });
  const [verifiedCount, rentReports, { count: weekCount }, window] = await Promise.all([
    readRawCountForVerifiedInsider(geohash6),
    realRentService.countCellReports(geohash6),
    supabaseAdmin
      .from('BlockInvite')
      .select('id', { count: 'exact', head: true })
      .eq('sender_user_id', userId)
      .gte('created_at', new Date(Date.now() - WEEK_MS).toISOString()),
    // The Founding Neighbor tier (Wedge v2 D5): the first 5 in the cell,
    // within 21 days of the first — derived, never stored.
    foundingWindow.cellFoundingWindow(geohash6),
  ]);

  const readingFor = (source) => (source === 'rent_reports' ? rentReports : verifiedCount);
  const isFounding = foundingWindow.isFoundingRow(founder, window);

  return {
    available: true,
    rank: founder ? founder.rank : null,
    established_at: founder ? founder.established_at : null,
    verified_count: verifiedCount,
    rent_reports: rentReports,
    meters: METERS.map((m) => {
      const reading = readingFor(m.source);
      return {
        id: m.id,
        label: m.label,
        current: Math.min(reading, m.needed),
        needed: m.needed,
        unlocked: reading >= m.needed,
      };
    }),
    invites_remaining: Math.max(0, WEEKLY_INVITE_CAP - (weekCount || 0)),
    invites_weekly_cap: WEEKLY_INVITE_CAP,
    // False while no printer is set up or invitations are paused: the apps leave the form out.
    invites_by_mail: mailVendorService.blockFoundersMailEnabled(),
    founding: {
      is_founding: isFounding,
      slot: isFounding ? founder.rank : null,
      slots_total: window.slots_total,
      slots_taken: window.taken,
      slots_open: window.slots_open,
      window_open: window.open,
      window_ends_at: window.ends_at,
    },
  };
}

// ── Invites ──────────────────────────────────────────────────

// The RECIPIENT address is the second sender-controlled text channel
// onto the same physical card: Lob prints line1 and city in the
// delivery block. The old version allowed 100 arbitrary characters in
// line1 and 60 in city, so a sender could mail a stranger a card whose
// address block read "MIKE ROSSI AT 14B IS A MOLESTER" — larger, and
// with no sanitizer at all, than the sender-street channel that was
// being so carefully guarded.
//
// A US delivery line has a shape: house number, street name, optional
// unit. Requiring it costs nothing (a malformed address would not have
// been delivered anyway) and closes the channel.
const HOUSE_NUMBER_RE = /^\d+[A-Za-z]?(-\d+[A-Za-z]?)?\s+/;
const CITY_RE = /^[A-Za-z][A-Za-z .'-]{1,29}$/;
const RECIPIENT_LINE1_MAX = 60;

function cleanAddressInput(recipient) {
  const line1 = String((recipient && recipient.line1) || '').replace(/\s+/g, ' ').trim().slice(0, RECIPIENT_LINE1_MAX);
  const city = String((recipient && recipient.city) || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  // Validate BEFORE truncating — 'Oregon'.slice(0, 2) would silently
  // pass as 'OR' when the sender typed the wrong thing.
  const stateRaw = String((recipient && recipient.state) || '').trim();
  const state = /^[A-Za-z]{2}$/.test(stateRaw) ? stateRaw.toUpperCase() : '';
  const zip = String((recipient && recipient.zip) || '').trim().slice(0, 10);
  if (!line1 || !city || !/^[A-Z]{2}$/.test(state) || !/^\d{5}(-\d{4})?$/.test(zip)) {
    throw new BlockFoundersError('Enter the home\'s street address, city, state, and ZIP.', 'BAD_ADDRESS');
  }
  // Shape, not just presence: a house number, then something that reads
  // as a street name (with an optional unit after it).
  const rest = line1.replace(HOUSE_NUMBER_RE, '');
  const streetPart = rest.replace(UNIT_TOKEN_RE, '').trim();
  if (!HOUSE_NUMBER_RE.test(line1) || !looksLikeStreetName(streetPart) || !CITY_RE.test(city)) {
    throw new BlockFoundersError(
      'That does not look like a US street address. Enter it as it appears on the mailbox.',
      'BAD_ADDRESS',
    );
  }
  return { line1, city, state, zip };
}

function inviteFrontHtml() {
  return `<html><body style="width:6.25in;height:4.25in;margin:0;display:flex;align-items:center;justify-content:center;background:#0284c7;color:#fff;font-family:Helvetica,Arial,sans-serif;">
    <div style="text-align:center;padding:0.4in;">
      <div style="font-size:34px;font-weight:bold;">Your block is forming</div>
      <div style="font-size:16px;margin-top:12px;">Verified homes on your street are already comparing bills, flood costs, and more.</div>
    </div></body></html>`;
}

function inviteBackHtml({ street, verifiedCount, optOutCode }) {
  // A failed density read arrives as null, NOT 0 — printing "0 homes
  // near you are already verified" on a card because a query failed is
  // a confident statement we cannot support. Unknown falls back to the
  // sentence that is true either way.
  const countLine = Number.isFinite(verifiedCount) && verifiedCount >= 2
    ? `${escapeHtml(verifiedCount)} homes near you are already verified.`
    : 'Homes near you are starting to verify.';
  // Every interpolated value is escaped. `street` derives from
  // sender-controlled text (see streetOnly) and `optOutCode` is the
  // recipient's kill switch — markup reaching either would let a sender
  // author the card or hide the opt-out line.
  return `<html><body style="width:6.25in;height:4.25in;margin:0;font-family:Helvetica,Arial,sans-serif;color:#111827;">
    <div style="padding:0.45in 0.5in;">
      <div style="font-size:15px;line-height:1.5;">A verified home on <b>${escapeHtml(street)}</b> invited this address to Pantopus. ${countLine}</div>
      <div style="font-size:15px;line-height:1.5;margin-top:10px;">See what your address already knows — flood risk, air quality, what homes near you pay for utilities — free, no account needed:</div>
      <div style="font-size:22px;font-weight:bold;margin-top:10px;">pantopus.com/start</div>
      <div style="font-size:10px;color:#6b7280;margin-top:26px;line-height:1.5;">This invitation was mailed through Pantopus; the sender chose the address but never wrote this text, and your address was not shared with anyone. To never receive another: pantopus.com/no-mail/${escapeHtml(optOutCode)}</div>
    </div></body></html>`;
}

function memberHashFor(address) {
  return computeAddressHash(
    address.line1.replace(/[.,]/g, '').replace(/\s+/g, ' ').trim(),
    '',
    address.city.replace(/[.,]/g, '').replace(/\s+/g, ' ').trim(),
    address.state,
    address.zip.replace(/\D/g, '').slice(0, 5),
  );
}

/** The whole card, from what its row saved, so a repeat prints the identical card. */
function inviteCard({ street, verified_count: verifiedCount }, optOutCode) {
  return {
    description: 'Pantopus block invite',
    useType: 'marketing',
    frontHtml: inviteFrontHtml(),
    backHtml: inviteBackHtml({ street, verifiedCount, optOutCode }),
  };
}

/**
 * A safeguard that could not be read refuses the send. supabase-js returns a
 * failed read as { error } and never throws, and an unread opt-out list, member
 * check or count looks exactly like "no rows" — a pass. A card paid for and
 * mailed to an address that opted out cannot be unsent, so the answer is the
 * same retryable refusal as a failed reservation.
 */
function safeguardUnavailable(check, error, userId) {
  logger.error('blockFounders: invite safeguard read failed', { check, userId, error: error.message });
  return new BlockFoundersError('The invitation could not be sent. Try again shortly.', 'SEND_FAILED');
}

/**
 * Send one template postcard invite. Every safeguard is checked
 * server-side, in order, before any money is spent:
 * opt-out registry → already-on-Pantopus → 90-day recipient dedup →
 * sender weekly cap.
 */
async function sendInvite({ home, userId, recipient }) {
  if (!mailVendorService.blockFoundersMailEnabled()) {
    throw new BlockFoundersError('Invitations by mail are paused right now. Try again later.', 'INVITES_PAUSED');
  }
  const geohash6 = cellForHome(home);
  if (!geohash6) throw new BlockFoundersError('This home has no usable location.', 'NO_COORDINATES');

  const address = cleanAddressInput(recipient);
  // TWO hashes, deliberately:
  //   * memberHash uses the platform-wide computeAddressHash, because it
  //     is compared against Home.address_hash which is written with it;
  //   * suppressionHash is the STRICTER form (punctuation stripped, ZIP+4
  //     truncated, unit split out) used for the opt-out registry and the
  //     dedup. Those two are promises to a person who never asked to
  //     hear from us, and the loose hash let trivial formatting variants
  //     of one mailbox ("1425 SE Oak St." vs "1425 SE Oak St") defeat
  //     both — a permanent opt-out that a period bypasses is not one.
  // Home.address_hash is written platform-wide with computeAddressHash,
  // so the already-member gate must use it — but the RAW input is
  // normalized first, or a trailing period defeats the gate and mails a
  // recruitment card to an existing member.
  const memberHash = memberHashFor(address);
  const suppressionHash = suppressionHashFor(address);

  // Read the registry under BOTH hashes. A suppression must never
  // regress because the hashing scheme changed underneath it.
  const { data: optedOutRows, error: optOutError } = await supabaseAdmin
    .from('BlockInviteOptOut')
    .select('address_hash')
    .in('address_hash', [suppressionHash, memberHash]);
  if (optOutError) throw safeguardUnavailable('opt_out', optOutError, userId);
  if (optedOutRows && optedOutRows.length > 0) {
    throw new BlockFoundersError('That address has asked not to receive invitations.', 'OPTED_OUT');
  }

  // Home.address_hash is not unique: two homes at one address made
  // maybeSingle() fail, and that failure read as "not a member".
  const { data: existingHomes, error: memberError } = await supabaseAdmin
    .from('Home')
    .select('id')
    .eq('address_hash', memberHash)
    .limit(1);
  if (memberError) throw safeguardUnavailable('already_member', memberError, userId);
  if (existingHomes && existingHomes.length > 0) {
    throw new BlockFoundersError('That address is already on Pantopus.', 'ALREADY_MEMBER');
  }

  const dedupSince = new Date(Date.now() - RECIPIENT_DEDUP_DAYS * DAY_MS).toISOString();
  const { count: recentToRecipient, error: dedupError } = await supabaseAdmin
    .from('BlockInvite')
    .select('id', { count: 'exact', head: true })
    .in('recipient_address_hash', [suppressionHash, memberHash])
    .gte('created_at', dedupSince);
  if (dedupError) throw safeguardUnavailable('recipient_dedup', dedupError, userId);
  if ((recentToRecipient || 0) > 0) {
    throw new BlockFoundersError('That address was invited recently — one invitation per season, from anyone.', 'RECENTLY_INVITED');
  }

  const { count: weekCount, error: weekError } = await supabaseAdmin
    .from('BlockInvite')
    .select('id', { count: 'exact', head: true })
    .eq('sender_user_id', userId)
    .gte('created_at', new Date(Date.now() - WEEK_MS).toISOString());
  if (weekError) throw safeguardUnavailable('weekly_cap', weekError, userId);
  if ((weekCount || 0) >= WEEKLY_INVITE_CAP) {
    throw new BlockFoundersError(`You've sent this week's ${WEEKLY_INVITE_CAP} invitations.`, 'WEEKLY_CAP');
  }

  // ── RESERVE, then verify, then spend ────────────────────────
  //
  // The checks above are read-then-write with nothing serializing them.
  // Fired concurrently they all pass, and every request then mails a
  // real postcard: the weekly cap and the 90-day dedup are both
  // bypassable by parallelism, and the money is already gone by the
  // time the rows land.
  //
  // So the row goes in FIRST, as a reservation, and the invariants are
  // re-counted with it present. A loser deletes its own reservation and
  // refuses. Two racers can both abort (the user retries) — that is the
  // right direction to fail for something that spends money and mails a
  // stranger.
  //
  // Reserving first also fixes the old ordering's other flaw: the card
  // used to be mailed BEFORE the record existed, so a failed insert
  // meant a postcard in the mail with no row — invisible to the dedup,
  // and with an opt-out code that redeemed to nothing.
  const optOutCode = generateLetterCode();
  const nowIso = new Date().toISOString();
  const reservationId = crypto.randomUUID();
  const { error: reserveErr } = await supabaseAdmin
    .from('BlockInvite')
    .insert({
      id: reservationId,
      sender_home_id: home.id,
      sender_user_id: userId,
      geohash6,
      // The SUPPRESSION hash: this column feeds the 90-day dedup and,
      // via redeemOptOut, the permanent registry — both must be immune
      // to formatting variants of the same mailbox.
      recipient_address_hash: suppressionHash,
      recipient_address: address,
      opt_out_code: optOutCode,
      // BlockInvite_status_check allows only 'created' and 'failed', so
      // a 'reserved' status failed every invitation here. Nothing reads
      // the status: the dedup, the weekly cap and the opt-out count rows
      // of any status. A reservation is the row whose lob_id is still
      // null; the confirm below sets it.
      status: 'created',
      dispatch_status: 'reserved',
      created_at: nowIso,
    });
  if (reserveErr) {
    logger.error('blockFounders: invite reservation failed', { userId, error: reserveErr.message });
    throw new BlockFoundersError('The invitation could not be sent. Try again shortly.', 'SEND_FAILED');
  }

  const releaseReservation = async () => {
    const { error } = await supabaseAdmin.from('BlockInvite').delete().eq('id', reservationId);
    // A reservation that stays errs toward silence: it holds one of the
    // sender's weekly invitations and suppresses the address, and no card
    // goes out.
    if (error) logger.error('blockFounders: invite reservation release failed', { inviteId: reservationId, error: error.message });
  };

  // Re-count WITH the reservation present. Anything above the allowance
  // means a concurrent request beat us to the budget.
  const [
    { count: recipientNow, error: recipientNowError },
    { count: weekNow, error: weekNowError },
  ] = await Promise.all([
    supabaseAdmin
      .from('BlockInvite')
      .select('id', { count: 'exact', head: true })
      .in('recipient_address_hash', [suppressionHash, memberHash])
      .gte('created_at', dedupSince),
    supabaseAdmin
      .from('BlockInvite')
      .select('id', { count: 'exact', head: true })
      .eq('sender_user_id', userId)
      .gte('created_at', new Date(Date.now() - WEEK_MS).toISOString()),
  ]);
  if (recipientNowError || weekNowError) {
    await releaseReservation().catch(() => {});
    throw safeguardUnavailable(recipientNowError ? 'recipient_dedup_recount' : 'weekly_cap_recount',
      recipientNowError || weekNowError, userId);
  }
  if ((recipientNow || 0) > 1) {
    await releaseReservation().catch(() => {});
    throw new BlockFoundersError('That address was invited recently — one invitation per season, from anyone.', 'RECENTLY_INVITED');
  }
  if ((weekNow || 0) > WEEKLY_INVITE_CAP) {
    await releaseReservation().catch(() => {});
    throw new BlockFoundersError(`You've sent this week's ${WEEKLY_INVITE_CAP} invitations.`, 'WEEKLY_CAP');
  }

  const provider = mailVendorService.getProvider('block_founders');
  const cardFields = { street: await streetOnly(home), verified_count: await readRawCountForVerifiedInsider(geohash6) };
  // The printer and the card go on the row before the printer is called: a
  // piece finishes with the printer that accepted it, and a repeat under the
  // same key must print the identical card. Without that record there is no send.
  const { error: intentErr } = await supabaseAdmin
    .from('BlockInvite')
    .update({ mail_provider: provider.name, dispatch_status: 'dispatching', card_fields: cardFields })
    .eq('id', reservationId);
  if (intentErr) {
    await releaseReservation().catch(() => {});
    logger.error('blockFounders: invite intent failed', { inviteId: reservationId, error: intentErr.message });
    throw new BlockFoundersError('The postcard could not be sent. Try again shortly.', 'SEND_FAILED');
  }

  const invitesRemaining = Math.max(0, WEEKLY_INVITE_CAP - (weekNow || 0));
  let lob;
  try {
    lob = await provider.sendCustomPostcard(address, inviteCard(cardFields, optOutCode), { inviteId: reservationId });
    mailVendorService.noteSendResult(provider.name, true);
  } catch (err) {
    mailVendorService.noteSendResult(provider.name, err.definitelyRejected === true);
    logger.error('blockFounders: invite send failed', { inviteId: reservationId, definitelyRejected: err.definitelyRejected === true });
    if (err.definitelyRejected === true) {
      // Nothing was mailed, so the reservation must not linger — it would
      // silently consume the sender's budget and suppress the recipient.
      await releaseReservation().catch(() => {});
      throw new BlockFoundersError('The postcard could not be sent. Try again shortly.', 'SEND_FAILED');
    }
    // A timeout is not evidence that nothing was accepted. The reservation
    // stays, which holds the sender's budget and the recipient's 90 days, and
    // the printer is asked about this piece before anything is sent again.
    const { error: pendingErr } = await supabaseAdmin
      .from('BlockInvite')
      .update({ dispatch_status: 'delivery_unknown' })
      .eq('id', reservationId);
    if (pendingErr) logger.error('blockFounders: invite pending state failed', { inviteId: reservationId, error: pendingErr.message });
    return {
      sent: true,
      pending: true,
      message: 'We saved your invitation and will mail it once the printer confirms. We won\'t mail it twice.',
      invites_remaining: invitesRemaining,
    };
  }

  const { error: confirmErr } = await supabaseAdmin
    .from('BlockInvite')
    .update({ status: 'created', lob_id: lob.vendorJobId, dispatch_status: 'accepted' })
    .eq('id', reservationId);
  if (confirmErr) {
    // The card IS in the mail and the reservation row already carries
    // the opt-out code and the recipient hash, so the safeguards hold;
    // the printer still answers for this piece by its reference.
    logger.error('blockFounders: invite confirm failed', { inviteId: reservationId, error: confirmErr.message });
  }
  logger.info('blockFounders: invite sent', { inviteId: reservationId, geohash6 });
  return { sent: true, invites_remaining: invitesRemaining };
}

/**
 * A signed delivery update for an invitation. It settles an unresolved reservation.
 * A card that came back or failed keeps its row, so the address stays suppressed for
 * its 90 days and the outcome is counted; the sender is told nothing.
 */
async function processWebhookEvent(vendorJobId, eventType, event) {
  const id = event?.body?.metadata?.pantopus_block_invite_id;
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)
    || event?.body?.id !== vendorJobId || event?.body?.object !== 'postcard') return { success: false };
  const { data: invite, error } = await supabaseAdmin
    .from('BlockInvite')
    .select('id, lob_id, mail_provider')
    .eq('id', id)
    .maybeSingle();
  if (error) return { success: false, retryable: true };
  if (!invite || (invite.lob_id && invite.lob_id !== vendorJobId)
    || (invite.mail_provider && invite.mail_provider !== (event.provider || 'lob'))) return { success: false };
  const outcome = outcomeFor(eventType);
  const { error: saveError } = await supabaseAdmin
    .from('BlockInvite')
    .update({
      lob_id: vendorJobId,
      dispatch_status: 'accepted',
      ...(outcome && { status: 'failed', mail_outcome: outcome, mail_outcome_at: new Date().toISOString() }),
    })
    .eq('id', id);
  return { success: !saveError, retryable: !!saveError };
}

/**
 * The printer confirmed it holds no such piece, so nothing is in the mail. Suppression
 * runs again first: the address may have opted out or joined since. A retry sends the
 * identical card under the same key. An invitation that can't go is let go, which
 * returns the sender's budget and lifts the 90 days from an address that got nothing.
 */
async function sendInviteAgainOrRelease(invite, now) {
  const release = async () => {
    await supabaseAdmin.from('BlockInvite').delete().eq('id', invite.id).is('lob_id', null);
    return 'released';
  };
  const address = invite.recipient_address;
  if (!invite.card_fields || now - Date.parse(invite.created_at) > AUTO_RESEND_WINDOW_MS) return release();
  const memberHash = memberHashFor(address);
  const [{ data: optedOut, error: optOutError }, { data: homes, error: memberError }] = await Promise.all([
    supabaseAdmin.from('BlockInviteOptOut').select('address_hash').in('address_hash', [invite.recipient_address_hash, memberHash]),
    supabaseAdmin.from('Home').select('id').eq('address_hash', memberHash).limit(1),
  ]);
  if (optOutError || memberError) return 'unanswered';
  if (optedOut?.length || homes?.length) return release();
  if (!mailVendorService.blockFoundersMailEnabled()) return 'paused';

  const provider = mailVendorService.getProvider('block_founders');
  const { data: claimed } = await supabaseAdmin.from('BlockInvite')
    .update({ mail_provider: provider.name, dispatch_status: 'dispatching' })
    .eq('id', invite.id).eq('dispatch_status', invite.dispatch_status).is('lob_id', null).select('id');
  if (!claimed?.length) return 'moved';
  try {
    const lob = await provider.sendCustomPostcard(address, inviteCard(invite.card_fields, invite.opt_out_code), { inviteId: invite.id });
    mailVendorService.noteSendResult(provider.name, true);
    await supabaseAdmin.from('BlockInvite').update({ lob_id: lob.vendorJobId, dispatch_status: 'accepted' }).eq('id', invite.id);
    return 'sent_again';
  } catch (err) {
    mailVendorService.noteSendResult(provider.name, err.definitelyRejected === true);
    if (err.definitelyRejected === true) return release();
    await supabaseAdmin.from('BlockInvite').update({ dispatch_status: 'delivery_unknown' }).eq('id', invite.id);
    return 'unanswered';
  }
}

/** Settle invitations whose send got no answer. See jobs/reconcileMailPieces.js. */
async function reconcileInvites(now = Date.now()) {
  const counts = { found: 0, sent_again: 0, released: 0, paused: 0, moved: 0, unanswered: 0 };
  const { data: invites, error } = await supabaseAdmin
    .from('BlockInvite')
    .select('id, recipient_address, recipient_address_hash, opt_out_code, card_fields, mail_provider, dispatch_status, created_at')
    .is('lob_id', null)
    .in('dispatch_status', ['dispatching', 'delivery_unknown'])
    .lt('created_at', new Date(now - RECONCILE_GRACE_MS).toISOString())
    .order('created_at', { ascending: true })
    .limit(RECONCILE_BATCH);
  if (error) throw new Error('Unresolved invitation queue is unavailable');
  for (const invite of invites || []) {
    let pieces;
    try {
      pieces = await mailVendorService.providerForPiece(invite.mail_provider).findPieces('pantopus_block_invite_id', invite.id);
    } catch (_) {
      counts.unanswered += 1;
      continue;
    }
    if (pieces.length) {
      await supabaseAdmin.from('BlockInvite').update({ lob_id: pieces[0].vendorJobId, dispatch_status: 'accepted' })
        .eq('id', invite.id).is('lob_id', null);
      counts.found += 1;
    } else {
      counts[await sendInviteAgainOrRelease(invite, now)] += 1;
    }
  }
  return counts;
}

/**
 * Redeem an opt-out code from a mailed card: permanently silences
 * invites to that recipient address from all senders. Idempotent;
 * unknown codes are a uniform { done: false } (no oracle).
 */
async function redeemOptOut(code) {
  const normalized = String(code || '').toUpperCase().replace(/[^A-Z2-9]/g, '');
  if (normalized.length !== 16) return { done: false };
  const formatted = normalized.match(/.{4}/g).join('-');

  // A failed read or save throws (the route answers 500, "try again"): an
  // answer of { done: false } would tell the recipient their valid code is
  // unknown while the opt-out was never recorded.
  const { data: invite, error: inviteError } = await supabaseAdmin
    .from('BlockInvite')
    .select('recipient_address_hash')
    .eq('opt_out_code', formatted)
    .maybeSingle();
  if (inviteError) {
    logger.error('blockFounders: opt-out code lookup failed', { error: inviteError.message });
    throw new Error('Opt-out code lookup failed');
  }
  if (!invite) return { done: false };

  const { error } = await supabaseAdmin
    .from('BlockInviteOptOut')
    .upsert({ address_hash: invite.recipient_address_hash, created_at: new Date().toISOString() });
  if (error) {
    logger.error('blockFounders: opt-out upsert failed', { error: error.message });
    throw new Error('Opt-out could not be saved');
  }
  return { done: true };
}

module.exports = {
  getBlockStatus,
  sendInvite,
  processWebhookEvent,
  reconcileInvites,
  redeemOptOut,
  BlockFoundersError,
  WEEKLY_INVITE_CAP,
  // Exported for testing.
  ensureFounderRank,
  cellForHome,
  streetOnly,
  sanitizeStreet,
  cleanAddressInput,
  suppressionHashFor,
  inviteBackHtml,
  escapeHtml,
  METERS,
};
