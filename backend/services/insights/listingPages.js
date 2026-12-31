'use strict';

/**
 * One listing of yours, and everything you sell (docs/product/insights-2026-12-25, part 3): two pages, for the seller
 * alone, where the marketplace is open. "Looked" and "saved" are people, each once, on the day they first did.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { budgetOf, wantedText } = require('../../utils/wantedBudget');
const { readAllRows, readByIds } = require('../businessMoney/shared');
const P = require('./page');
const periods = require('./period');

const HEAD = { count: 'exact', head: true };
const DAY_MS = 24 * 60 * 60 * 1000;
const LISTED = 30;
const COLUMNS = 'id, user_id, title, price, is_free, is_wanted, budget_max, status, created_at, sold_at, media_urls, open_to_trades';
const open = () => { if (!isLaunchFeatureEnabled('marketplace')) throw P.notFound(); };
const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);

const priced = (l) => !l.is_free && cents(l.price) > 0;
const priceText = (l) => (l.is_wanted ? (budgetOf(l) ? wantedText(l) : null) : l.is_free ? 'Free' : priced(l) ? P.short(cents(l.price)) : l.open_to_trades ? 'For trade' : 'No price');
const daysText = (n) => (n === 0 ? 'Today' : P.plural(n, 'day'));
const inDays = (n) => (n === 0 ? 'the same day' : `in ${P.plural(n, 'day')}`);

/** People who wrote to the seller about these listings: Map listing id → how many. A message, or a chat opened from the listing. */
async function wroteAbout(listingIds, sellerId) {
  const [messages, topics] = await Promise.all([
    readByIds(listingIds, (some) => supabaseAdmin.from('ListingMessage').select('listing_id, buyer_id').in('listing_id', some).neq('buyer_id', sellerId)),
    readByIds(listingIds, (some) => supabaseAdmin.from('ConversationTopic').select('topic_ref_id, conversation_user_id_1, conversation_user_id_2, created_by')
      .eq('topic_type', 'listing').in('topic_ref_id', some)),
  ]);
  const by = new Map(listingIds.map((id) => [id, new Set()]));
  for (const m of messages) by.get(m.listing_id)?.add(m.buyer_id);
  for (const t of topics) if (t.created_by !== sellerId) by.get(t.topic_ref_id)?.add(t.conversation_user_id_1 === sellerId ? t.conversation_user_id_2 : t.conversation_user_id_1);
  return new Map([...by].map(([id, people]) => [id, people.size]));
}

/**
 * How each listing that is gone went, and for how much: Map id → { how, cents }. `sold` at the amount agreed here, `asking`
 * when it was marked sold with no offer (only the asking price is known), `given`, `traded` (a trade stores its listings as
 * sold), `found` for a "looking for" listing, whose owner paid, and `gone` when no price was ever named.
 */
async function outcomesOf(listings, userId) {
  const ids = listings.map((l) => l.id);
  const [deals, trades] = await Promise.all([
    readByIds(ids, (some) => supabaseAdmin.from('ListingOffer').select('listing_id, amount').in('listing_id', some).eq('status', 'completed')),
    ids.length ? readAllRows((a, b) => supabaseAdmin.from('ListingTrade').select('id, target_listing_id, offered_listing_ids, completed_at', { count: 'exact' }).eq('status', 'completed')
      .or(`target_user_id.eq.${userId},proposer_id.eq.${userId}`).order('id').range(a, b)) : [],
  ]);
  const agreed = new Map(deals.map((d) => [d.listing_id, cents(d.amount)]));
  // One that was put back on sale after its trade, and sold since, went in that later sale.
  const traded = (l) => trades.some((t) => [t.target_listing_id, ...(t.offered_listing_ids || [])].includes(l.id) && !(Date.parse(l.sold_at) - Date.parse(t.completed_at) > 30000));
  return new Map(listings.map((l) => {
    if (l.is_wanted) return [l.id, { how: 'found', cents: agreed.get(l.id) || 0 }];
    if (l.status === 'traded' || traded(l)) return [l.id, { how: 'traded', cents: 0 }];
    if (l.is_free) return [l.id, { how: 'given', cents: 0 }];
    if (agreed.get(l.id) > 0) return [l.id, { how: 'sold', cents: agreed.get(l.id) }];
    return [l.id, priced(l) ? { how: 'asking', cents: cents(l.price) } : { how: 'gone', cents: 0 }];
  }));
}
const isSale = (o) => o.how === 'sold' || o.how === 'asking';
const HOW = { sold: 'Sold', asking: 'Sold', gone: 'Sold', given: 'Given away', traded: 'Traded', found: 'Found' };

