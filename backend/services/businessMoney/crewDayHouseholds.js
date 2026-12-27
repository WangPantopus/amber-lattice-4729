'use strict';

/**
 * A Crew Day arranged by hand: the households Pantopus brought to a crew, marked by an admin before the crew invoices
 * them (routes/admin.js; the page is /app/admin/crew-days).
 *
 * Such a day has no task or dispatch behind it, so nothing else says who brought its households, and the crew's invoices
 * would carry the rate for its own customers. A mark writes that down where the rate is already read: who brought the
 * person, on the crew's customer record ("BusinessCustomer".first_basis, shared.feeBasisFor). So the crew's send form
 * shows the rate for a customer Pantopus brought before the invoice goes out, on the web and in every installed app, and
 * the payment charges it. What the household pays is the same either way.
 *
 *  - It holds for their first purchase from the crew, as for anyone Pantopus brought. Someone who has already paid the
 *    crew is its own customer, and so is a household once it has paid.
 *  - A rate the crew was shown never goes up. An invoice sent before the mark keeps its own (invoicePayments.startPayment);
 *    a quote is priced only when it is accepted or billed, so nobody is marked while one stands at the crew's own rate.
 *  - A mark can be taken back until they pay.
 *  - A house without an account can't be marked or invoiced: it pays the street's payment link (crewDayLinks), at the same
 *    rate. The page shows and makes those too.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { findAccounts } = require('../creatorLinks');
const { recordBusinessContact, recountBusinessCustomer } = require('../businessCustomers');
const { audit } = require('../businessActing');
const crewDayLinks = require('./crewDayLinks');
const { senderQuote } = require('./senderQuote');
const shared = require('./shared');

const WAY_IN = 'crew_day';
const MAX_PEOPLE = 50; // typed in one go
const MAX_LISTED = 500;
const EXAMPLE_CENTS = 16000;

const fail = (status, code, error) => Object.assign(new Error(error), { statusCode: status, code });

async function read(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

async function accountType(userId) {
  const user = await read(supabaseAdmin.from('User').select('account_type').eq('id', userId).maybeSingle(), 'Account read failed');
  return user?.account_type || null;
}

/** The crew's business account by its exact username. Throws a 404 the page shows as it is. */
async function readCrew(username) {
  for (const account of await findAccounts(username)) {
    if (await accountType(account.id) === 'business') return { id: account.id, name: account.name, username: account.username };
  }
  throw fail(404, 'CREW_NOT_FOUND', 'No business has that username.');
}

const RESULTS = {
  marked: 'Marked.',
  already: 'Already counts as brought by Pantopus.',
  no_account: 'No Pantopus account has that email address or username.',
  several: 'More than one account matches. Use the email address.',
  not_a_person: "That isn't a person's account. A crew invoices a person.",
  team: "On this crew's own team, so they can't pay it.",
  hidden: "They hid themselves from this crew, so it can't invoice them.",
  blocked: "One of them has blocked the other, so the crew can't invoice them.",
  paid_before: 'They have already paid this crew, so they stay its own customer.',
  quoted: 'This crew has a quote with them at its own-customer rate. Once it is withdrawn, mark them and the crew can send it again.',
};

/** Whether the crew has a quote with them, sent or accepted and not yet charged, that its form showed at its own rate. */
async function quotedAtOwnRate(crewId, userId) {
  const [quote] = await read(supabaseAdmin.from('BusinessQuote').select('created_at').eq('business_user_id', crewId).eq('customer_user_id', userId)
    .in('status', ['sent', 'accepted']).is('fee_basis', null).or(`status.eq.accepted,expires_at.gt.${new Date().toISOString()}`)
    .order('created_at').limit(1), 'Quotes read failed') || [];
  if (!quote) return false;
  return await require('../quotes/quotes').quoteFeeBasis({ businessUserId: crewId, customerUserId: userId, at: quote.created_at }) === 'own';
}

const recordOf = (query, crewId, userId) => query.eq('business_user_id', crewId).eq('user_id', userId);

