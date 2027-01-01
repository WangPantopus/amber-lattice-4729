'use strict';

/**
 * Saved: everything a person saved, in one list, newest save first, in categories (GET /api/saved). It keeps nothing of
 * its own: each thing's own save is read where it always was (PostSave, GigSave, ListingSave, BusinessCatalogItemSave,
 * BusinessFollow, SavedPlace, OfferRedemption, PostAnswer, GigSavedSearch, SavedSearch).
 *
 * A thing that is gone, or that this person may no longer open, keeps its row with nothing of it but "This post isn't
 * available any more", so a save never disappears without a word and can still be taken off.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { inWords } = require('../../utils/inWords');
const { wantedText } = require('../../utils/wantedBudget');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { releasedGig, releasedGigs } = require('../gigSides');
const blockService = require('../blockService');
const { searchWords, watchEnds, watchIsOver } = require('../marketplace/savedSearchWords');
const { itemLink } = require('../marketplace/exactWatches');
const { readByIds } = require('../businessMoney/shared');
const { isPaused } = require('../ai/pauses');
const { setListingSaved } = require('./listingSaves');
const { directoryOnlyTaskSearch } = require('../../utils/clinicalDirectory');
const { undoToken } = require('./savedUndo');

const CATEGORIES = [
  { key: 'posts', label: 'Posts' },
  { key: 'plans', label: 'Plans' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'items', label: 'Items' },
  { key: 'products', label: 'Products & services' },
  { key: 'businesses', label: 'Businesses' },
  { key: 'offers', label: 'Offers' },
  { key: 'places', label: 'Places' },
  { key: 'guide', label: 'Field guide' },
  { key: 'searches', label: 'Searches' },
];
const PAGE = 30;
const READ_SIZE = 1000;
// The newest of each kind a list reads. Past this a person has saved more than they could look through.
const MOST = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GONE = {
  task_search: "This task search isn't available any more",
  post: "This post isn't available any more", plan: "This plan isn't available any more", task: "This task isn't available any more",
  item: "This item isn't available any more", product: "This product or service isn't available any more",
  business: "This business isn't available any more", offer: "This offer isn't available any more",
  steps: "These steps aren't available any more", card: "This card isn't available any more",
};

// What each row says it is, before when it was saved.
const WORD = {
  post: 'Post', plan: 'Plan', task: 'Task', item: 'Item', product: 'Product or service', business: 'Business', offer: 'Offer', place: 'Place',
  steps: 'Saved steps', card: 'Field card', task_search: 'Task search', item_search: 'Item search', item_watch: 'Watch',
};

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const clip = (text, max) => {
  const words = String(text || '').replace(/\s+/g, ' ').trim();
  return words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words;
};
const joined = (...parts) => parts.filter(Boolean).join(' · ') || null;
const dollars = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
// Microseconds, as the database keeps them: two saves in one millisecond keep their order.
const micros = (at) => {
  const fraction = /\.(\d+)/.exec(at || '')?.[1] || '';
  return Date.parse(at) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
};

/** Every row of a person's own read, newest first. */
async function readAll(build, what) {
  const out = [];
  for (let from = 0; from < MOST; from += READ_SIZE) {
    const { data, error } = await build().range(from, from + READ_SIZE - 1);
    if (error) throw new Error(`Failed to read saved ${what}: ${error.message}`);
    out.push(...(data || []));
    if ((data || []).length < READ_SIZE) break;
  }
  return out;
}

async function readIn(ids, read, what) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const chunks = [];
  for (let i = 0; i < unique.length; i += 100) chunks.push(unique.slice(i, i + 100));
  const answers = await Promise.all(chunks.map(read));
  const failed = answers.find((answer) => answer.error);
  if (failed) throw new Error(`Failed to read ${what}: ${failed.error.message}`);
  return answers.flatMap((answer) => answer.data || []);
}

// ---------- what was saved: { kind, id, category, saved_at, row } ----------