/** GET /api/insights/listing/:id */
async function listingPage(userId, listingId, { now = new Date() } = {}) {
  open();
  const listing = P.must(await supabaseAdmin.from('Listing').select(COLUMNS).eq('id', listingId).maybeSingle(), 'listing');
  if (!listing || listing.user_id !== userId) throw P.notFound();
  const zone = await periods.zoneOf(userId);
  const [views, week, saves, offerRead, wrote] = await Promise.all([
    supabaseAdmin.from('ListingView').select('id', HEAD).eq('listing_id', listingId).neq('user_id', userId),
    supabaseAdmin.from('ListingView').select('id', HEAD).eq('listing_id', listingId).neq('user_id', userId).gte('created_at', new Date(now - 7 * DAY_MS).toISOString()),
    supabaseAdmin.from('ListingSave').select('id', HEAD).eq('listing_id', listingId).neq('user_id', userId),
    supabaseAdmin.from('ListingOffer').select('id, buyer_id, status, amount').eq('listing_id', listingId).limit(1000),
    wroteAbout([listingId], userId),
  ]);
  const [looked, saved, offers] = [P.counted(views, 'looks'), P.counted(saves, 'saves'), P.must(offerRead, 'offers') || []];
  const people = wrote.get(listingId) || 0;
  const waiting = offers.filter((o) => o.status === 'pending').length;
  const bidders = new Set(offers.map((o) => o.buyer_id)).size;
  const sold = ['sold', 'traded'].includes(listing.status);
  const live = listing.status === 'active';
  const age = periods.daysBetween(listing.created_at, sold && listing.sold_at ? listing.sold_at : now, zone);
  const went = sold ? (await outcomesOf([listing], userId)).get(listingId) : null;
  const kind = listing.is_wanted ? 'wanted' : listing.is_free ? 'free' : priced(listing) ? 'priced' : 'unpriced';
  const status = went ? HOW[went.how] : { active: { wanted: 'Looking for', free: 'Giving away', priced: 'For sale', unpriced: listing.open_to_trades ? 'For trade' : 'For sale' }[kind],
    pending_pickup: 'Pickup agreed', reserved: 'Reserved', draft: 'Draft', archived: 'Taken down' }[listing.status] || 'Your listing';
  const price = went ? (went.cents > 0 ? `${P.short(went.cents)}${went.how === 'asking' ? ' asking price' : ''}` : null) : kind === 'free' || status === 'For trade' ? null : priceText(listing);
  // Someone can save it from the list without opening it: never "0 people looked, 3 saved it".
  const facts = [looked >= Math.max(saved, 1) && [looked, 'looked'], saved > 0 && [saved, 'saved it'], people > 0 && [people, 'wrote to you'], bidders > 0 && [bidders, 'made an offer']].filter(Boolean);
  const said = facts.map(([n, did], i) => `${i === 0 ? P.people(n) : P.num(n)} ${did}`);
  const title = !said.length ? (live ? 'Nobody has looked yet.' : 'Nobody looked at it.')
    : live && people + bidders === 0 ? `${said.join(', ')}, and nobody has written.` : `${P.listed(said)}.`;
  let next = null;
  const edit = { kind: 'edit_listing', label: 'Edit listing', id: listingId };
  const onePhoto = (listing.media_urls || []).length < 2;
  if (live && waiting > 0) next = P.next(`${P.plural(waiting, 'offer')} ${waiting === 1 ? 'is' : 'are'} waiting.`, 'An offer can be taken back or run out, so it helps to answer soon.', { kind: 'see_offers', label: waiting === 1 ? 'See the offer' : 'See the offers', id: listingId, about: 'listing' });
  else if (live && saved > 0 && people + offers.length === 0) {
    next = P.next(saved === 1 ? 'Someone saved it but hasn’t asked.' : 'People saved it but haven’t asked.',
      onePhoto ? 'Adding pickup times or another photo may help.' : kind === 'priced' ? 'Adding pickup times, or asking a little less, may help.' : 'Adding pickup times may help.', edit);
  } else if (live && age >= 7 && looked < 10) next = P.next('Few people have seen it yet.', kind === 'wanted' ? 'A plainer title, saying just what you’re after, may help.' : 'A plainer title and a bright first photo may help.', edit);
  else if (live && age >= 14 && saved === 0 && people + offers.length === 0) next = P.next('People looked and moved on.', kind === 'priced' ? 'More detail, another photo or a lower price may help.' : 'More detail or another photo may help.', edit);
  return P.page({ cards: [
    P.head([status, price, sold ? inDays(age) : daysText(age)].filter(Boolean).join(' · '), listing.title),
    P.card('happened', { kicker: 'What happened', title, size: 'large', rows: [
      P.line('Offers', P.num(offers.length)),
      !sold && P.line('Looked this week', P.num(P.counted(week, 'this week'))),
    ] }),
    next,
  ] });
}

