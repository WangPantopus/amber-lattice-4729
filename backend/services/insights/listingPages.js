'use strict';

/**
 * One listing of yours, and everything you sell (docs/product/insights-2026-12-25, part 3): two pages, for the seller
 * alone, where the marketplace is open. "Looked" and "saved" are people, each once, on the day they first did.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { readAllRows, readByIds } = require('../businessMoney/shared');
const P = require('./page');
const periods = require('./period');

const HEAD = { count: 'exact', head: true };
const DAY_MS = 24 * 60 * 60 * 1000;
const LISTED = 30;
const COLUMNS = 'id, user_id, title, price, is_free, is_wanted, budget_max, status, created_at, sold_at, media_urls, meetup_preference';
const open = () => { if (!isLaunchFeatureEnabled('marketplace')) throw P.notFound(); };
const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);

const priceText = (l) => (l.is_wanted ? (cents(l.budget_max) > 0 ? `Up to ${P.short(cents(l.budget_max))}` : 'Wanted') : l.is_free || !(cents(l.price) > 0) ? 'Free' : P.short(cents(l.price)));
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
  const deal = offers.find((o) => o.status === 'completed');
  const status = { active: listing.is_wanted ? 'Wanted' : listing.is_free ? 'Giving away' : 'For sale', sold: listing.is_free ? 'Given away' : 'Sold', traded: 'Traded', pending_pickup: 'Pickup agreed',
    reserved: 'Reserved', draft: 'Draft', archived: 'Taken down' }[listing.status] || 'Your listing';
  const price = deal && cents(deal.amount) > 0 ? P.short(cents(deal.amount)) : priceText(listing);
  const said = [`${P.people(looked)} looked`, saved > 0 && `${P.num(saved)} saved it`, people > 0 && `${P.num(people)} wrote to you`, bidders > 0 && `${P.num(bidders)} made an offer`].filter(Boolean);
  const title = looked + saved + people + bidders === 0 ? (live ? 'Nobody has looked yet.' : 'Nobody looked at it.')
    : live && people + bidders === 0 ? `${said.join(', ')}, and nobody has written.` : `${P.listed(said)}.`;
  let next = null;
  const edit = { kind: 'edit_listing', label: 'Edit listing', id: listingId };
  if (live && waiting > 0) next = P.next(`${P.plural(waiting, 'offer')} ${waiting === 1 ? 'is' : 'are'} waiting.`, 'An offer can be taken back or run out, so it helps to answer soon.', { kind: 'see_offers', label: waiting === 1 ? 'See the offer' : 'See the offers', id: listingId, about: 'listing' });
  else if (live && saved > 0 && people === 0 && offers.length === 0) next = P.next('People saved it but haven’t asked.', (listing.media_urls || []).length < 2 ? 'Adding pickup times or another photo may help.' : 'Adding pickup times, or asking a little less, may help.', edit);
  else if (live && age >= 7 && looked < 10) next = P.next('Few people have seen it yet.', 'A plainer title and a bright first photo may help.', edit);
  else if (live && age >= 14 && looked >= 10 && saved === 0 && offers.length === 0) next = P.next('People looked and moved on.', 'More detail, another photo or a lower price may help.', edit);
  return P.page({ cards: [
    P.head([status, listing.is_free && !listing.is_wanted ? null : price, sold ? (age === 0 ? 'the same day' : `in ${P.plural(age, 'day')}`) : daysText(age)].filter(Boolean).join(' · '), listing.title),
    P.card('happened', { kicker: 'What happened', title, size: 'large', rows: [
      P.line('Offers', P.num(offers.length)),
      !sold && P.line('Looked this week', P.num(P.counted(week, 'this week'))),
    ] }),
    next,
  ] });
}

/** What the seller's sales between two times came to: the agreed amount, or the asking price where no offer was made here. */
async function salesOf(listings) {
  const deals = await readByIds(listings.map((l) => l.id), (some) => supabaseAdmin.from('ListingOffer').select('listing_id, amount').in('listing_id', some).eq('status', 'completed'));
  const agreed = new Map(deals.map((d) => [d.listing_id, cents(d.amount)]));
  return new Map(listings.map((l) => [l.id, agreed.get(l.id) ?? (l.is_free ? 0 : cents(l.price))]));
}

