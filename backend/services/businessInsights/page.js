'use strict';

/**
 * The Insights page as it is read (docs/product/insights-2026-12-25, part 4): the server writes every card once, words and
 * numbers, and the website, iPhone and Android only draw it. A number, a sentence or "Kept private" can't differ between
 * them, and nothing is added up, compared, rounded or worded by an app. How it is built: insights-page-build.md there.
 *
 * Pure: built for each reader from the counted sections (services/businessInsights/index.js), what the reader's switches
 * show and which permissions they hold, so a cached count never carries another reader's buttons or money.
 *
 * Privacy. The new numbers about groups of customers (new and returning, by where they came from, who came back, quiet
 * regulars) show only when the group and the rest of it each have ten people or more, or nobody. One hidden because the
 * rest is small says "Kept private" like one that is small itself.
 */

const { busiest, fits, hourBands, levelsOf, quietest } = require('./busyHours');

const KEPT = 'Kept private';
const LEAST = 10;
const DAYS = { '7d': 7, '30d': 30, '90d': 90 };

const count = (n) => Math.trunc(Number(n) || 0).toLocaleString('en-US');
const plural = (n, one, many) => `${count(n)} ${Math.trunc(Number(n) || 0) === 1 ? one : many}`;
/** Exact dollars for the amounts of one card: with cents when any of them has some, so a column lines up. */
function dollars(all) {
  const cents = all.some((n) => Math.abs(Math.trunc(Number(n) || 0)) % 100 !== 0) ? 2 : 0;
  return (n) => {
    const value = Math.trunc(Number(n) || 0) / 100;
    return `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`;
  };
}
const one = (n) => dollars([n])(n);

function trendOf(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(Number(pct))) return null;
  const n = Math.round(Number(pct));
  if (n === 0) return { text: 'No change', tone: 'neutral' };
  return { text: `${n > 0 ? 'Up' : 'Down'} ${count(Math.abs(n))}%`, tone: n > 0 ? 'success' : 'neutral' };
}

/** "22 minutes", "2 hours 5 minutes", "3 days". */
function minutesText(minutes) {
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) return null;
  const m = Math.max(1, Math.round(Number(minutes)));
  if (m < 60) return plural(m, 'minute', 'minutes');
  if (m < 48 * 60) {
    const rest = m % 60;
    return `${plural(Math.floor(m / 60), 'hour', 'hours')}${rest ? ` ${plural(rest, 'minute', 'minutes')}` : ''}`;
  }
  return plural(Math.round(m / 1440), 'day', 'days');
}

const dateText = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const safe = (n) => n === 0 || n >= LEAST;

/** Which of these groups of people may show: { key: people }, out of `total` people. Whoever is left must be ten or none. */
function showable(groups, total) {
  const big = Object.entries(groups).filter(([, n]) => n >= LEAST).sort((a, b) => b[1] - a[1]);
  const left = () => total - big.reduce((sum, [, n]) => sum + n, 0);
  while (big.length && !safe(Math.max(0, left()))) big.pop();
  const shown = new Set(big.map(([key]) => key));
  for (const [key, n] of Object.entries(groups)) if (n === 0) shown.add(key);
  return shown;
}

const row = (label, value, extra = {}) => ({ label, value, sub: null, private: false, ...extra });
const kept = (label, sub = null) => row(label, KEPT, { sub, private: true });
const rows = (...list) => ({ kind: 'rows', rows: list.flat().filter(Boolean) });
const say = (text) => ({ kind: 'say', text });
const note = (text) => ({ kind: 'note', text });
const button = (label, action, needs, extra = {}) => ({ kind: 'button', label, action, needs, ...extra });
const link = (label, action, needs = null) => ({ kind: 'link', label, action, needs });
const card = (key, title, place, blocks, { failed = false } = {}) => ({
  key, title, ...place, unavailable: failed, blocks: failed ? [] : blocks.flat().filter(Boolean),
});

// ── What brings customers ────────────────────────────────────

