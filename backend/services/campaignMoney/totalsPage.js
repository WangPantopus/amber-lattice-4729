'use strict';

/**
 * A business's mail added up, in words, for every app to draw (docs/product/insights-2026-12-25, part 2): the card on top
 * of Mail & Offers, each campaign's line there, and the page of 90-day and all-time totals. As with one campaign's page
 * (resultsPage.js) an app works nothing out, and what is withheld is decided here, once.
 *
 * The bill, coupons used and sales are the business's own and exact. A group of its customers (new, already customers,
 * came back, came back without a discount) shows only when it and the rest of those people are each nobody or ten and more.
 *
 * Nothing here reads the database: totals.js hands it the campaigns and the people, already counted.
 */

const { words, safe, apart, read, PRIVATE, statusOf } = require('./resultsPage');

const { num, cash, short, plural } = words;
const KEPT = '“Kept private” means this number, or one you could work out from it, covers fewer than 10 homes.';

const sum = (list, of) => list.reduce((total, x) => total + of(x), 0);
/** A group shows with the rest of it, or not at all: { part, whole } or null. */
const group = (part, whole) => (safe(part) && safe(whole - part) && safe(whole) && whole > 0 ? { part, whole } : null);

/** Every campaign as the results page reads it, the ones that have arrived, by what they are. */
function added(campaigns, now) {
  const all = campaigns.map(({ campaign, budget }) => read(campaign, budget, now)).filter((c) => c.arrived);
  const coupons = all.filter((c) => c.coupon && !c.note);
  const postcards = all.filter((c) => !c.coupon && !c.note);
  return { all, coupons, postcards, notes: all.filter((c) => c.note), paid: [...coupons, ...postcards] };
}

const usesOf = (list) => sum(list, (c) => c.uses);
const spentOn = (list) => sum(list, (c) => c.spent);

/** "61 coupons used and at least $1,842 in sales, for $59.60 spent." */
function couponsSentence(coupons) {
  const uses = usesOf(coupons);
  const spent = spentOn(coupons);
  const net = sum(coupons, (c) => c.sales.net);
  const least = coupons.some((c) => c.sales.least);
  const cost = spent > 0 ? `, for ${short(spent)} spent` : '';
  if (!uses) return `No coupons used yet${cost}.`;
  if (!net) return `${plural(uses, 'coupon')} used${cost}.`;
  return `${plural(uses, 'coupon')} used and ${least ? 'at least ' : ''}${short(net)} in sales${cost}.`;
}

function postcardsSentence(postcards, first) {
  if (!postcards.length) return null;
  const reads = sum(postcards, (c) => c.reads);
  return `${first ? '' : 'And '}${plural(postcards.length, 'postcard')}: ${reads ? `${plural(reads, 'home')} read ${postcards.length === 1 ? 'it' : 'them'}` : 'no home has read it yet'}${
    spentOn(postcards) ? `, for ${short(spentOn(postcards))}` : ''}.`;
}

/** The card on top of Mail & Offers; null when nothing has arrived in the last 90 days. */
function cardFor(campaigns, people, now = new Date()) {
  const { coupons, postcards, paid } = added(campaigns, now);
  if (!paid.length) return null;
  const uses = usesOf(coupons);
  const back = group(people.d30_back, people.d30_people);
  const tiles = coupons.length ? [
    { label: 'Coupons sent', value: num(coupons.length), tone: 'neutral', private: false },
    ...(uses && spentOn(coupons) ? [{ label: 'Cost per use', value: cash(Math.round(spentOn(coupons) / uses)), tone: 'neutral', private: false }] : []),
    ...(back ? [{ label: 'Came back', value: `${num(back.part)} of ${num(back.whole)}`, tone: 'success', private: false }] : []),
  ] : [];
  return {
    label: 'Last 90 days',
    text: coupons.length ? couponsSentence(coupons) : postcardsSentence(postcards, true),
    tiles,
    note: coupons.length ? postcardsSentence(postcards, false) : null,
    button: 'See 90-day totals',
  };
}