/** Marks one person; answers the RESULTS key that says what came of it. */
async function markPerson(crewId, userId, adminId) {
  if (await accountType(userId) !== 'individual') return 'not_a_person';
  if (await shared.isBusinessInsider(crewId, userId)) return 'team';
  if (await require('../blockService').isBlocked(userId, crewId)) return 'blocked';
  const known = await read(recordOf(supabaseAdmin.from('BusinessCustomer').select('first_basis, paid_count, hidden_at'), crewId, userId).maybeSingle(),
    'Customer record read failed');
  if (known?.hidden_at) return 'hidden';
  if (known) {
    // They met before. What they have paid is counted again first: a task they paid for may not be on the record yet.
    const record = await recountBusinessCustomer(crewId, userId) || known;
    if (Number(record.paid_count) > 0) return 'paid_before';
    if (record.first_basis === 'pantopus') return 'already';
  }
  if (await quotedAtOwnRate(crewId, userId)) return 'quoted';
  if (known) {
    // Nothing has been paid (a free booking, say): who brought them, and how, is put right.
    const changed = await read(recordOf(supabaseAdmin.from('BusinessCustomer')
      .update({ first_basis: 'pantopus', first_way_in: WAY_IN, updated_at: new Date().toISOString() }), crewId, userId)
      .eq('paid_count', 0).select('user_id'), 'Mark not saved');
    if (!changed?.length) return 'paid_before';
  } else {
    // As the Crew Day in the app records its homes (dispatch/writeBack): a job Pantopus brought.
    const made = await recordBusinessContact({ businessUserId: crewId, userId, feature: 'task', wayIn: WAY_IN, basis: 'pantopus', orThrow: true });
    if (!made) return 'blocked';
    if (Number(made.paid_count) > 0) {
      // It counted a payment from before there was a record: not marked, and nothing of the mark is left.
      await read(recordOf(supabaseAdmin.from('BusinessCustomer').delete(), crewId, userId).eq('first_way_in', WAY_IN), 'Mark not removed');
      return 'paid_before';
    }
  }
  void audit({ businessUserId: crewId, actorUserId: adminId, action: 'customers.brought_by_pantopus', targetType: 'User', targetId: userId });
  return 'marked';
}

/** Marks everyone typed (exact email addresses or usernames). Answers what came of each, in the order typed. */
async function markHouseholds(username, typed, adminId) {
  const crew = await readCrew(username);
  const people = [...new Set((Array.isArray(typed) ? typed : []).map((line) => String(line ?? '').trim()).filter(Boolean))];
  if (people.length === 0) throw fail(422, 'VALIDATION', 'Type at least one email address or username.');
  if (people.length > MAX_PEOPLE) throw fail(422, 'VALIDATION', `Up to ${MAX_PEOPLE} people at a time.`);
  const results = [];
  for (const line of people) {
    const accounts = await findAccounts(line);
    const outcome = accounts.length === 1 ? await markPerson(crew.id, accounts[0].id, adminId) : accounts.length ? 'several' : 'no_account';
    results.push({ typed: line, outcome, text: RESULTS[outcome], name: accounts.length === 1 ? accounts[0].name : null });
  }
  return { results, ...(await crewDay(crew)) };
}

/**
 * Takes a mark back while nothing is paid. A record only the mark made goes with it, so the crew no longer lists someone
 * it never dealt with; anyone else is the crew's own customer again. Someone Pantopus brought another way is no mark.
 */
async function unmarkHousehold(username, userId, adminId) {
  const crew = await readCrew(username);
  const marked = (query) => recordOf(query, crew.id, userId).eq('first_way_in', WAY_IN).eq('first_basis', 'pantopus').eq('paid_count', 0);
  let gone = await read(marked(supabaseAdmin.from('BusinessCustomer').delete())
    .eq('first_feature', 'task').eq('last_feature', 'task').is('hidden_at', null).select('user_id'), 'Mark not removed');
  if (!gone?.length) {
    gone = await read(marked(supabaseAdmin.from('BusinessCustomer').update({ first_basis: 'own', first_way_in: null, updated_at: new Date().toISOString() }))
      .select('user_id'), 'Mark not removed');
  }
  if (!gone?.length) throw fail(409, 'NOT_MARKED', 'They have paid this crew, or were not marked here, so there is nothing to take back.');
  void audit({ businessUserId: crew.id, actorUserId: adminId, action: 'customers.not_brought_by_pantopus', targetType: 'User', targetId: userId });
  return crewDay(crew);
}

/**
 * Where a household stands with the crew: its open invoice, or what it paid, what came back, and what Pantopus kept of it
 * (from the payments, which a refund re-prices). `invoices` are the crew's to them, newest first.
 */