// Each row's name, the page views and taps that count in it (BusinessProfileView / event sources), and how its customers
// first came (BusinessCustomer.first_way_in). A visit from an opened offer and from a customer note is Digital Mail's.
const PLACES = [
  { key: 'search', label: 'Search', views: ['search', 'global_search'], ways: ['search', 'global_search', 'directory'] },
  { key: 'map', label: 'Business map', views: ['business_map'], ways: ['business_map'] },
  { key: 'moments', label: 'Moments', views: ['business_moment'], ways: ['business_moment'] },
  { key: 'mail', label: 'Digital Mail', views: ['mail_coupon', 'mail_offer', 'mail_note'], ways: ['mail_coupon'] },
  { key: 'pulse', label: 'Pulse replies', views: ['pulse_reply'], ways: ['pulse_reply'] },
  { key: 'ai', label: 'AI assistants', views: ['mcp_agent'], ways: ['mcp_agent'] },
  { key: 'plans', label: 'Plans', views: ['plan'], ways: ['plan', 'plans_you_like', 'map_list', 'today', 'new_here', 'friend', 'follower', 'come_back'] },
];

function bringsCard(value, finance, place) {
  const { views, story, customers } = value;
  if (!views || !story) return card('brings', 'What brings customers', place, [], { failed: true });
  const seen = new Map((views.by_source || []).map((s) => [s.source, s.count]));
  const sum = (keys, from) => keys.reduce((total, key) => total + (Number(from(key)) || 0), 0);
  const met = new Map(story.met_by_way.map((w) => [w.way, w.people]));
  const bought = new Map(story.sales_by_way.map((w) => [w.way, w]));
  const all = PLACES.map((p) => ({
    ...p,
    seen: sum(p.views, (k) => seen.get(k)),
    taps: sum(p.views, (k) => story.taps_by_source[k]),
    fresh: sum(p.ways, (k) => met.get(k)),
    buyers: sum(p.ways, (k) => bought.get(k)?.people),
    cents: sum(p.ways, (k) => bought.get(k)?.cents),
  })).filter((p) => p.seen || p.taps || p.fresh || p.buyers).sort((a, b) => b.seen - a.seen || b.taps - a.taps || b.fresh - a.fresh);
  const straight = seen.get('direct_link') || 0;
  if (!all.length) {
    return card('brings', 'What brings customers', place, [
      note(straight > 0 ? `${plural(straight, 'view', 'views')} came straight to your page. Nobody has come from Search, the map, Moments, Pulse or mail in this time yet.`
        : 'Nobody has come from Search, the map, Moments, Pulse or mail in this time yet.'),
    ]);
  }
  const newest = customers ? showable(Object.fromEntries(all.map((p) => [p.key, p.fresh])), Math.max(customers.new_in_period, all.reduce((s, p) => s + p.fresh, 0))) : new Set();
  const buyers = showable(Object.fromEntries(all.map((p) => [p.key, p.buyers])), story.buyers);
  // A column where nothing can show says so once, under the table, instead of on every line.
  const anyNew = all.some((p) => p.fresh > 0 && newest.has(p.key));
  const anySales = finance && all.some((p) => p.buyers > 0 && buyers.has(p.key));
  const money = dollars(all.filter((p) => buyers.has(p.key)).map((p) => p.cents));
  const cell = (show, text) => (show ? { text, private: false } : { text: KEPT, private: true });
  const mail = all.find((p) => p.key === 'mail');
  const best = all.filter((p) => newest.has(p.key) && p.fresh > 0).sort((a, b) => b.fresh - a.fresh)[0];
  const mailCents = Number(story.mail_cents) || 0;
  let words = null;
  if (mail && mail.fresh > 0 && newest.has('mail')) {
    words = `Mail brought ${plural(mail.fresh, 'new customer', 'new customers')}${finance && mailCents > 0 ? `, for ${one(Math.round(mailCents / mail.fresh))} of ads each` : ''}.`;
  } else if (best) {
    // "The most" only beside another that shows: alone, it would say how small the hidden ones are.
    const others = all.filter((p) => p.fresh > 0 && newest.has(p.key)).length > 1;
    words = others ? `${best.label} brought the most new customers: ${count(best.fresh)}.` : `${best.label} brought ${plural(best.fresh, 'new customer', 'new customers')}.`;
  }
  const foot = [
    anySales ? 'Sales are everything bought by people who first found you that way.' : null,
    anySales ? `Your other sales${straight > 0 ? `, and ${plural(straight, 'other view', 'other views')},` : ''} came straight to you, from guests, or from a place kept private.`
      : straight > 0 ? `The other ${plural(straight, 'view', 'views')} came straight to your page.` : null,
  ].filter(Boolean).join(' ');
  const cellsKept = (anyNew && all.some((p) => !newest.has(p.key))) || (anySales && all.some((p) => !buyers.has(p.key)));
  const hidden = [
    !anyNew && all.some((p) => p.fresh > 0) ? 'new customers' : null,
    finance && !anySales && all.some((p) => p.buyers > 0) ? 'sales' : null,
  ].filter(Boolean);
  return card('brings', 'What brings customers', place, [
    { kind: 'table', columns: ['Views', 'Taps', anyNew ? 'New' : null, anySales ? 'Sales' : null].filter(Boolean),
      rows: all.map((p) => ({ label: p.label, values: [cell(true, count(p.seen)), cell(true, count(p.taps)),
        anyNew ? cell(newest.has(p.key), count(p.fresh)) : null,
        anySales ? cell(buyers.has(p.key), money(p.cents)) : null].filter(Boolean) })) },
    words ? say(words) : null,
    foot ? note(foot) : null,
    cellsKept ? note('Kept private: too few people to show without pointing at someone.') : null,
    hidden.length ? note(`${hidden.join(' and ').replace(/^./, (c) => c.toUpperCase())} show for a place once it has brought at least ten customers.`) : null,
  ]);
}