/** What a campaign's row in the list adds: { money, result }; null for one that says nothing yet. */
function lineFor(campaign, budget, now = new Date()) {
  if (['draft', 'funding_pending'].includes(campaign.status) || (!budget && campaign.audience_mode !== 'own_customers')) return null;
  const c = read(campaign, budget, now);
  const money = budget && c.arrived ? `${cash(budget.spent_cents)} of ${cash(budget.funded_cents)}` : null;
  if (!c.arrived) return { status: statusOf(c).text, money, result: null };
  const { shown, uses, reads } = c;
  let parts;
  if (c.note) {
    parts = [shown.opened ? `${num(shown.opened)} opened` : null, c.counted && shown.website ? `${num(shown.website)} tapped` : null];
  } else if (c.coupon) {
    const opened = shown.opened && shown.delivered ? `${Math.round((shown.opened / shown.delivered) * 100)}% opened` : null;
    parts = uses || opened || reads ? [opened || (reads ? `${num(reads)} read it` : null), `${num(uses)} used`] : ['Not read yet'];
  } else {
    parts = [reads ? `${num(reads)} read it` : 'Not read yet', shown.either ? `${num(shown.either)} tapped` : null];
  }
  return { status: statusOf(c).text, money, result: parts.filter(Boolean).join(' · ') || null };
}

// ─── The page ──────────────────────────────────────────────────

const row = (label, value, extra = {}) => ({ kind: 'line', label, value, sub: null, private: value === PRIVATE, strong: false, ...extra });
const card = (key, title, rest) => ({ key, title, text: null, fraction: null, tiles: [], lines: [], rows: [], note: null, action: null, ...rest });

function newAndReturning(people, paid) {
  const known = people.new_uses + people.known_uses;
  if (!known && !people.in_store) return null;
  const split = group(people.new_uses, known);
  const spent = spentOn(paid);
  const each = split && split.part && spent ? Math.round(spent / split.part) : null;
  const store = people.in_store
    ? `${known ? `The other ${num(people.in_store)} ${people.in_store === 1 ? 'was' : 'were'}` : `All ${num(people.in_store)} ${people.in_store === 1 ? 'use was' : 'uses were'}`} scanned in store, and we can’t match them to a later visit.` : '';
  return card('people', 'New and returning', {
    tiles: known ? [
      { label: 'New customers', value: split ? num(split.part) : PRIVATE, sub: each ? `${cash(each)} of ads each` : null, tone: split ? 'success' : 'neutral', private: !split },
      { label: 'Already customers', value: split ? num(split.whole - split.part) : PRIVATE, sub: null, tone: 'neutral', private: !split },
    ] : [],
    lines: [
      each ? `${cash(each)} is ${paid.length === 1 ? 'your paid mailing' : `all ${num(paid.length)} paid mailings`}, ${cash(spent)}, shared by ${plural(split.part, 'new customer')}.` : null,
      [known ? `From ${plural(known, 'use')} by accounts that have paid on Pantopus.` : null, store || null].filter(Boolean).join(' ') || null,
    ].filter(Boolean),
  });
}

function whoCameBack(people) {
  if (!people.online) return null;
  const in30 = group(people.d30_back, people.d30_people);
  const within = (back, of, days) => {
    const g = group(back, of);
    return g ? row(`Within ${days} days`, `${num(g.part)} of ${num(g.whole)}`)
      : row(`Within ${days} days`, PRIVATE, { sub: of < 10 ? `Too few people have had ${days} days yet` : null });
  };
  const note = { icon: 'info', text: 'Only people whose days have passed. A payment, order, booking or punch-card stamp counts. Cash visits aren’t in it.' };
  if (!in30) {
    return card('returned', 'Who came back', {
      text: people.d30_people < 10 ? 'Too few people have had 30 days yet to say.' : 'This stays private until more people have come back.', note,
    });
  }
  const plain = in30.part ? group(people.d30_plain, people.d30_back) : null;
  return card('returned', 'Who came back', {
    text: in30.part ? `${num(in30.part)} of ${num(in30.whole)} bought again within 30 days.` : `None of ${num(in30.whole)} have bought again within 30 days.`,
    fraction: in30.part / in30.whole,
    rows: [
      ...(in30.part ? [
        row('Without another discount', plain ? num(plain.part) : PRIVATE, { sub: plain && plain.part ? 'They came back for you, not the deal' : null }),
        row('What they spent coming back', cash(people.d30_spent_cents)),
      ] : []),
      within(people.d60_back, people.d60_people, 60), within(people.d90_back, people.d90_people, 90),
    ],
    note,
  });
}