/** GET /api/insights/listings?period=30|all */
async function sellerPage(userId, key = '30', { now = new Date() } = {}) {
  open();
  if (!['30', 'all'].includes(key)) throw P.fail(400, 'INVALID_PERIOD', 'Choose a period from the list.');
  const zone = await periods.zoneOf(userId);
  const mine = await readAllRows((a, b) => supabaseAdmin.from('Listing').select(COLUMNS, { count: 'exact' }).eq('user_id', userId).neq('status', 'draft')
    .order('created_at', { ascending: false }).order('id').range(a, b));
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
  const soldAll = mine.filter((l) => l.status === 'sold' && l.sold_at).sort((a, b) => at(b.sold_at).localeCompare(at(a.sold_at)));
  const sold = soldAll.filter((l) => inPeriod(at(l.sold_at)));
  const forSale = mine.filter((l) => ['active', 'pending_pickup', 'reserved'].includes(l.status));
  const amounts = await salesOf(sold);
  const paidFor = sold.filter((l) => amounts.get(l.id) > 0);
  const total = paidFor.reduce((sum, l) => sum + amounts.get(l.id), 0);
  const given = sold.length - paidFor.length;
  const last = soldAll.slice(0, 5).map((l) => periods.daysBetween(l.created_at, l.sold_at, zone)).sort((a, b) => a - b);
  // The middle of the last five: one that sat for months says little about the next.
  const usual = last.length ? last[Math.floor((last.length - 1) / 2)] : null;
  const title = paidFor.length > 0 ? `You sold ${P.plural(paidFor.length, 'thing')} for ${P.short(total)}.`
    : given > 0 ? `You gave away ${P.plural(given, 'thing')}.` : mine.length === 0 ? 'Nothing listed yet.' : key === '30' ? 'Nothing sold in the last 30 days.' : 'Nothing sold yet.';
  const row = (l, sub) => P.item(l.title, `${P.num(lookedOn.get(l.id) || 0)} looked`, sub, { kind: 'insights', label: l.title, path: `listing/${l.id}` });
  const count = (rows) => P.num(rows.filter((r) => inPeriod(at(r.created_at))).length);
  return P.page({
    title: 'My listings',
    tabs: [{ key: '30', label: '30 days', selected: key === '30', path: 'listings?period=30' }, { key: 'all', label: 'All time', selected: key === 'all', path: 'listings?period=all' }],
    cards: [
      P.card('happened', { kicker: key === '30' ? 'Last 30 days' : 'All time', title, size: 'large',
        body: paidFor.length > 0 && given > 0 ? `And gave away ${P.plural(given, 'thing')}.` : null,
        tiles: mine.length ? [{ label: 'Looked', value: count(looks) }, { label: 'Saved', value: count(saves) }, { label: 'Offers', value: count(offers) }] : [],
        rows: [usual !== null && P.line('Usually sells in', usual === 0 ? 'A day' : P.plural(usual, 'day'), last.length === 1 ? 'From your one sale' : `From your last ${P.num(last.length)} sales`)],
        note: paidFor.length > 0 ? 'Before any fees or refunds.' : null,
        actions: mine.length === 0 ? [{ kind: 'new_listing', label: 'List something' }] : [] }),
      forSale.length > 0 && P.card('for_sale', { column: 'trailing', kicker: 'For sale', note: forSale.length > LISTED ? `The newest ${LISTED} of ${P.num(forSale.length)}.` : null,
        rows: forSale.slice(0, LISTED).map((l) => row(l, `${priceText(l)} · ${daysText(periods.daysBetween(l.created_at, now, zone)).toLowerCase()}`)) }),
      sold.length > 0 && P.card('sold', { column: 'trailing', kicker: 'Sold', note: sold.length > LISTED ? `The newest ${LISTED} of ${P.num(sold.length)}.` : null,
        rows: sold.slice(0, LISTED).map((l) => row(l, `${amounts.get(l.id) > 0 ? P.short(amounts.get(l.id)) : 'Free'} · ${inDays(periods.daysBetween(l.created_at, l.sold_at, zone))}`)) }),
    ],
  });
}

module.exports = { listingPage, sellerPage };