/** GET /api/insights/listings?period=30|all */
async function sellerPage(userId, key = '30', { now = new Date() } = {}) {
  open();
  if (!['30', 'all'].includes(key)) throw P.fail(400, 'INVALID_PERIOD', 'Choose a period from the list.');
  const zone = await periods.zoneOf(userId);
  const mine = await readAllRows((a, b) => supabaseAdmin.from('Listing').select(COLUMNS, { count: 'exact' }).eq('user_id', userId).neq('status', 'draft')
    // What they are looking for isn't something they sell: it has its own page, and no part in these totals.
    .not('is_wanted', 'is', true).order('created_at', { ascending: false }).order('id').range(a, b));
  const ids = mine.map((l) => l.id);
  const since = key === '30' ? new Date(now - 30 * DAY_MS).toISOString() : null;
  const inPeriod = (at) => !since || (at && at >= since);
  // Every look and save on their listings, once: the period's totals and each listing's own number come from the same rows.
  const rowsOn = async (table) => {
    const parts = [];
    for (let i = 0; i < ids.length; i += 100) {
      const some = ids.slice(i, i + 100);
      parts.push(readAllRows((a, b) => supabaseAdmin.from(table).select('id, listing_id, created_at', { count: 'exact' }).in('listing_id', some).neq('user_id', userId).order('id').range(a, b)));
    }
    return (await Promise.all(parts)).flat();
  };
  const [looks, saves, offers] = await Promise.all([rowsOn('ListingView'), rowsOn('ListingSave'),
    readAllRows((a, b) => supabaseAdmin.from('ListingOffer').select('id, created_at', { count: 'exact' }).eq('seller_id', userId).order('id').range(a, b))]);
  const lookedOn = new Map();
  for (const l of looks) lookedOn.set(l.listing_id, (lookedOn.get(l.listing_id) || 0) + 1);

  const at = (value) => (value ? new Date(value).toISOString() : null);
  const goneAll = mine.filter((l) => ['sold', 'traded'].includes(l.status) && l.sold_at).sort((a, b) => at(b.sold_at).localeCompare(at(a.sold_at)));
  const outcomes = await outcomesOf(goneAll, userId);
  const how = (l) => outcomes.get(l.id);
  const gone = goneAll.filter((l) => inPeriod(at(l.sold_at)));
  const forSale = mine.filter((l) => ['active', 'pending_pickup', 'reserved'].includes(l.status));
  const sales = gone.filter((l) => isSale(how(l)));
  const total = sales.reduce((sum, l) => sum + how(l).cents, 0);
  const asking = sales.filter((l) => how(l).how === 'asking').length;
  const [given, traded, unpriced] = ['given', 'traded', 'gone'].map((name) => gone.filter((l) => how(l).how === name).length);
  const last = goneAll.filter((l) => isSale(how(l))).slice(0, 5).map((l) => periods.daysBetween(l.created_at, l.sold_at, zone)).sort((a, b) => a - b);
  // The middle of the last few sales, from three up: with one or two there is no "usually".
  const usual = last.length >= 3 ? last[Math.floor(last.length / 2)] : null;
  const rest = [given > 0 && `gave away ${P.plural(given, 'thing')}`, traded > 0 && `traded ${P.plural(traded, 'thing')}`, unpriced > 0 && `marked ${P.plural(unpriced, 'thing')} sold without a price`].filter(Boolean);
  const title = sales.length > 0 ? `You sold ${P.plural(sales.length, 'thing')} for ${P.short(total)}.` : rest.length > 0 ? `You ${P.listed(rest)}.`
    : mine.length === 0 ? 'Nothing listed yet.' : key === '30' ? 'Nothing sold in the last 30 days.' : 'Nothing sold yet.';
  const kinds = P.sentence(P.listed([...new Set(gone.map((l) => HOW[how(l).how].toLowerCase()))]));
  const goneText = (l) => (how(l).cents > 0 ? `${P.short(how(l).cents)}${how(l).how === 'asking' ? ' asked' : ''}` : how(l).how === 'gone' ? 'No price' : HOW[how(l).how]);
  const row = (l, sub) => P.item(l.title, `${P.num(lookedOn.get(l.id) || 0)} looked`, sub, { kind: 'insights', label: l.title, path: `listing/${l.id}` });
  const count = (rows) => P.num(rows.filter((r) => inPeriod(at(r.created_at))).length);
  return P.page({
    title: 'My listings',
    tabs: [{ key: '30', label: '30 days', selected: key === '30', path: 'listings?period=30' }, { key: 'all', label: 'All time', selected: key === 'all', path: 'listings?period=all' }],
    cards: [
      P.card('happened', { kicker: key === '30' ? 'Last 30 days' : 'All time', title, size: 'large',
        body: sales.length > 0 && rest.length > 0 ? `You also ${P.listed(rest)}.` : null,
        tiles: mine.length ? [{ label: 'Looked', value: count(looks) }, { label: 'Saved', value: count(saves) }, { label: 'Offers', value: count(offers) }] : [],
        rows: [usual !== null && P.line('Usually sells in', usual === 0 ? 'A day' : P.plural(usual, 'day'), `From your last ${P.num(last.length)} sales`)],
        note: sales.length > 0 ? `Before any fees or refunds.${asking > 0 ? ` ${asking === sales.length ? (asking === 1 ? 'It counts' : 'They count') : `${P.num(asking)} ${asking === 1 ? 'counts' : 'count'}`} at your asking price, with no offer made here.` : ''}` : null,
        actions: mine.length === 0 ? [{ kind: 'new_listing', label: 'List something' }] : [] }),
      forSale.length > 0 && P.card('for_sale', { kicker: 'For sale', note: forSale.length > LISTED ? `The newest ${LISTED} of ${P.num(forSale.length)}.` : null,
        rows: forSale.slice(0, LISTED).map((l) => row(l, `${priceText(l)} · ${daysText(periods.daysBetween(l.created_at, now, zone)).toLowerCase()}`)) }),
      gone.length > 0 && P.card('sold', { column: 'trailing', kicker: kinds, note: gone.length > LISTED ? `The newest ${LISTED} of ${P.num(gone.length)}.` : null,
        rows: gone.slice(0, LISTED).map((l) => row(l, `${goneText(l)} · ${inDays(periods.daysBetween(l.created_at, l.sold_at, zone))}`)) }),
    ],
  });
}

module.exports = { listingPage, sellerPage };