const KINDS = { percentage: 'percent-off', fixed: 'money-off', free_item: 'free-item', bogo: 'two-for-one' };
const kindOf = (c) => c.campaign.creative_payload?.offer?.discount_type || null;
const placeOf = ({ campaign }) => JSON.stringify([campaign.audience_mode, campaign.business_location_id || null, campaign.creative_payload?.radius_miles ?? null, campaign.target_zipcodes || []]);

/** One pattern, once three coupons have been read: a kind of offer that costs less per use than the rest, beyond chance. */
function pattern(coupons) {
  const used = coupons.filter((c) => c.spent > 0 && c.reads >= 10 && KINDS[kindOf(c)] && !c.early);
  const kinds = [...new Set(used.map(kindOf))];
  if (used.length < 3 || kinds.length < 2 || !usesOf(used)) return null;
  const cost = (list) => spentOn(list) / usesOf(list);
  const reads = (list) => sum(list, (c) => c.reads);
  const best = kinds.map((kind) => ({ kind, its: used.filter((c) => kindOf(c) === kind), rest: used.filter((c) => kindOf(c) !== kind) }))
    .filter((x) => usesOf(x.its) && usesOf(x.rest) && cost(x.its) < cost(x.rest) && apart(usesOf(x.its), reads(x.its), usesOf(x.rest), reads(x.rest)))
    .sort((a, b) => cost(a.its) - cost(b.its))[0];
  const from = `From ${plural(used.length, 'coupon')}${new Set(used.map(placeOf)).size === 1 ? ' to about the same homes' : ''}.`;
  if (!best) return card('pattern', 'Pattern', { text: 'No kind of offer stands out yet. The differences so far could be chance.', lines: [from] });
  const ratio = cost(best.its) / cost(best.rest);
  const less = ratio >= 0.4 && ratio <= 0.6 ? 'about half as much per use as' : 'less per use than';
  const name = KINDS[best.kind];
  return card('pattern', 'Pattern', {
    text: `Your ${name} coupons cost ${less} the others: ${cash(Math.round(cost(best.its)))} against ${cash(Math.round(cost(best.rest)))}.`,
    lines: [from],
    action: { kind: 'new_draft', label: `Start a ${name} draft`, change: best.kind },
  });
}

function whenOpened(all) {
  const counted = all.filter((c) => c.shown.days);
  const days = [0, 1, 2].map((i) => sum(counted, (c) => c.shown.days[i]));
  const total = days[0] + days[1] + days[2];
  if (total < 10 || !safe(days[0]) || !safe(total - days[0])) return null;
  const first = Math.round((days[0] / total) * 100);
  return card('when', 'When people open', { rows: [row('First day', `${first}%`), row('Later', `${100 - first}%`)] });
}

/** GET …/mail-campaigns/totals. `period`: '90' or 'all'. `people`: business_mail_people's counts for the same days. */
function pageFor(campaigns, people, period, now = new Date()) {
  const { all, coupons, postcards, paid } = added(campaigns, now);
  const cards = [newAndReturning(people, paid), whoCameBack(people), pattern(coupons), whenOpened(all)].filter(Boolean);
  const nothing = period === 'all' ? 'Nothing has arrived yet.' : 'Nothing has arrived in the last 90 days.';
  return {
    version: 1,
    title: period === 'all' ? 'All-time totals' : '90-day totals',
    periods: [{ key: '90', label: '90 days', chosen: period !== 'all' }, { key: 'all', label: 'All time', chosen: period === 'all' }],
    happened: {
      text: coupons.length ? couponsSentence(coupons) : postcardsSentence(postcards, true) || nothing,
      note: coupons.length ? postcardsSentence(postcards, false) : null,
      tiles: [],
    },
    cards,
    footer: paid.length ? { icon: 'lock', text: KEPT } : null,
  };
}

module.exports = { cardFor, lineFor, pageFor };