async function postKeys(userId) {
  const rows = await readAll(() => supabaseAdmin.from('PostSave').select('id, post_id, created_at').eq('user_id', userId)
    .order('created_at', { ascending: false }).order('id'), 'posts');
  // A plan lives on its post, so saving one saves its post.
  const plans = new Set((await readIn(rows.map((row) => row.post_id), (some) => supabaseAdmin.from('Plan').select('post_id').in('post_id', some), 'plans'))
    .map((plan) => plan.post_id));
  // A deleted post leaves its save without one: a line under the save's own id, which names nothing else.
  return rows.map((row) => (plans.has(row.post_id)
    ? { kind: 'plan', category: 'plans', id: row.post_id, saved_at: row.created_at }
    : { kind: 'post', category: 'posts', id: row.post_id || row.id, saved_at: row.created_at }));
}

async function taskKeys(userId) {
  const rows = await readAll(() => supabaseAdmin.from('GigSave').select('gig_id, created_at').eq('user_id', userId)
    .order('created_at', { ascending: false }).order('id'), 'tasks');
  return rows.map((row) => ({ kind: 'task', category: 'tasks', id: row.gig_id, saved_at: row.created_at }));
}

async function itemKeys(userId) {
  // Launch cut #3: nothing of the Marketplace shows while it is off.
  if (!isLaunchFeatureEnabled('marketplace')) return [];
  const rows = await readAll(() => supabaseAdmin.from('ListingSave').select('listing_id, created_at').eq('user_id', userId)
    .order('created_at', { ascending: false }).order('id'), 'items');
  return rows.map((row) => ({ kind: 'item', category: 'items', id: row.listing_id, saved_at: row.created_at }));
}

async function productKeys(userId) {
  const rows = await readAll(() => supabaseAdmin.from('BusinessCatalogItemSave').select('item_id, created_at').eq('user_id', userId)
    .order('created_at', { ascending: false }).order('item_id'), 'products');
  return rows.map((row) => ({ kind: 'product', category: 'products', id: row.item_id, saved_at: row.created_at }));
}

/** Places, and businesses: one followed, saved as a place on a phone, or both is one row, at the later of the two. */
async function placeAndBusinessKeys(userId) {
  const [places, follows] = await Promise.all([
    readAll(() => supabaseAdmin.from('SavedPlace').select('*').eq('user_id', userId)
      .order('created_at', { ascending: false }).order('id'), 'places'),
    readAll(() => supabaseAdmin.from('BusinessFollow').select('business_user_id, created_at').eq('user_id', userId)
      .order('created_at', { ascending: false }).order('business_user_id'), 'businesses'),
  ]);
  const sources = new Set((await readIn(places.map((place) => place.source_id),
    (some) => supabaseAdmin.from('User').select('id').eq('account_type', 'business').in('id', some), 'businesses')).map((user) => user.id));
  const businesses = new Map();
  const add = (id, savedAt, how) => {
    const known = businesses.get(id) || { kind: 'business', category: 'businesses', id, saved_at: savedAt, row: {} };
    if (micros(savedAt) > micros(known.saved_at)) known.saved_at = savedAt;
    known.row[how] = true;
    businesses.set(id, known);
  };
  for (const follow of follows) add(follow.business_user_id, follow.created_at, 'followed');
  const out = [];
  for (const place of places) {
    if (sources.has(place.source_id)) add(place.source_id, place.created_at, 'saved');
    else out.push({ kind: 'place', category: 'places', id: place.id, saved_at: place.created_at, row: place });
  }
  return [...out, ...businesses.values()];
}

async function offerKeys(user) {
  const [coupons, plain] = await Promise.all([
    require('../coupons/savedCoupons').rowsFor({ user }),
    readAll(() => supabaseAdmin.from('OfferRedemption').select('id, offer_id, status, created_at').eq('user_id', user.id)
      .is('campaign_id', null).eq('redemption_type', 'save').order('created_at', { ascending: false }).order('id'), 'offers'),
  ]);
  // Only what this person saved: a housemate's coupon is on their own list, and at the checkout for everyone at home.
  return [...coupons.filter((row) => row.user_id === user.id), ...plain].map((row) => ({ kind: 'offer', category: 'offers', id: row.id, saved_at: row.created_at, row }));
}

/** The field guide: the steps of a step deck, and field cards. */
async function guideKeys(userId) {
  const rows = await readAll(() => supabaseAdmin.from('PostAnswer').select('id, post_id, value, created_at').eq('user_id', userId)
    .eq('kind', 'collect').order('created_at', { ascending: false }).order('id'), 'field guide');
  return rows.map((row) => ({ kind: row.value?.deck ? 'steps' : 'card', category: 'guide', id: row.id, saved_at: row.created_at, row }));
}