function standingText(invoices, paid) {
  const open = invoices.find((i) => ['sent', 'viewed', 'overdue'].includes(i.status));
  if (open && !paid) {
    return open.fee_basis === 'own'
      ? `Sent ${shared.money(open.total_cents)} before the mark, so it keeps the crew's own-customer rate. The crew can cancel it and send it again.`
      : `Sent ${shared.money(open.total_cents)}. Pantopus keeps ${shared.money(open.fee_cents)} once it's paid.`;
  }
  const settled = invoices.filter((i) => i.paid_at && i.payment);
  if (!settled.length) return paid ? 'Paid this crew.' : 'No invoice yet.';
  // One sale may be two invoices (a quote's deposit and its bill). Without one at the marked rate, the first they paid.
  const brought = settled.filter((i) => i.fee_basis === 'pantopus');
  const payments = (brought.length ? brought : settled.slice(-1)).map((i) => i.payment);
  const sum = (of) => shared.money(payments.reduce((total, p) => total + (of(p) || 0), 0));
  const back = payments.some((p) => p.refunded_amount > 0) ? `, ${sum((p) => p.refunded_amount)} refunded` : '';
  return `Paid ${sum((p) => p.amount_total)}${brought.length ? '' : " at the crew's own-customer rate"}${back}. `
    + `Pantopus kept ${sum((p) => (p.payment_status === 'refunded_full' ? 0 : p.amount_platform_fee))}.`;
}

/** The crew, what a marked household's invoice costs it, its payment links, and everyone Pantopus brought it, newest first. */
async function crewDay(crew) {
  const [quote, street, records] = await Promise.all([
    senderQuote({ payeeUserId: crew.id, amountCents: EXAMPLE_CENTS, basis: 'pantopus' }),
    crewDayLinks.linksOf(crew.id),
    read(supabaseAdmin.from('BusinessCustomer').select('user_id, paid_count, first_way_in, person:user_id(name, first_name, username)')
      .eq('business_user_id', crew.id).eq('first_basis', 'pantopus').order('first_met_at', { ascending: false }).order('user_id').limit(MAX_LISTED),
    'Customer records read failed'),
  ]);
  const invoices = await shared.readByIds((records || []).map((r) => r.user_id), (ids) => supabaseAdmin.from('BusinessInvoice')
    .select('recipient_user_id, status, total_cents, fee_cents, fee_basis, paid_at, payment:payment_id(amount_total, refunded_amount, amount_platform_fee, payment_status)')
    .eq('business_user_id', crew.id).in('recipient_user_id', ids).is('plan_post_id', null)
    // Its invoices, and what they paid on a Crew Day's link.
    .or('way_in.is.null,way_in.eq.invoice,and(crew_day_link_id.not.is.null,paid_at.not.is.null)')
    // One refunded in full is void with when it was paid kept; one called off before it was paid is left out.
    .or('status.neq.void,paid_at.not.is.null').order('created_at', { ascending: false }));
  return {
    crew,
    rate: {
      fee_pct: quote.fee_pct,
      text: `Pantopus keeps ${quote.fee_pct}% of a marked household's first invoice, card processing included. `
        + `${quote.customer_pays_text} pays the crew ${quote.you_get_text}.`,
    },
    // What the crew still needs before a payment link works; null when it can be paid.
    links_missing: street.missing,
    links: street.links.map((link) => ({ ...link, paid: link.paid.map((row) => ({ id: row.id, who: row.who, on: row.on, text: standingText([row], true) })) })),
    households: (records || []).map((r) => {
      const paid = Number(r.paid_count) > 0;
      return {
        user_id: r.user_id,
        name: r.person?.name || r.person?.first_name || null,
        username: r.person?.username || null,
        can_take_back: !paid && r.first_way_in === WAY_IN,
        text: standingText(invoices.filter((i) => i.recipient_user_id === r.user_id), paid),
      };
    }),
  };
}

const readCrewDay = async (username) => crewDay(await readCrew(username));

async function makeLink(username, body, adminId) {
  const crew = await readCrew(username);
  await crewDayLinks.makeLink(crew, body, adminId);
  return crewDay(crew);
}

async function stopLink(username, linkId, adminId) {
  const crew = await readCrew(username);
  await crewDayLinks.stopLink(crew, linkId, adminId);
  return crewDay(crew);
}

module.exports = { readCrewDay, markHouseholds, unmarkHousehold, makeLink, stopLink };