// ── The other cards ──────────────────────────────────────────

const TAPS = [['directions', 'Directions'], ['call', 'Call'], ['message', 'Message'], ['quote', 'Quote'], ['website', 'Website'], ['book', 'Book']];

function reachCard(value, caps, place) {
  const f = value.funnel;
  if (!f) return card('reach', 'How people reach you', place, [], { failed: true });
  const chips = TAPS.map(([key, label]) => ({ label, value: Number(f.action_taps[key]) || 0 })).filter((t) => t.value > 0)
    .sort((a, b) => b.value - a.value).map((t) => ({ label: t.label, value: count(t.value) }));
  return card('reach', 'How people reach you', place, [
    rows(caps.business_map_on || f.map_card_opens > 0 ? row('Map card opens', count(f.map_card_opens)) : null,
      f.profile_views === null ? null : row('Page views', count(f.profile_views)),
      row('Button taps', count(f.action_taps.total))),
    chips.length ? { kind: 'chips', title: 'Buttons tapped', chips } : note('Nobody has tapped Call, Directions, Website, Message, Quote or Book in this time yet.'),
    note('These are separate counts. People can open your page without the map.'),
  ]);
}

/** Bars by day, or by week over 90 days (the oldest may be a short one). */
function salesBars(byDay, dates) {
  const size = dates.length > 45 ? 7 : 1;
  const out = [];
  for (let end = dates.length; end > 0; end -= size) {
    const days = dates.slice(Math.max(0, end - size), end);
    out.unshift({ from: days[0], to: days[days.length - 1], cents: days.reduce((sum, d) => sum + (Number(byDay[d]) || 0), 0) });
  }
  return out;
}

/** A round number just above the highest bar. */
function roundTop(max) {
  if (max <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * step).find((n) => n >= max) || 10 * step;
}