async function searchKeys(userId) {
  const [tasks, items] = await Promise.all([
    isLaunchFeatureEnabled('open_gigs') ? readAll(() => supabaseAdmin.from('GigSavedSearch').select('*').eq('user_id', userId)
      .order('created_at', { ascending: false }).order('id'), 'searches') : [],
    isLaunchFeatureEnabled('marketplace') ? readAll(() => supabaseAdmin.from('SavedSearch').select('*').eq('user_id', userId)
      .order('created_at', { ascending: false }).order('id'), 'searches') : [],
  ]);
  return [
    ...tasks.map((row) => ({ kind: 'task_search', category: 'searches', id: row.id, saved_at: row.created_at, row })),
    // A watch on one exact item of a shop isn't a search: an app that doesn't know it lists it and opens nothing.
    ...items.map((row) => ({ kind: row.filters?.exact ? 'item_watch' : 'item_search', category: 'searches', id: row.id, saved_at: row.created_at, row })),
  ];
}

// ---------- how each is shown ----------

async function postRows(keys, user) {
  const { readablePosts } = require('../pulse/readAccess');
  const { enrichFeedPosts } = require('../feedService');
  const { SAFE_CREATOR_SELECT } = require('../../serializers/identitySerializers');
  const posts = await readIn(keys.map((key) => key.id), (some) => supabaseAdmin.from('Post')
    .select(`*, creator:user_id (${SAFE_CREATOR_SELECT}), home:home_id (id, address, city)`).in('id', some), 'posts');
  const open = (await readablePosts(posts, user.id)).filter((post) => !post.archived_at);
  const shown = new Map((await enrichFeedPosts(open, user.id)).map((post) => [post.id, post]));
  return (key) => {
    const post = shown.get(key.id);
    if (!post) return null;
    const words = clip(post.title || post.content, 140);
    const author = post.creator?.displayName || post.creator?.display_name || post.creator?.name || null;
    return {
      title: words || 'A post',
      subtitle: joined(author, post.title ? clip(post.content, 90) : null),
      image_url: post.media_thumbnails?.[0] || post.media_urls?.[0] || null,
      link: `/app/feed/post/${post.id}`,
    };
  };
}

async function planRows(keys, user) {
  const planService = require('../plans/planService');
  const { loadViewer } = require('../plans/planViewer');
  // This list draws any plan as one line, so nothing newer has to be kept from it.
  const viewer = await loadViewer({ ...user, plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true });
  const plans = await readIn(keys.map((key) => key.id), async (some) => ({ data: await planService.loadPlanRows(some) }), 'plans');
  const open = (await Promise.all(plans.map(async (plan) => (
    planService.isVisibleTo(plan, viewer, { involved: await planService.isInvolved(plan, viewer) }) ? plan : null)))).filter(Boolean);
  const ctx = await planService.loadCardContext(open, viewer);
  const cards = new Map(open.map((plan) => [plan.post_id, planService.buildCard(plan, viewer, ctx)]));
  return (key) => {
    const card = cards.get(key.id);
    if (!card) return null;
    const day = card.starts_at && new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: card.timezone })
      .format(new Date(card.starts_at));
    const over = card.state === 'cancelled' ? 'Cancelled' : card.state === 'ended' || (card.ends_at && Date.parse(card.ends_at) < Date.now()) ? 'Ended' : null;
    return {
      title: card.title || 'A plan',
      subtitle: joined(day, card.area?.label),
      status: over,
      image_url: null,
      link: `/app/plans/${card.id}`,
    };
  };
}

const TASK_STATUS = { assigned: 'Taken', in_progress: 'Taken', completed: 'Done', cancelled: 'Cancelled', expired: 'Ended' };
const IMAGE = /\.(jpe?g|png|webp|gif|heic|avif)(\?|$)/i;

async function taskRows(keys, user, blocked) {
  const { loadTaskPosterFields } = require('../../utils/listingCreatorIdentity');
  const columns = 'id, title, price, pay_type, category, status, user_id, created_by, attachments';
  const tasks = (await readIn(keys.map((key) => key.id), (some) => releasedGigs(columns).in('id', some), 'tasks'))
    .filter((task) => !blocked.has(String(task.user_id)) && !blocked.has(String(task.created_by)));
  const poster = await loadTaskPosterFields(tasks);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return (key) => {
    const task = byId.get(key.id);
    if (!task) return null;
    const price = dollars(task.price);
    return {
      title: clip(task.title, 140) || 'A task',
      subtitle: joined(price ? `${price}${task.pay_type === 'hourly' ? '/hr' : ''}` : 'Open to offers', task.category, poster(task).poster_display_name),
      status: TASK_STATUS[task.status] || null,
      image_url: (Array.isArray(task.attachments) ? task.attachments : []).find((url) => typeof url === 'string' && IMAGE.test(url)) || null,
      link: `/app/gigs/${task.id}`,
    };
  };
}

const ITEM_STATUS = { sold: 'Sold', pending_pickup: 'Sale pending' };
// Something a business sells that it will have again.
const SOLD_OUT = 'Sold out';

async function itemRows(keys, user, blocked) {
  const items = (await readIn(keys.map((key) => key.id), (some) => supabaseAdmin.from('Listing')
    .select('id, title, price, is_free, is_wanted, budget_max, condition, category, status, media_urls, media_types, location_name, user_id').in('id', some), 'items'))
    .filter((item) => !blocked.has(String(item.user_id)) && (['active', 'sold', 'pending_pickup'].includes(item.status) || item.user_id === user.id));
  const byId = new Map(items.map((item) => [item.id, item]));
  return (key) => {
    const item = byId.get(key.id);
    if (!item) return null;
    const at = (item.media_urls || []).findIndex((_, i) => !item.media_types?.[i] || String(item.media_types[i]).startsWith('image'));
    return {
      title: clip(item.title, 140) || 'An item',
      subtitle: joined(item.is_wanted ? wantedText(item) : item.is_free ? 'Free' : dollars(item.price), inWords(item.condition)),
      status: ITEM_STATUS[item.status] || null,
      image_url: at >= 0 ? item.media_urls[at] : null,
      link: `/app/marketplace/${item.id}`,
    };
  };
}

const PRODUCT_WORD = {
  product: 'Product', service: 'Service', menu_item: 'Menu item', class: 'Class', rental: 'Rental', membership: 'Membership',
  donation: 'Donation', event: 'Event',
};

/** What its business's page shows of it, and the way back to it there. */
async function productRows(keys, user, blocked) {
  const { priceText } = require('../storefrontItems');
  const { inStock } = require('../businessCommerce/storefront');
  const items = (await readIn(keys.map((key) => key.id), (some) => supabaseAdmin.from('BusinessCatalogItem')
    .select('id, business_user_id, name, kind, price_cents, price_max_cents, price_unit, image_url, in_stock, track_inventory, stock_quantity')
    .eq('status', 'active').in('id', some), 'products')).filter((item) => !blocked.has(String(item.business_user_id)));
  const businesses = items.map((item) => item.business_user_id);
  const [pages, users] = await Promise.all([
    publishedUsernames(businesses),
    readIn(businesses, (some) => supabaseAdmin.from('User').select('id, name').in('id', some), 'businesses'),
  ]);
  const nameOf = new Map(users.map((row) => [row.id, row.name]));
  const byId = new Map(items.map((item) => [item.id, item]));
  return (key) => {
    const item = byId.get(key.id);
    const username = item && pages.get(item.business_user_id);
    if (!username) return null;
    return {
      title: clip(item.name, 140) || 'Something they sell',
      subtitle: joined(priceText(item), nameOf.get(item.business_user_id) || username),
      status: inStock(item) ? null : SOLD_OUT,
      image_url: item.image_url || null,
      label: PRODUCT_WORD[item.kind],
      username,
      business_id: item.business_user_id,
      link: `/b/${encodeURIComponent(username)}?item=${item.id}`,
    };
  };
}