function revenueCard(value, w, place) {
  const { revenue: r, story } = value;
  const weekly = w.dates.length > 45;
  const title = weekly ? 'Sales by week' : 'Sales by day';
  if (!r || !story) return card('revenue', title, place, [], { failed: true });
  if (!r.sales_count) return card('revenue', title, place, [note('No sales in this time yet.'), link('Monthly Statement', 'statement', 'finance.view')]);
  const bars = salesBars(story.by_day, w.dates);
  const top = roundTop(Math.max(...bars.map((b) => b.cents)) / 100) * 100;
  // A few guests are counted with the new customers: on a line of their own, what they paid would take that line's with it.
  const few = story.guests.people > 0 && story.guests.people < LEAST;
  const fresh = few ? { people: story.fresh.people + story.guests.people, cents: story.fresh.cents + story.guests.cents } : story.fresh;
  const money = dollars([fresh.cents, story.known.cents, story.guests.cents, r.net_cents, r.pickup_cents, r.gross_cents, r.refunded_cents,
    r.fees_cents, r.avg_order_cents || 0, r.by_basis.pantopus_cents, r.by_basis.own_cents]);
  const groups = { fresh: fresh.people, known: story.known.people, guests: few ? 0 : story.guests.people };
  const shown = showable(groups, groups.fresh + groups.known + groups.guests);
  const part = (key, label, sub, cents) => (shown.has(key) ? row(label, money(cents), { sub }) : kept(label, sub));
  const split = !shown.has('fresh') && !shown.has('known')
    ? [row('New and returning customers', KEPT, { private: true, sub: 'Shows once each has ten people or more' })]
    : [part('fresh', few ? 'First-time buyers and guests' : 'First-time buyers', few ? 'Guests bought without an account' : null, fresh.cents), part('known', 'Returning customers', null, story.known.cents)];
  return card('revenue', title, place, [
    { kind: 'bars', tone: 'business', top: `$${count(Math.round(top / 100))}`, from: dateText(w.dates[0]), to: dateText(w.dates[w.dates.length - 1]),
      points: bars.map((b) => ({ label: b.from === b.to ? dateText(b.from) : `${dateText(b.from)} to ${dateText(b.to)}`, text: one(b.cents), fraction: top > 0 ? Math.max(0, b.cents / top) : 0 })) },
    rows(split,
      groups.guests > 0 ? part('guests', 'Guests', 'Bought without an account', story.guests.cents) : null),
    weekly ? note('By day when you choose 7 or 30 days.') : null,
    { kind: 'rule' },
    rows(row('Paid by card', money(r.gross_cents), { sub: `${plural(r.paid_transactions, 'payment', 'payments')}${r.tips_cents > 0 ? `, ${one(r.tips_cents)} of it tips` : ''}` }),
      r.refunded_cents > 0 ? row('Refunded', money(r.refunded_cents)) : null,
      r.fees_cents > 0 ? row('Fees', money(r.fees_cents), { sub: 'Pantopus and card fees' }) : null,
      row('Yours after refunds and fees', money(r.net_cents), { sub: 'What was paid by card, as your Monthly Statement counts it' }),
      r.pickup_orders > 0 ? row('Paid to you at pickup', money(r.pickup_cents), { sub: `${plural(r.pickup_orders, 'order', 'orders')}. You took this money yourself, so it isn’t in your payouts` }) : null),
    { kind: 'rule' },
    rows(r.covered_orders > 0 ? row('Orders a gift card or reward paid for', count(r.covered_orders), { sub: 'A gift card’s money counts on the day it was sold' }) : null,
      r.avg_order_cents !== null ? row('Average payment', money(r.avg_order_cents)) : null,
      row('First payments from customers Pantopus brought', money(r.by_basis.pantopus_cents), { sub: 'By card' }),
      row('Every other card payment', money(r.by_basis.own_cents), { sub: 'From your own customers, and from anyone who had paid you before' })),
    link('Monthly Statement', 'statement', 'finance.view'),
  ]);
}

function sellersCard(value, finance, place) {
  const s = value.sellers;
  if (!s) return card('sellers', 'Best sellers', place, [], { failed: true });
  const all = [...s.items, ...s.services].filter((x) => x.name && Number(x.sold) > 0);
  if (!all.length) return null;
  const by = finance ? (a, b) => b.cents - a.cents || b.sold - a.sold : (a, b) => b.sold - a.sold;
  const top = all.map((x) => ({ ...x, sold: Number(x.sold), cents: Number(x.cents) || 0 })).sort((a, b) => by(a, b) || String(a.name).localeCompare(String(b.name))).slice(0, 5);
  const money = dollars(top.map((x) => x.cents));
  const unpaid = finance && top.some((x) => x.kind === 'service' && x.cents === 0);
  return card('sellers', 'Best sellers', place, [
    { kind: 'table', columns: finance ? ['Sold', 'Sales'] : ['Sold'], wide: true,
      rows: top.map((x) => ({ label: x.name, values: [{ text: count(x.sold), private: false },
        finance ? { text: x.kind === 'service' && x.cents === 0 ? '—' : money(x.cents), private: false } : null].filter(Boolean) })) },
    note(`${finance ? 'Most sales first.' : 'Most sold first.'}${s.regulars_buy?.name && s.regulars_buy.people >= LEAST ? ` Regulars buy ${s.regulars_buy.name} most.` : ''}${unpaid ? ' A dash means nothing was paid for it on Pantopus.' : ''}`),
  ]);
}

const SHORT_NAME = 22;
function missedCard(value, finance, place) {
  const m = value.missed;
  if (!m) return card('missed', 'Sales you missed', place, [], { failed: true });
  const left = Math.max(0, m.started - m.sent);
  if (!left && !m.sold_out && !m.no_times) return null;
  // What is left of what was in the bags: the starts' subtotals less the orders'; an average start each when nothing is.
  const cents = Math.max(0, m.started_cents - m.sent_cents) || (m.started > 0 ? (m.started_cents / m.started) * left : 0);
  const about = Math.round(cents / 1000) * 10 || Math.round(cents / 100);
  const top = m.top && m.top.orders > 0 && m.sold_out > 0 ? m.top : null;
  const day = m.wanted ? DAY_NAMES[m.wanted.weekday] : null;
  const stock = top?.on_sale ? [top.name.length <= SHORT_NAME ? `Update ${top.name} stock` : 'Update its stock', 'item', 'catalog.edit', { item_id: top.item_id }] : null;
  const times = m.no_times > 0 ? [day ? `Add ${day} times` : 'Add more times', 'booking', 'bookings.manage'] : null;
  // One button: for whichever turned more people away. The other is a link under it.
  const ways = [stock, times].filter(Boolean);
  if (m.no_times > m.sold_out) ways.reverse();
  return card('missed', 'Sales you missed', place, [
    rows(left > 0 ? row('Orders started, not finished', count(left), { sub: finance && about > 0 ? `About $${count(about)} in unfinished orders` : null }) : null,
      m.sold_out > 0 ? row('Turned down as sold out', count(m.sold_out), {
        sub: top ? (top.orders === m.sold_out ? `${m.sold_out === 1 ? 'It was' : 'All were'} for ${top.name}` : `${count(top.orders)} ${top.orders === 1 ? 'was' : 'were'} for ${top.name}`) : null }) : null,
      m.no_times > 0 ? row('Asked for a time you had none', count(m.no_times), {
        sub: m.wanted ? `Most wanted: ${m.wanted.name}${day ? ` on ${day}s` : ''}` : null }) : null),
    ...ways.map(([label, action, needs, extra], i) => (i === 0 ? button(label, action, needs, extra) : { ...link(label, action, needs), ...extra })),
  ]);
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const listed = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

function busyCard(value, place) {
  const b = value.busy;
  if (!b) return card('busy', 'Busy hours', place, [], { failed: true });
  const grid = levelsOf(b, hourBands(b), b.dates);
  if (!grid) {
    const some = b.came.reduce((sum, x) => sum + x[2], 0);
    return some > 0 ? card('busy', 'Busy hours', place, [note('Your busy hours show once there are enough orders and visits to tell them apart.')]) : null;
  }
  const quiet = quietest(grid);
  // An offer is never suggested for hours when orders were turned away: those days are left out, or it is.
  const free = quiet ? quiet.days.filter((d) => !b.away.some(([dow, hour]) => dow === d && fits(quiet.band, hour))) : [];
  const slow = quiet && { ...quiet, ...(free.length && free.length < quiet.days.length ? { days: free, alone: false } : {}) };
  const turned = quiet && !free.length;
  const top = busiest(grid);
  const peak = top ? `${DAY_NAMES[top.dow]}, ${top.band.words}, is your busiest time.` : null;
  let words = null;
  if (slow?.days.length > 3) words = `${slow.band.words.replace(/^./, (c) => c.toUpperCase())} is your quietest time on most days.`;
  else if (slow) words = `${listed(slow.days.map((d) => DAY_NAMES[d]))}, ${slow.band.words}, ${slow.alone ? (slow.days.length === 1 ? 'is your quietest time' : 'are your quietest hours') : `${slow.days.length === 1 ? 'is' : 'are'} among your quietest hours`}.`;
  return card('busy', 'Busy hours', place, [
    { kind: 'grid', columns: grid.bands.map((x) => x.label), legend: ['Quiet', 'Busy'],
      rows: grid.days.map((d) => ({ label: DAY_NAMES[d.dow].slice(0, 3), levels: d.levels,
        spoken: `${DAY_NAMES[d.dow]}: ${d.levels.map((n, i) => `${grid.bands[i].words}, ${n === null ? 'closed' : ['very quiet', 'quiet', 'steady', 'busy', 'very busy'][n]}`).join('; ')}` })) },
    grid.closed.length ? note(`Closed ${listed([...grid.closed].sort().map((d) => DAY_NAMES[d]))}.`) : null,
    peak ? say(peak) : null,
    words ? say(words) : null,
    slow && !turned ? button('Start an offer', 'offer', 'ads.manage', { mail: true }) : null,
    slow && !turned ? { ...note('To fill those hours, write them in the offer itself.'), needs: 'ads.manage', mail: true } : null,
  ]);
}

function customersCard(value, place) {
  const c = value.customers;
  const l = value.loyal;
  if (!c) return card('customers', 'Your customers', place, [], { failed: true });
  const blocks = [rows(
    row('Customers', count(c.total), { sub: c.paid_customers > 0 ? `All time. ${count(c.paid_customers)} of them have bought` : 'All time' }),
    row('New customers', count(c.new_in_period), { sub: 'A first order, booking or quote', trend: trendOf(c.trend) }),
    c.paid_customers > 0 ? row('Came back', `${c.repeat_rate}%`, { sub: `${count(c.repeat_customers)} of the ${count(c.paid_customers)} who have bought, all time` })
      : row('Came back', '—', { sub: 'Nobody has bought from you yet' }),
    l && l.cohort > 0 ? (safe(l.back) && safe(l.cohort - l.back)
      ? row('New customers back in 30 days', `${Math.round((l.back / l.cohort) * 100)}%`, { sub: `${count(l.back)} of the ${count(l.cohort)} who first bought 30 to 90 days ago` })
      : kept('New customers back in 30 days', 'Of those who first bought 30 to 90 days ago')) : null,
    row('Brought by Pantopus', count(c.by_source.pantopus), { sub: 'All time' }),
    row('Your own customers', count(c.by_source.own), { sub: 'All time' }),
  ), link('Open Customers', 'customers', 'insights.view')];
  if (l && l.regulars > 0) {
    const away = safe(l.quiet) && safe(l.regulars - l.quiet);
    // Nobody away says so only where there are enough regulars for that to be news.
    if (l.quiet > 0 || l.regulars >= LEAST) {
      blocks.push({ kind: 'rule' }, { kind: 'heading', text: 'Quiet regulars' },
        !away ? rows(kept('Regulars away 45 days or more', 'Shows once ten or more are away, and ten or more are not'))
          : l.quiet === 0 ? say('Every regular has been back in the last 45 days.')
            : say(`${plural(l.quiet, 'regular hasn’t', 'regulars haven’t')} been back in 45 days.`),
        note('A regular has bought from you three times or more.'),
        l.quiet > 0 ? { ...note(`A free note goes to all your customers and followers, not only ${away ? `these ${count(l.quiet)}` : 'them'}.`), needs: 'ads.manage', mail: true } : null,
        l.quiet > 0 ? button('Write a free note', 'note', 'ads.manage', { mail: true }) : null);
    }
  }
  return card('customers', 'Your customers', place, blocks);
}

function presenceCard(value, caps, place) {
  if (!caps.business_moments_on && !caps.business_pulse_replies_on) return null;
  const p = value.presence;
  if (!p) return card('presence', 'Pulse & Moments', place, [], { failed: true });
  const m = p.moments;
  const r = p.pulse_replies;
  const top = m.top_moment;
  return card('presence', 'Pulse & Moments', place, [
    caps.business_moments_on ? rows(row('Moments posted', count(m.posted_count), { sub: m.live_now_count > 0 ? `${count(m.live_now_count)} live now` : null }),
      row('Views of those Moments', count(m.total_views)), row('Taps on their buttons', count(m.action_taps))) : null,
    caps.business_moments_on && top?.caption ? { kind: 'quote', title: 'Top Moment', text: top.caption,
      sub: [plural(top.views, 'view', 'views'), `${plural(top.action_taps, 'tap', 'taps')}${top.action_label ? ` on ${top.action_label}` : ''}`].join(' · ') } : null,
    caps.business_pulse_replies_on ? rows(row('Pulse replies sent', count(r.replies_sent), { sub: r.helpful_count > 0 ? `${count(r.helpful_count)} marked helpful` : null }),
      r.unsolicited_quota ? row('Replies left this week', `${count(r.unsolicited_quota.remaining)} of ${count(r.unsolicited_quota.limit)}`, { sub: 'To people who didn’t ask you by name' }) : null) : null,
    caps.business_moments_on ? link('Share a Moment', 'share_moment', 'moments.post') : null,
    caps.business_pulse_replies_on && r.matched_asks_open > 0 ? link(`See ${plural(r.matched_asks_open, 'ask', 'asks')} near you`, 'asks', 'inbox.reply') : null,
  ]);
}

function servicesCard(value, caps, place) {
  const s = value.services;
  if (!s) return card('services', 'Quotes, bookings and orders', place, [], { failed: true });
  const orders = s.orders_completed !== null && (s.orders_completed > 0 || s.order_acceptance_rate !== null);
  const bookings = caps.public_scheduling_on || s.bookings_completed > 0 || s.bookings_cancelled > 0;
  const quote = minutesText(s.median_response_minutes);
  const chat = minutesText(value.reply_minutes);
  return card('services', ['Quotes', bookings ? 'bookings' : null, orders ? 'orders' : null].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1'), place, [
    rows(row('Quote requests', count(s.quote_requests)), row('Quotes sent', count(s.quotes_sent)),
      s.quotes_sent > 0 ? row('Quotes accepted', `${s.quote_acceptance_rate}%`, { sub: `${count(s.quotes_accepted)} of ${count(s.quotes_sent)} sent` }) : row('Quotes accepted', '—', { sub: 'None sent' }),
      orders ? [row('Orders picked up', count(s.orders_completed)), s.order_acceptance_rate !== null ? row('Orders accepted', `${s.order_acceptance_rate}%`, { sub: 'Of the orders you answered or let expire' }) : null] : null,
      bookings ? [row('Bookings finished', count(s.bookings_completed)), row('Bookings cancelled', count(s.bookings_cancelled))] : null,
      quote ? row('Typical first reply', quote, { sub: 'To a quote request' }) : null,
      chat ? row(quote ? 'Average first reply' : 'Typical first reply', chat, { sub: 'To a new message' }) : null),
  ]);
}