async function businessRows(keys, user, blocked) {
  const ids = keys.map((key) => key.id);
  const [users, profiles] = await Promise.all([
    readIn(ids, (some) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url, city, state').eq('account_type', 'business').in('id', some), 'businesses'),
    readIn(ids, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, categories, is_published').in('business_user_id', some), 'business pages'),
  ]);
  const userOf = new Map(users.map((row) => [row.id, row]));
  const profileOf = new Map(profiles.map((row) => [row.business_user_id, row]));
  return (key) => {
    const business = userOf.get(key.id);
    const profile = profileOf.get(key.id);
    if (!business || !profile?.is_published || blocked.has(String(key.id))) return null;
    return {
      title: clip(business.name || business.username, 140) || 'A business',
      subtitle: joined(key.row.followed ? 'Following' : null, inWords(profile.categories?.[0]), [business.city, business.state].filter(Boolean).join(', ')),
      image_url: business.profile_picture_url || null,
      username: business.username || null,
      link: business.username ? `/b/${business.username}` : null,
    };
  };
}

const dayOf = (at) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' }).format(new Date(at));

/** The usernames of the businesses among these whose page is open. */
async function publishedUsernames(ids) {
  const [users, profiles] = await Promise.all([
    readIn(ids, (some) => supabaseAdmin.from('User').select('id, username').eq('account_type', 'business').in('id', some), 'businesses'),
    readIn(ids, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id').eq('is_published', true).in('business_user_id', some), 'business pages'),
  ]);
  const open = new Set(profiles.map((row) => row.business_user_id));
  return new Map(users.filter((row) => row.username && open.has(row.id)).map((row) => [row.id, row.username]));
}

async function offerRows(keys) {
  const coupons = require('../coupons/savedCoupons');
  const offers = new Map((await readIn(keys.filter((key) => !key.row.campaign_id).map((key) => key.row.offer_id), (some) => supabaseAdmin.from('EarnOffer')
    .select('id, business_name, offer_title, offer_code, status, expires_at, merchant_id').in('id', some), 'offers')).map((offer) => [offer.id, offer]));
  // An offer with no page of its own opens its business's.
  const pages = await publishedUsernames([...offers.values()].map((offer) => offer.merchant_id));
  const views = new Map(await Promise.all(keys.filter((key) => key.row.campaign_id).map(async (key) => {
    const view = await coupons.viewOf(key.row);
    if (view?.code) await coupons.keepCode(key.row);
    return [key.id, view];
  })));
  return (key) => {
    if (key.row.campaign_id) {
      const view = views.get(key.id);
      return view && {
        title: view.headline || view.label,
        subtitle: joined(view.business.name, view.status === 'ready' ? view.status_text : null, view.code ? `Code ${view.code}` : null,
          key.row.home_id ? 'Shared with your household' : null),
        status: view.status === 'ready' ? null : view.status_text,
        image_url: view.business.logo_url || null,
        delivery_id: view.delivery_id,
        link: `/app/mailbox/home/offers/${view.delivery_id}`,
      };
    }
    const offer = offers.get(key.row.offer_id);
    if (!offer) return null;
    const ended = (offer.expires_at && Date.parse(offer.expires_at) <= Date.now()) || !['active', null].includes(offer.status);
    return {
      title: offer.offer_title,
      subtitle: joined(offer.business_name, !ended && offer.offer_code ? `Code ${offer.offer_code}` : null,
        !ended && offer.expires_at ? `Ends ${dayOf(offer.expires_at)}` : null),
      status: ended ? 'Ended' : null,
      image_url: null,
      ...(pages.has(offer.merchant_id) ? { business_id: offer.merchant_id, link: `/b/${pages.get(offer.merchant_id)}` } : { link: null }),
    };
  };
}

async function guideRows(keys, user) {
  const decks = new Map((await require('../pulse/deck').savedDecks(keys.filter((key) => key.kind === 'steps').map((key) => key.row), user.id))
    .map((deck) => [deck.first_moment_id, deck]));
  return (key) => {
    if (key.kind === 'steps') {
      const deck = decks.get(key.row.post_id);
      if (!deck) return null;
      const count = deck.steps.length;
      return {
        title: clip(deck.steps.map((step) => step.caption).find(Boolean), 140) || 'Saved steps',
        subtitle: count === 1 ? '1 step' : `${count} steps`, image_url: null, link: '/app/field-guide',
      };
    }
    return { title: key.row.value?.name || 'A field card', subtitle: key.row.value?.scientific || null, image_url: null, link: '/app/field-guide' };
  };
}

const PLACE_WORD = { home: 'Home', work: 'Work' };
const placeRows = async () => (key) => ({
  title: clip(key.row.label, 140),
  subtitle: joined(PLACE_WORD[key.row.place_type], [key.row.city, key.row.state].filter(Boolean).join(', ')),
  image_url: null,
  latitude: key.row.latitude,
  longitude: key.row.longitude,
  link: `/app/place?savedPlace=${key.id}`,
});

const searchLink = (path, words) => {
  const params = new URLSearchParams(Object.entries(words).filter(([, value]) => value)).toString();
  return params ? `${path}?${params}` : path;
};

/** `resting`: whether "Pause all" is on, null when that couldn't be read: then the date alone, and no word that it is watching. */
function watchLine(row, ends, off, resting) {
  if (watchIsOver(row)) return 'Not watching any more';
  if (!row.notify_new_matches) return off;
  if (resting) return 'Paused with everything else';
  return `${resting === null ? 'Set' : 'Watching'} until ${ends.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' })}`;
}

const searchRows = async (keys) => {
  const watched = keys.filter((key) => key.kind === 'item_watch').map((key) => key.row.filters.exact.shop);
  const names = new Map((await readByIds(watched, (ids) => supabaseAdmin.from('User').select('id, username').in('id', ids))).map((shop) => [shop.id, shop.username]));
  // "Pause all" rests every shop watch; ordinary searches don't know it (marketplace/watchDesk.js).
  const owner = keys.find((key) => watchEnds(key.row))?.row.user_id;
  // Only words: when it can't be read, the list still opens, and says neither.
  const resting = owner ? await isPaused(owner).catch(() => null) : false;
  return (key) => searchRow(key, names, resting);
};

function searchRow(key, names, resting) {
  const { row } = key;
  if (key.kind === 'task_search') {
    if (directoryOnlyTaskSearch(row)) return null;
    const range = row.min_price != null && row.max_price != null ? `${dollars(row.min_price) || '$0'} to ${dollars(row.max_price)}`
      : row.min_price != null ? `${dollars(row.min_price) || '$0'} and up` : row.max_price != null ? `Up to ${dollars(row.max_price)}` : null;
    return {
      title: clip(row.name || row.search || row.category, 140) || 'Tasks near you',
      subtitle: joined(row.search && row.name ? `“${clip(row.search, 40)}”` : null, row.name || row.search ? row.category : null, range,
        `Within ${Number(row.radius_miles)} mi`, row.notify ? 'Alerts on' : 'Alerts off'),
      image_url: null, query: row.search || '', link: searchLink('/app/gigs', {
        search: row.search, category: row.category, min_price: row.min_price, max_price: row.max_price, within: row.radius_miles,
      }),
    };
  }
  const { name, details } = searchWords(row);
  const filters = row.filters || {};
  // Without a distance (saved before there was one) it tells of nothing.
  const within = row.radius_miles == null ? null : Number(row.radius_miles);
  const ends = watchEnds(row);
  if (key.kind === 'item_watch') {
    const { shop, item } = filters.exact;
    return {
      title: clip(name, 140), subtitle: joined(...details.map((detail) => clip(detail, 60)), watchLine(row, ends, 'Paused', resting)),
      image_url: null, business_id: shop, item_id: item, link: itemLink(names.get(shop), item),
    };
  }
  if (ends) {
    return {
      title: clip(name, 140) || 'Items for sale',
      subtitle: joined(...details.map((detail) => clip(detail, 60)), within ? `Within ${within} mi` : null,
        watchLine(row, ends, 'Alerts off', resting)),
      image_url: null, query: row.query || '', filters: within ? { radius_miles: within } : {},
      link: searchLink('/app/discover', { scope: 'items', q: row.query }),
    };
  }
  return {
    title: clip(name, 140) || 'Items for sale',
    subtitle: joined(...details.map((detail) => clip(detail, 60)), within ? `Within ${within} mi` : null,
      within && row.notify_new_matches ? 'Alerts on' : 'Alerts off'),
    image_url: null, query: row.query || '', filters: { ...filters, ...(within ? { radius_miles: within } : {}) },
    link: searchLink('/app/marketplace', {
      search: row.query, category: filters.category, layer: filters.layer, free: filters.is_free ? '1' : null, wanted: filters.is_wanted ? '1' : null,
      min_price: filters.min_price, max_price: filters.max_price, within,
    }),
  };
}

const DRAW = { posts: postRows, plans: planRows, tasks: taskRows, items: itemRows, products: productRows, businesses: businessRows, offers: offerRows, places: placeRows, guide: guideRows, searches: searchRows };

// A coupon is the household's, and money: it is used or it ends, and nobody takes it off for the others.
const removable = (key) => !(key.kind === 'offer' && (key.row.campaign_id || key.row.status !== 'pending'));

async function draw(keys, user) {
  const blocked = new Set([...await blockService.blockedUserIds(user.id)].map(String));
  const groups = new Map();
  for (const key of keys) groups.set(key.category, [...(groups.get(key.category) || []), key]);
  const drawn = new Map(await Promise.all([...groups].map(async ([category, some]) => [category, await DRAW[category](some, user, blocked)])));
  return keys.map((key) => {
    const row = drawn.get(key.category)(key);
    return {
      key: `${key.kind}:${key.id}`,
      kind: key.kind,
      id: key.id,
      category: key.category,
      saved_at: key.saved_at,
      label: row?.label || WORD[key.kind],
      available: Boolean(row),
      // Over: sold, cancelled, ended or used. What is only on its way there ("Sale pending"), or comes back, isn't.
      over: Boolean(row?.status) && ![ITEM_STATUS.pending_pickup, SOLD_OUT].includes(row.status),
      title: row ? row.title : GONE[key.kind],
      subtitle: row?.subtitle || null,
      status: row?.status || null,
      image_url: row?.image_url || null,
      link: row?.link || null,
      removable: removable(key),
      ...(row?.username ? { username: row.username } : {}),
      ...(key.kind === 'business' && key.row.followed ? { following: true } : {}),
      ...(row?.delivery_id ? { delivery_id: row.delivery_id } : {}),
      ...(row?.business_id ? { business_id: row.business_id } : {}),
      ...(row?.item_id ? { item_id: row.item_id } : {}),
      ...(row?.query !== undefined ? { query: row.query } : {}),
      ...(row?.filters ? { filters: row.filters } : {}),
      ...(row?.latitude !== undefined ? { latitude: row.latitude, longitude: row.longitude } : {}),
    };
  });
}

const SEARCHED = 1000;
const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const newestFirst = (a, b) => micros(b.saved_at) - micros(a.saved_at) || (a.key < b.key ? -1 : 1);

/**
 * `cursor`: the last row's `saved_at` and key, so a save or a removal between two pages neither repeats nor skips one.
 * `q`: only what has every one of these words on its row. The words are the things' own and change, so rows are drawn
 * to be looked through, newest first, a hundred at a time and at most SEARCHED in one answer; the cursor goes on.
 */
async function list(user, { category = null, cursor = null, limit = PAGE, q = null } = {}) {
  if (category && !CATEGORIES.some((known) => known.key === category)) throw fail(400, 'UNKNOWN_CATEGORY', "That isn't a category of Saved.");
  const all = (await Promise.all([
    postKeys(user.id), taskKeys(user.id), itemKeys(user.id), productKeys(user.id), placeAndBusinessKeys(user.id), offerKeys(user), guideKeys(user.id), searchKeys(user.id),
  ])).flat().map((key) => ({ ...key, key: `${key.kind}:${key.id}` })).sort(newestFirst);
  const counts = new Map();
  for (const key of all) counts.set(key.category, (counts.get(key.category) || 0) + 1);
  const mine = category ? all.filter((key) => key.category === category) : all;
  let from = 0;
  if (cursor) {
    const [at, ...rest] = String(cursor).split('|');
    if (!Number.isFinite(Date.parse(at)) || !rest.length) throw fail(400, 'BAD_CURSOR', 'Open Saved again to see the rest.');
    const last = { saved_at: at, key: rest.join('|') };
    from = mine.findIndex((key) => newestFirst(last, key) < 0 && key.key !== last.key);
    if (from < 0) from = mine.length;
  }
  const words = plain(q).split(' ').filter(Boolean);
  let items = [];
  let read = from;
  if (words.length) {
    while (read < mine.length && read - from < SEARCHED && items.length < limit) {
      const drawn = await draw(mine.slice(read, read + 100), user);
      for (const item of drawn) {
        if (items.length === limit) break;
        read += 1;
        const row = plain(`${item.title} ${item.subtitle || ''} ${item.label} ${item.status || ''}`);
        if (item.available && words.every((word) => row.includes(word))) items.push(item);
      }
    }
  } else {
    items = await draw(mine.slice(from, from + limit), user);
    read = from + items.length;
  }
  const last = mine[read - 1];
  return {
    items,
    next_cursor: read < mine.length ? `${last.saved_at}|${last.key}` : null,
    total: all.length,
    categories: CATEGORIES.filter((known) => counts.has(known.key)).map((known) => ({ ...known, count: counts.get(known.key) })),
  };
}

// ---------- taking one off, and saving a plan ----------

const OWN = {
  post: ['PostSave', 'post_id'], plan: ['PostSave', 'post_id'], task: ['GigSave', 'gig_id'], place: ['SavedPlace', 'id'],
  product: ['BusinessCatalogItemSave', 'item_id'],
  steps: ['PostAnswer', 'id'], card: ['PostAnswer', 'id'], offer: ['OfferRedemption', 'id'],
  task_search: ['GigSavedSearch', 'id'], item_search: ['SavedSearch', 'id'], item_watch: ['SavedSearch', 'id'],
};

/** Takes one thing off a person's Saved, whether or not they can still open it. Answers what undoes it. */
async function remove(user, kind, id) {
  if (!UUID.test(id) || !(kind in OWN || kind === 'item' || kind === 'business')) throw fail(404, 'NOT_FOUND', "That isn't in your Saved.");
  const taken = [];
  const take = async (table, narrow) => {
    const { data, error } = await narrow(supabaseAdmin.from(table).delete().eq('user_id', user.id)).select('*');
    if (error) throw new Error(`Failed to take ${kind} off Saved: ${error.message}`);
    taken.push(...(data || []).map((row) => ({ table, row })));
  };
  if (kind === 'item') {
    const { data, error } = await supabaseAdmin.from('ListingSave').select('*').eq('user_id', user.id).eq('listing_id', id).maybeSingle();
    if (error) throw new Error(`Failed to read the save: ${error.message}`);
    await setListingSaved(id, user.id, false);
    if (data) taken.push({ table: 'ListingSave', row: data });
  } else if (kind === 'business') {
    await take('BusinessFollow', (query) => query.eq('business_user_id', id));
    await take('SavedPlace', (query) => query.eq('source_id', id));
  } else {
    const [table, column] = OWN[kind];
    await take(table, (query) => {
      const own = query.eq(column, id);
      if (table === 'OfferRedemption') return own.is('campaign_id', null).eq('redemption_type', 'save').eq('status', 'pending');
      return table === 'PostAnswer' ? own.eq('kind', 'collect') : own;
    });
    // The line of a deleted post goes by the save's own id (postKeys).
    if (kind === 'post' && !taken.length) await take('PostSave', (query) => query.eq('id', id).is('post_id', null));
  }
  if (taken.some(({ table }) => table === 'SavedPlace')) placesChanged(user.id);
  // Removing an unavailable Task is final. A failed lookup must not undo the removal.
  if (kind === 'task' && taken.length) {
    const { data, error } = await releasedGig(id, 'id');
    if (error || !data) return { removed: true, undo: null };
  }
  return { removed: true, undo: undoToken(user.id, taken) };
}

/** A saved address decides what Today shows. */
function placesChanged(userId) {
  try {
    require('../context/providerOrchestrator').clearHubTodayCache(userId);
  } catch (err) {
    logger.warn('saved.today_not_cleared', { userId, error: err.message });
  }
}

/** Whether this person saved this plan. */
async function planSaved(userId, planId) {
  const { data, error } = await supabaseAdmin.from('PostSave').select('id').eq('user_id', userId).eq('post_id', planId).maybeSingle();
  if (error) throw new Error(`Failed to read the save: ${error.message}`);
  return Boolean(data);
}

/** Saves a plan this person can see. A plan's own page decides who that is: an invited guest can't read its post. */
async function savePlan(user, planId) {
  const { loadViewer } = require('../plans/planViewer');
  const { body } = await require('../plans/planService').getForViewer(planId,
    await loadViewer({ ...user, plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true }));
  if (!body) throw fail(404, 'NOT_FOUND', "This plan isn't available.");
  const { error } = await supabaseAdmin.from('PostSave')
    .upsert({ post_id: planId, user_id: user.id }, { onConflict: 'post_id,user_id', ignoreDuplicates: true });
  if (error) throw new Error(`Failed to save the plan: ${error.message}`);
  return { saved: true };
}

module.exports = { CATEGORIES, PAGE, list, remove, planSaved, savePlan, placesChanged };