function reviewsCard(value, place) {
  const { reviews: r, followers: f, loyalty: p } = value;
  if (!r || !f) return card('reviews', 'Reviews and followers', place, [], { failed: true });
  return card('reviews', 'Reviews and followers', place, [
    rows(row('New reviews', count(r.count), { sub: r.count > 0 && r.average_rating !== null ? `Average ${Number(r.average_rating).toFixed(1)}` : null })),
    r.unreplied_count > 0 ? link(`${plural(r.unreplied_count, 'review is', 'reviews are')} waiting for your reply`, 'reviews', 'reviews.view') : null,
    rows(row('Followers', count(f.total), { sub: f.new > 0 ? `${count(f.new)} new` : null }),
      p && p.members > 0 ? row('Punch card members', count(p.members), { sub: `${plural(p.used, 'reward', 'rewards')} used` }) : null),
  ]);
}

// ── The page ─────────────────────────────────────────────────

function tilesOf(value, finance) {
  const { views, funnel, customers, revenue, reviews } = value;
  const tile = (key, label, ready, text, sub, extra = {}) => ({ key, label, value: ready ? text() : '—', sub: ready ? sub() : 'Couldn’t load', trend: null, opens: null, needs: null, ...extra });
  return [
    tile('views', 'Page views', views, () => count(views.total), () => null, { trend: views ? trendOf(views.trend_pct) : null }),
    tile('taps', 'Button taps', funnel, () => count(funnel.action_taps.total), () => null, { trend: funnel ? trendOf(funnel.action_taps.trend) : null }),
    tile('customers', 'Customers', customers, () => count(customers.total), () => `All time${customers.new_in_period > 0 ? ` · ${count(customers.new_in_period)} new` : ''}`, { opens: 'customers', needs: 'insights.view' }),
    finance
      ? tile('revenue', 'Paid by customers', revenue, () => one(revenue.sales_cents), () => (revenue.refunded_cents > 0 ? `${one(revenue.refunded_cents)} given back` : null), { trend: revenue ? trendOf(revenue.sales_trend) : null, opens: 'money', needs: 'finance.view' })
      : tile('reviews', 'Reviews', reviews, () => (reviews.average_rating_all_time !== null ? Number(reviews.average_rating_all_time).toFixed(1) : '—'),
        () => (reviews.total_count > 0 ? `${count(reviews.total_count)} all time` : 'None yet'), { opens: 'reviews', needs: 'reviews.view' }),
  ];
}

/** Nothing has happened yet, ever; a section that couldn't be counted says nothing either way. */
function isNew(value) {
  const { views, followers, reviews, funnel, services: s, customers, presence: p } = value;
  if (!views || !followers || !reviews || !funnel || !s || !customers) return false;
  return !views.total && !followers.total && !reviews.total_count && !funnel.map_card_opens && !funnel.action_taps.total && !customers.total
    && !(s.quote_requests + s.quotes_sent + s.bookings_completed) && !p?.moments?.posted_count && !p?.pulse_replies?.replies_sent;
}

/** `wide`: the card's column where there is room for three (the website); `side`: its column where there are two. */
const at = (wide, side) => ({ wide, side });

/**
 * @param {{ value: object, period: string, capabilities: object, held: Set<string>, finance: boolean }} read
 *   `value`: the counted sections (index.js computePayload); `held`: the permissions this reader has
 */
function pageOf({ value, period, capabilities: caps, held, finance }) {
  const days = DAYS[period] || 30;
  const w = value.window;
  const homes = card('homes', 'Verified homes nearby', at(3, 'trailing'), [{ kind: 'homes', can_send: held.has('ads.manage') }]);
  const allowed = (x) => (!x.needs || held.has(x.needs)) && (!x.mail || caps.mail_campaigns_on);
  // What this reader can't open isn't offered to them.
  const offered = (blocks) => blocks.filter(allowed).map(({ needs, mail, ...b }) => b);
  if (isNew(value)) {
    return { version: 1, intro: null, tiles: [], foot: null, cards: [{
      ...card('empty', 'Your Insights will fill in as people find your page', at(1, 'leading'), []),
      blocks: offered([note('Views, taps, quotes and customers show here as they happen.'), button('Share your page link', 'share_page', null),
        ...(caps.business_moments_on ? [button('Share a Business Moment', 'share_moment', 'moments.post')] : []),
        ...(caps.business_pulse_replies_on ? [button('See what people nearby are asking for', 'asks', 'inbox.reply')] : [])]),
    }, homes] };
  }
  const cards = [
    card('views', 'Views over time', at(1, 'leading'), [{ kind: 'views' }], { failed: !value.views }),
    bringsCard(value, finance, at(1, 'leading')),
    reachCard(value, caps, at(1, 'leading')),
    finance ? revenueCard(value, w, at(2, 'trailing')) : null,
    sellersCard(value, finance, at(3, 'trailing')),
    missedCard(value, finance, at(3, 'trailing')),
    busyCard(value, at(2, 'trailing')),
    customersCard(value, at(2, 'leading')),
    presenceCard(value, caps, at(1, 'leading')),
    servicesCard(value, caps, at(3, 'leading')),
    reviewsCard(value, at(3, 'leading')),
    homes,
  ].filter(Boolean);
  return {
    version: 1,
    intro: `Last ${days} days, with today so far. Trends compare with the ${days} days before that.`,
    tiles: tilesOf(value, finance).map(({ needs, ...t }) => ({ ...t, opens: t.opens && held.has(needs) ? t.opens : null })),
    cards: cards.map((c) => ({ ...c, blocks: offered(c.blocks) })),
    foot: finance ? null : 'Money shows only to people the owner lets see it.',
  };
}

module.exports = { pageOf, showable, dollars, one, count, plural, trendOf, minutesText, dateText, KEPT, LEAST, DAY_NAMES, listed };
