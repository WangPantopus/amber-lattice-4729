'use strict';

/**
 * Everything in Pantopus a chat can carry, one entry per kind. A message keeps only the kind and the id; `read` works
 * out what each viewer sees, with the same rules as the thing's own screen, so sending never shows anyone more.
 *
 * An entry:
 *  - `label`, `plural`, `noun`, `icon`, `action`: how the card names it, the heading over several, "a plan" in a sentence, the
 *    icon every app draws for it, and what its button says;
 *  - `also`: other names some of this kind go by, each { label, plural, noun }. `read` gives such a one its `label`;
 *  - `on()`: whether it exists here at all (launch-cut features stay behind their flags);
 *  - `read(ids, viewer)`: Map id → { title, detail, note, tone, image_url, starts_at, href } for the ones this viewer
 *    may open now. Leave the rest out: they read as "isn't available". `href` is the web path, which both apps open too;
 *  - `mine(viewer, typed, otherId, toInvite)`: ids of the viewer's own, newest first, for the search in the + menu. `typed`:
 *    the words to find, in any order (utils/typedWords.js), or null; `otherId`: the other person in a one-to-one chat.
 *    Left out: a thing sent only from its own screen;
 *  - `anyChat`: may go to someone the sender isn't connected to, as tasks and listings always could;
 *  - `act({ id, action, viewer })`: carries out a button its card gave this viewer;
 *  - `ownLink`: the address is this viewer's own way in, so the message's words carry no link;
 *  - `linkId(segments, query)`: the id in a Pantopus address of this kind (links.js).
 *
 * Not here on purpose, because one person's word must not hand it to another: access codes and guest passes, home
 * documents and records, someone's mail, wallet and payouts, identity checks, household bills, tasks and calendars.
 * An order or a booking opens only for its two sides, so it can be sent to the business it is with and nobody else.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { smallOnes } = require('../marketplace/listingPhotos');
const { loadChatPeople } = require('../chatPeople');
const { onlyReleasedGigs, openToAll, withoutRequests } = require('../gigSides');
const needNow = require('../needNow');
const { holdingWords, holdsWord, namesHold } = require('../../utils/typedWords');
const { ilikeContains, quoteFilterValue } = require('../../utils/escapeIlike');
const { wantedText } = require('../../utils/wantedBudget');
const { UUID, rowsBy, line, join, dollars, cents, picture } = require('./shape');

const LIMIT = 30;

const card = (fields) => ({ title: '', detail: null, note: null, tone: 'neutral', image_url: null, starts_at: null, ...fields });
const nameOf = (people, id) => people.get(String(id))?.displayName || people.get(String(id))?.name || null;
const uuidAt = (segment) => (UUID.test(segment || '') ? segment.toLowerCase() : null);

/** Ids of a page of rows; a failed read is an error, never "none". */
async function idsOf(query, key = 'id') {
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((row) => String(row[key]));
}

const POST_KIND_LABELS = { ask: 'Question', event: 'Event', lost_found: 'Lost & found', recommendation: 'Recommendation', safety_alert: 'Safety', deal: 'Deal' };

const post = {
  kind: 'post', label: 'Pulse post', plural: 'Posts', noun: 'a post', icon: 'message', action: 'Read it',
  async read(ids, viewer) {
    const { readablePosts, POST_READ_SELECT } = require('../pulse/readAccess');
    const { isPenNameRow } = require('../penName/owner');
    const rows = await rowsBy('Post', `${POST_READ_SELECT}, title, content, post_type, media_urls, media_types, event_date`, ids);
    const open = await readablePosts([...rows.values()].filter((row) => !row.is_story && row.post_metadata?.plan !== true), viewer.id);
    const people = await loadChatPeople(open.filter((row) => !isPenNameRow(row) && row.identity_context_type !== 'persona').map((row) => row.user_id));
    return new Map(open.map((row) => {
      const words = line(row.content, 140);
      const photo = (row.media_urls || []).find((_, i) => String(row.media_types?.[i] || 'image').startsWith('image'));
      return [String(row.id), card({
        title: row.title ? line(row.title, 90) : words || 'A post',
        // The author isn't always the sender; on someone's own post their name says nothing.
        detail: join(String(row.user_id) !== viewer.id && nameOf(people, row.user_id) && `By ${nameOf(people, row.user_id)}`,
          row.title ? words : POST_KIND_LABELS[row.post_type]) || null,
        note: row.archived_at ? 'No longer in Pulse' : null,
        image_url: picture(photo),
        starts_at: row.event_date || null,
        href: `/posts/${row.id}`,
      })];
    }));
  },
  async mine(viewer, typed) {
    let query = supabaseAdmin.from('Post').select('id').eq('user_id', viewer.id).eq('is_story', false).is('archived_at', null)
      .is('post_metadata->plan', null).order('created_at', { ascending: false }).limit(LIMIT);
    if (typed) query = holdingWords(query, typed, ['title', 'content']);
    return idsOf(query);
  },
  linkId: ([first, id]) => (['posts', 'post'].includes(first) ? uuidAt(id) : null),
};

const moment = {
  kind: 'moment', label: 'Moment', plural: 'Moments', noun: 'a Moment', icon: 'moment', action: 'Watch',
  async read(ids, viewer) {
    const store = require('../moments/momentStore');
    const rows = await store.openMoments(ids, viewer.id);
    const shown = await store.serializeMoments(rows, viewer.id);
    return new Map(shown.map((one) => [String(one.id), card({
      title: one.author?.name ? `${one.author.name}'s Moment` : 'A Moment',
      detail: line(one.text || one.caption || one.place_label, 100) || null,
      image_url: picture(one.thumb_url),
      href: `/app/moments/${one.id}`,
    })]));
  },
  async mine(viewer, typed) {
    if (typed) return [];
    return (await require('../moments/momentStore').ownMoments(viewer.id)).slice(0, LIMIT).map((one) => String(one.id));
  },
  linkId: (segments) => {
    const at = segments.findIndex((part) => part === 'moments' || part === 'moment');
    return at === 0 || (at === 1 && segments[0] === 'app') ? uuidAt(segments[at + 1]) : null;
  },
};

/** What a plan's card says about its room, for someone reading it. */
function planNote(plan) {
  if (plan.state === 'cancelled') return { note: 'Cancelled', tone: 'warn' };
  if (plan.state === 'ended') return { note: 'This plan has ended', tone: 'neutral' };
  if (plan.viewer?.role === 'host') return { note: plan.going_count ? `${plan.going_count} going` : 'Nobody yet', tone: 'neutral' };
  if (plan.viewer?.role === 'guest') return { note: "You're in", tone: 'good' };
  if (plan.is_full) return { note: 'Full', tone: 'warn' };
  return { note: plan.spots_left === 1 ? '1 spot left' : `${plan.spots_left} spots left`, tone: 'good' };
}

/** Someone invited to a plan answers on its card; anyone else opens the plan to ask. */
function planAnswers(plan) {
  if (!['upcoming', 'live'].includes(plan.state) || !['pending', 'maybe'].includes(plan.my_invite?.status) || plan.viewer?.role !== 'none') return [];
  // One with a price, or still picking its date, is answered on the plan itself.
  if (plan.price || plan.dates) return [];
  return [{ id: 'join', label: "I'm in", style: 'primary' }, { id: 'decline', label: "Can't make it", style: 'plain' }];
}

const plan = {
  kind: 'plan', label: 'Plan', plural: 'Plans', noun: 'a plan', icon: 'calendar', action: 'See the plan',
  async read(ids, viewer) {
    const plans = require('../plans/planService');
    const reader = await viewer.plans();
    const rows = await plans.loadPlanRows(ids);
    const shown = [];
    for (const row of rows) {
      // eslint-disable-next-line no-await-in-loop -- a handful of plans at most in one page of a chat
      if (plans.isVisibleTo(row, reader, { involved: await plans.isInvolved(row, reader) })) shown.push(row);
    }
    if (!shown.length) return new Map();
    const context = await plans.loadCardContext(shown, reader);
    return new Map(shown.map((row) => {
      const one = plans.buildCard(row, reader, context);
      return [String(one.id), card({
        title: line(one.title, 90),
        detail: join(one.host?.display_name && `Hosted by ${one.host.display_name}`, one.area?.label) || null,
        ...planNote(one),
        starts_at: one.starts_at,
        href: `/plans/${one.id}`,
        actions: planAnswers(one),
        ...(planAnswers(one).length ? { label: 'Plan invitation' } : {}),
      })];
    }));
  },
  /** The plan's own answers to an invitation, with its own limits and notices. */
  async act({ id, action, viewer }) {
    if (action === 'join') await require('../plans/planActions').askToJoin(await viewer.user(), id, {});
    else if (action === 'decline') await require('../plans/planInvites').declineInvite(await viewer.user(), id);
  },
  async mine(viewer, typed, otherId, toInvite) {
    const { hosting, going, asked } = await require('../plans/planService').listMine(await viewer.plans());
    return (toInvite ? hosting : [...hosting, ...going, ...asked]).filter((one) => !typed || typed.every((word) => holdsWord([one.title], word)))
      .slice(0, LIMIT).map((one) => String(one.id));
  },
  linkId: ([first, id]) => (['plans', 'plan', 'plan-link'].includes(first) ? uuidAt(id) : null),
};

/** Published businesses by account id, with the name and logo their page shows. */
async function businessesBy(ids, viewer) {
  const [profiles, accounts, blocked] = await Promise.all([
    rowsBy('BusinessProfile', 'business_user_id, categories, description, is_published', ids, 'business_user_id', (q) => q.eq('is_published', true)),
    rowsBy('User', 'id, username, name, profile_picture_url, city, state, account_type', ids),
    viewer.blocked(),
  ]);
  const open = new Map();
  for (const [id, profile] of profiles) {
    const account = accounts.get(id);
    if (account?.username && !blocked.has(id)) open.set(id, { ...profile, ...account });
  }
  return open;
}

const words = (slug) => String(slug || '').replace(/_/g, ' ').replace(/^./, (first) => first.toUpperCase());

const business = {
  kind: 'business', label: 'Business', plural: 'Businesses', noun: 'a business', icon: 'store', action: 'See the business',
  async read(ids, viewer) {
    const open = await businessesBy(ids, viewer);
    return new Map([...open].map(([id, one]) => [id, card({
      title: line(one.name, 90),
      detail: join(words((one.categories || [])[0]), one.city) || line(one.description, 100) || null,
      image_url: picture(one.profile_picture_url),
      href: `/b/${encodeURIComponent(one.username)}`,
    })]));
  },
  /** The ones they run or follow; typing looks through every published business. */
  async mine(viewer, typed) {
    if (typed) {
      return idsOf(holdingWords(supabaseAdmin.from('BusinessProfile').select('business_user_id, account:business_user_id!inner(name)')
        .eq('is_published', true), typed, ['name'], 'account').limit(LIMIT), 'business_user_id');
    }
    const [team, followed] = await Promise.all([
      idsOf(supabaseAdmin.from('BusinessTeam').select('business_user_id').eq('user_id', viewer.id).eq('is_active', true).limit(LIMIT), 'business_user_id'),
      idsOf(supabaseAdmin.from('BusinessFollow').select('business_user_id').eq('user_id', viewer.id).order('created_at', { ascending: false }).limit(LIMIT), 'business_user_id'),
    ]);
    return [...new Set([...team, ...followed])];
  },
  /** `/b/<username>`: resolved to the account by links.js. */
  linkName: ([first, name, more], query) => (first === 'b' && name && !more && !query.get('item') ? name : null),
};

/** What an item costs, as its page writes it. */
function itemPrice(item) {
  const from = cents(item.price_cents);
  if (!from) return null;
  const to = cents(item.price_max_cents);
  return to && to !== from ? `${from} to ${to}` : from;
}

const catalogItem = {
  kind: 'catalog_item', label: 'Item', plural: 'Items', noun: 'an item from a business', icon: 'tag', action: 'See it',
  async read(ids, viewer) {
    const items = await rowsBy('BusinessCatalogItem', 'id, business_user_id, name, description, kind, price_cents, price_max_cents, image_url, status, track_inventory, in_stock', ids, 'id', (q) => q.eq('status', 'active'));
    const owners = await businessesBy([...items.values()].map((item) => item.business_user_id), viewer);
    const open = new Map();
    for (const [id, item] of items) {
      const owner = owners.get(String(item.business_user_id));
      if (!owner) continue;
      open.set(id, card({
        title: line(item.name, 90),
        detail: join(owner.name, itemPrice(item)),
        ...(item.track_inventory && item.in_stock === false ? { note: 'Sold out', tone: 'warn' } : {}),
        image_url: picture(item.image_url),
        href: `/b/${encodeURIComponent(owner.username)}?item=${id}`,
      }));
    }
    return open;
  },
  async mine(viewer, typed) {
    const team = await idsOf(supabaseAdmin.from('BusinessTeam').select('business_user_id').eq('user_id', viewer.id).eq('is_active', true).limit(LIMIT), 'business_user_id');
    if (!team.length) return [];
    let query = supabaseAdmin.from('BusinessCatalogItem').select('id').in('business_user_id', team).eq('status', 'active')
      .order('created_at', { ascending: false }).limit(LIMIT);
    if (typed) query = holdingWords(query, typed, ['name']);
    return idsOf(query);
  },
  linkId: ([first], query) => (first === 'b' ? uuidAt(query.get('item')) : null),
};

const bookingPage = {
  kind: 'booking_page', label: 'Booking page', plural: 'Booking pages', noun: 'a booking page', icon: 'clock', action: 'Pick a time',
  async read(ids, viewer) {
    const [pages, blocked] = await Promise.all([
      rowsBy('BookingPage', 'id, owner_user_id, slug, title, tagline, avatar_url, is_live, is_paused, visibility', ids, 'id', (q) => q.eq('is_live', true)),
      viewer.blocked(),
    ]);
    return new Map([...pages].filter(([, page]) => !blocked.has(String(page.owner_user_id)))
      .map(([id, page]) => [id, card({
        title: line(page.title || 'Book a time', 90),
        detail: line(page.tagline, 100) || null,
        ...(page.is_paused ? { note: 'Not taking bookings right now', tone: 'warn' } : {}),
        image_url: picture(page.avatar_url),
        href: `/book/${encodeURIComponent(page.slug)}`,
      })]));
  },
  async mine(viewer, typed) {
    let query = supabaseAdmin.from('BookingPage').select('id').eq('owner_user_id', viewer.id).eq('is_live', true).limit(LIMIT);
    if (typed) query = holdingWords(query, typed, ['title']);
    return idsOf(query);
  },
  linkName: ([first, slug, more]) => (first === 'book' && slug && slug !== 'o' && !more ? slug : null),
};

const supportTrain = {
  kind: 'support_train', label: 'Support Train', plural: 'Support Trains', noun: 'a Support Train', icon: 'heart', action: 'See how to help',
  async read(ids, viewer) {
    const trains = await rowsBy('SupportTrain', 'id, organizer_user_id, recipient_user_id, status, story, activity:activity_id(title, summary, cover_media_url), slots:SupportTrainSlot(slot_date, capacity, filled_count, status)', ids);
    const blocked = await viewer.blocked();
    const today = new Date().toISOString().slice(0, 10);
    const open = new Map();
    for (const [id, train] of trains) {
      const part = [train.organizer_user_id, train.recipient_user_id].map(String).includes(viewer.id);
      if (!part && (!['published', 'active', 'completed'].includes(train.status) || blocked.has(String(train.organizer_user_id)))) continue;
      const days = (train.slots || []).filter((slot) => slot.slot_date >= today && slot.status === 'open' && slot.filled_count < slot.capacity).length;
      const ended = train.status === 'completed';
      open.set(id, card({
        title: line(train.activity?.title || 'Support Train', 90),
        detail: line(train.activity?.summary || train.story, 110) || null,
        note: ended ? 'Finished' : days ? `${days} ${days === 1 ? 'opening' : 'openings'} left` : 'Every day is covered',
        tone: !ended && days ? 'good' : 'neutral',
        image_url: picture(train.activity?.cover_media_url),
        href: `/support-trains/${id}`,
      }));
    }
    return open;
  },
  async mine(viewer, typed) {
    let query = supabaseAdmin.from('SupportTrain').select('id, activity:activity_id!inner(title)')
      .or(`organizer_user_id.eq.${viewer.id},recipient_user_id.eq.${viewer.id}`).in('status', ['published', 'active'])
      .order('created_at', { ascending: false }).limit(LIMIT);
    if (typed) query = holdingWords(query, typed, ['title'], 'activity');
    return idsOf(query);
  },
  linkId: ([first, id]) => (first === 'support-trains' ? uuidAt(id) : null),
};

const TASK_NOTES = { draft: 'Not posted yet', assigned: 'Taken', in_progress: 'Under way', completed: 'Done', cancelled: 'Cancelled' };

/** Of other people's tasks, the ids this person may open: what is open to all, and what was given or offered to them. */
async function tasksToRead(ids, viewerId) {
  const [all, theirs] = await Promise.all([rowsBy('Gig', 'id', ids, 'id', openToAll),
    rowsBy('Gig', 'id', ids, 'id', (query) => onlyReleasedGigs(query).or(`accepted_by.eq.${viewerId},preferred_helper_id.eq.${viewerId}`))]);
  return new Set([...all.keys(), ...theirs.keys()]);
}

const task = {
  kind: 'task', label: 'Task', plural: 'Tasks', noun: 'a task', icon: 'briefcase', action: 'See the task', anyChat: true,
  on: () => isLaunchFeatureEnabled('open_gigs'),
  async read(ids, viewer) {
    const [rows, blocked] = await Promise.all([
      rowsBy('Gig', 'id, user_id, accepted_by, title, category, price, status, deadline, engagement_mode', ids), viewer.blocked(),
    ]);
    const open = await tasksToRead([...rows.values()].filter((row) => String(row.user_id) !== viewer.id && !blocked.has(String(row.user_id))).map((row) => row.id), viewer.id);
    return new Map([...rows].filter(([id, row]) => String(row.user_id) === viewer.id || open.has(id)).map(([id, row]) => [id, card({
      title: line(row.title, 90),
      detail: join(words(row.category), Number(row.price) > 0 ? dollars(row.price) : null) || null,
      note: TASK_NOTES[needNow.isOver(row) ? 'cancelled' : row.status] || 'Open',
      tone: row.status === 'open' && !needNow.isOver(row) ? 'good' : 'neutral',
      href: `/gigs/${id}`,
    })]));
  },
  /** Their own; typing also looks through every open task, as the task picker did. */
  async mine(viewer, typed) {
    const own = withoutRequests(supabaseAdmin.from('Gig').select('id')).eq('user_id', viewer.id).neq('status', 'cancelled')
      .order('created_at', { ascending: false }).limit(LIMIT);
    if (!typed) return idsOf(own);
    const [mine, open] = await Promise.all([idsOf(holdingWords(own, typed, ['title'])), idsOf(holdingWords(openToAll(supabaseAdmin.from('Gig').select('id'))
      .eq('status', 'open').neq('user_id', viewer.id), typed, ['title']).order('created_at', { ascending: false }).limit(LIMIT))]);
    return [...mine, ...open];
  },
  linkId: (segments) => {
    const [first, id] = segments[0] === 'app' ? segments.slice(1) : segments;
    return ['gigs', 'gig'].includes(first) ? uuidAt(id) : null;
  },
};

const listing = {
  kind: 'listing', label: 'For sale', plural: 'For sale', noun: 'a listing', icon: 'bag', action: 'See the listing', anyChat: true,
  also: [{ label: 'Wanted', plural: 'Wanted', noun: 'a wanted post' }],
  on: () => isLaunchFeatureEnabled('marketplace'),
  async read(ids, viewer) {
    const [rows, blocked] = await Promise.all([
      rowsBy('Listing', 'id, user_id, title, price, is_free, is_wanted, budget_max, condition, status, taken_down_at, media_urls, media_thumbnails', ids), viewer.blocked(),
    ]);
    return new Map([...rows].filter(([, row]) => !blocked.has(String(row.user_id)) && ((row.status !== 'draft' && !row.taken_down_at) || String(row.user_id) === viewer.id))
      .map(([id, row]) => [id, card({
        ...(row.is_wanted ? { label: 'Wanted' } : {}),
        title: line(row.title, 90),
        detail: join(row.is_wanted ? wantedText(row) : row.is_free ? 'Free' : dollars(row.price), words(row.condition)) || null,
        ...(row.status === 'active' ? {} : { note: words(row.status), tone: 'warn' }),
        image_url: picture(smallOnes(row.media_urls, row.media_thumbnails)[0], row.media_urls?.[0]),
        href: `/listing/${id}`,
      })]));
  },
  /** Their own and the other person's; typing also looks through every listing, as the listing picker did. */
  async mine(viewer, typed, otherId) {
    const active = () => {
      const query = supabaseAdmin.from('Listing').select('id').eq('status', 'active').order('created_at', { ascending: false }).limit(LIMIT);
      // "wanted" is in a title, or it is what the card of something looked for says.
      return (typed || []).reduce((asked, word) => (word.length > 2 && 'wanted'.startsWith(word)
        ? asked.or(`is_wanted.eq.true,title.ilike.${ilikeContains(word)},title.wfts(english).${quoteFilterValue(word)}`)
        : holdingWords(asked, [word], ['title'])), query);
    };
    const lists = await Promise.all([idsOf(active().eq('user_id', viewer.id)), otherId ? idsOf(active().eq('user_id', otherId)) : [], typed ? idsOf(active()) : []]);
    return [...new Set(lists.flat())];
  },
  linkId: (segments) => {
    const [first, id] = segments[0] === 'app' ? segments.slice(1) : segments;
    return ['listing', 'listings', 'marketplace'].includes(first) ? uuidAt(id) : null;
  },
};

const person = {
  kind: 'person', label: 'Person', plural: 'People', noun: "someone's profile", icon: 'user', action: 'See the profile',
  async read(ids, viewer) {
    const [accounts, blocked] = await Promise.all([
      rowsBy('User', 'id, username, account_type, city, state, profile_visibility', ids, 'id', (q) => q.eq('account_type', 'individual')), viewer.blocked(),
    ]);
    // Who may open their profile, by the profile page's own rule: who can find them, who sees their profile, every kind of block.
    const { canAccessPublicUserProfile } = require('../../routes/users').profileReads;
    const open = (await Promise.all([...accounts.values()].filter((row) => row.username && !blocked.has(String(row.id)))
      .map(async (row) => (await canAccessPublicUserProfile(viewer.id, String(row.id), row.profile_visibility || 'public') ? row : null)))).filter(Boolean);
    const people = await loadChatPeople(open.map((row) => row.id));
    return new Map(open.map((row) => {
      const one = people.get(String(row.id));
      return [String(row.id), card({
        title: nameOf(people, row.id) || 'Someone on Pantopus',
        detail: one?.handle ? `@${one.handle}` : null,
        image_url: picture(one?.avatarUrl, one?.profile_picture_url),
        href: `/u/${encodeURIComponent(row.username)}`,
      })];
    }));
  },
  /** Themselves, then the people they are connected to; not the one they are talking to. */
  async mine(viewer, typed, otherId) {
    const { data, error } = await supabaseAdmin.from('Relationship').select('requester_id, addressee_id').eq('status', 'accepted')
      .or(`requester_id.eq.${viewer.id},addressee_id.eq.${viewer.id}`).limit(500);
    if (error) throw error;
    const ids = [viewer.id, ...(data || []).map((row) => (String(row.requester_id) === viewer.id ? row.addressee_id : row.requester_id))].map(String)
      .filter((id) => id !== String(otherId || ''));
    if (!typed) return ids.slice(0, LIMIT);
    const people = await loadChatPeople(ids);
    // Typed words come without their underscores (utils/typedWords.js), so the handle does too.
    const named = (id) => [nameOf(people, id), people.get(id)?.handle && `@${people.get(id).handle.replace(/_/g, '')}`];
    return ids.filter((id) => namesHold(named(id), typed.join(' '))).slice(0, LIMIT);
  },
  linkName: ([first, name, more]) => (first === 'u' && name && !more ? name : null),
};

const beacon = {
  kind: 'beacon', label: 'Beacon', plural: 'Beacons', noun: 'a Beacon', icon: 'broadcast', action: 'See the Beacon',
  on: () => isLaunchFeatureEnabled('beacon'),
  async read(ids, viewer) {
    const [rows, blocked] = await Promise.all([
      rowsBy('PublicPersona', 'id, user_id, handle, display_name, avatar_url, bio, status', ids, 'id', (q) => q.eq('status', 'active')), viewer.blocked(),
    ]);
    return new Map([...rows].filter(([, row]) => !blocked.has(String(row.user_id))).map(([id, row]) => [id, card({
      title: line(row.display_name, 90),
      detail: line(row.bio, 110) || `@${row.handle}`,
      image_url: picture(row.avatar_url),
      href: `/persona/${encodeURIComponent(row.handle)}`,
    })]));
  },
  async mine(viewer, typed) {
    let query = supabaseAdmin.from('PublicPersona').select('id').eq('user_id', viewer.id).eq('status', 'active').limit(LIMIT);
    if (typed) query = holdingWords(query, typed, ['display_name']);
    return idsOf(query);
  },
  linkName: ([first, handle, more]) => (first === 'persona' && handle && !more ? handle : null),
};

const story = {
  kind: 'story', label: 'Around you', plural: 'Around you', noun: 'a story', icon: 'newspaper', action: 'Read it',
  async read(ids) {
    const rows = await rowsBy('around_you_stories', 'id, headline, dek, hero_kind, hero_json, place_label, state_code, city_slug, slug, brief_status', ids);
    // As the Story Reader has it: with every source left out there is nothing to open.
    const sources = await require('../aroundYou/magazine').sourcesOf([...rows.keys()]);
    return new Map([...rows].filter(([id, row]) => row.brief_status === 'ready' && row.slug && sources.has(id)).map(([id, row]) => [id, card({
      title: line(row.headline, 110),
      detail: row.place_label || null,
      image_url: row.hero_kind === 'photo' ? picture(row.hero_json?.url, row.hero_json?.image_url) : null,
      href: `/news/${String(row.state_code).toLowerCase()}/${row.city_slug}/${row.slug}`,
    })]));
  },
  linkName: (segments) => (segments[0] === 'news' && segments.length === 4 ? segments.slice(1).join('/') : null),
};

const poll = {
  kind: 'time_poll', label: 'Find a time', plural: 'Find a time', noun: 'a time poll', icon: 'clock', action: 'Say when you can',
  async read(ids) {
    const rows = await rowsBy('SchedulingPoll', 'id, title, description, status, finalized_start_at', ids);
    return new Map([...rows].map(([id, row]) => [id, card({
      title: line(row.title || 'When can you make it?', 90),
      detail: line(row.description, 110) || null,
      ...(row.finalized_start_at ? { note: 'Time picked', tone: 'good' } : row.status === 'open' ? {} : { note: 'Closed' }),
      starts_at: row.finalized_start_at || null,
      href: `/poll/${id}`,
    })]));
  },
  async mine(viewer, typed) {
    let query = supabaseAdmin.from('SchedulingPoll').select('id').eq('created_by', viewer.id).eq('status', 'open')
      .order('created_at', { ascending: false }).limit(LIMIT);
    if (typed) query = holdingWords(query, typed, ['title']);
    return idsOf(query);
  },
  linkId: ([first, id]) => (first === 'poll' ? uuidAt(id) : null),
};

/** The businesses, among these, that the viewer works for: they are one side of its orders and bookings. */
async function teamOf(viewer, businessIds) {
  const ids = [...new Set(businessIds.filter(Boolean).map(String))];
  if (!ids.length) return new Set();
  return new Set(await idsOf(supabaseAdmin.from('BusinessTeam').select('business_user_id').eq('user_id', viewer.id)
    .eq('is_active', true).in('business_user_id', ids), 'business_user_id'));
}

const ORDER_NOTES = { placed: 'Waiting for the business', accepted: 'Accepted', preparing: 'Being made', ready: 'Ready', completed: 'Done', cancelled: 'Cancelled', declined: 'Declined', expired: 'Not answered in time', no_show: 'Not picked up', pending_payment: 'Not paid yet' };

const order = {
  kind: 'order', label: 'Order', plural: 'Orders', noun: 'an order', icon: 'receipt', action: 'See the order', ownLink: true,
  async read(ids, viewer) {
    const rows = await rowsBy('BusinessOrder', 'id, order_number, business_user_id, customer_user_id, status, total_cents, fulfillment_mode, fulfillment_terms, delivery', ids);
    const [teams, accounts] = await Promise.all([
      teamOf(viewer, [...rows.values()].map((row) => row.business_user_id)),
      rowsBy('User', 'id, name', [...rows.values()].map((row) => row.business_user_id)),
    ]);
    const open = new Map();
    for (const [id, row] of rows) {
      const works = teams.has(String(row.business_user_id)) || String(row.business_user_id) === viewer.id;
      if (!works && String(row.customer_user_id) !== viewer.id) continue;
      const delivery = require('../businessCommerce/deliverySteps');
      const needsAttention = delivery.isBrought(row) && delivery.OPEN.includes(row.status)
        && (delivery.isCalledOff(row) || delivery.stateOf(row) === 'back');
      open.set(id, card({
        title: `Order #${row.order_number}`,
        detail: join(accounts.get(String(row.business_user_id))?.name, cents(row.total_cents)),
        note: delivery.statusText(row) || ORDER_NOTES[row.status] || words(row.status),
        tone: needsAttention ? 'warn' : ['ready', 'completed', 'accepted'].includes(row.status) ? 'good' : 'neutral',
        href: works ? `/app/businesses/${row.business_user_id}/orders/${id}` : `/orders/${id}`,
      }));
    }
    return open;
  },
  async mine(viewer, typed) {
    if (typed) return [];
    return idsOf(supabaseAdmin.from('BusinessOrder').select('id').eq('customer_user_id', viewer.id)
      .order('created_at', { ascending: false }).limit(10));
  },
  linkId: (segments) => {
    const [first, id] = segments[0] === 'app' ? segments.slice(1) : segments;
    return ['orders', 'order'].includes(first) ? uuidAt(id) : null;
  },
};

const BOOKING_NOTES = { pending: 'Waiting for a yes', confirmed: 'Confirmed', cancelled: 'Cancelled', declined: 'Declined', completed: 'Done', no_show: 'Missed' };

const booking = {
  kind: 'booking', label: 'Booking', plural: 'Bookings', noun: 'a booking', icon: 'clock', action: 'See the booking', ownLink: true,
  async read(ids, viewer) {
    const rows = await rowsBy('Booking', 'id, owner_type, owner_user_id, host_user_id, invitee_user_id, start_at, status, type:event_type_id(name)', ids);
    const teams = await teamOf(viewer, [...rows.values()].filter((row) => row.owner_type === 'business').map((row) => row.owner_user_id));
    const open = new Map();
    for (const [id, row] of rows) {
      const hosts = [row.host_user_id, row.owner_user_id].map(String).includes(viewer.id) || teams.has(String(row.owner_user_id));
      if (!hosts && String(row.invitee_user_id) !== viewer.id) continue;
      open.set(id, card({
        title: line(row.type?.name || 'Booking', 90),
        note: BOOKING_NOTES[row.status] || words(row.status),
        tone: row.status === 'confirmed' ? 'good' : 'neutral',
        starts_at: row.start_at,
        href: hosts ? `/app/scheduling/bookings/${id}` : '/app/scheduling/my-bookings',
      }));
    }
    return open;
  },
  async mine(viewer, typed) {
    if (typed) return [];
    return idsOf(supabaseAdmin.from('Booking').select('id').or(`invitee_user_id.eq.${viewer.id},host_user_id.eq.${viewer.id}`)
      .in('status', ['pending', 'confirmed']).gte('end_at', new Date().toISOString()).order('start_at').limit(10));
  },
};

const INVITE_NOTES = { accepted: 'Accepted', declined: 'Declined', revoked: 'Taken back', expired: 'Expired' };

/** An invitation to live at a home, for the two people it is between. It says whose home, never where. */
const homeInvite = {
  kind: 'home_invite', label: 'Household invitation', plural: 'Invitations', noun: 'an invitation to a household', icon: 'users', action: 'See the home', ownLink: true,
  async read(ids, viewer) {
    const rows = await rowsBy('HomeInvite', 'id, home_id, invited_by, invitee_user_id, status, expires_at', ids);
    const open = [...rows.values()].filter((row) => [row.invited_by, row.invitee_user_id].map(String).includes(viewer.id));
    const people = await loadChatPeople(open.flatMap((row) => [row.invited_by, row.invitee_user_id]));
    return new Map(open.map((row) => {
      const invited = String(row.invitee_user_id) === viewer.id;
      const expired = row.status === 'pending' && Date.parse(row.expires_at) <= Date.now();
      const status = expired ? 'expired' : row.status;
      return [String(row.id), card({
        title: invited ? `Join ${nameOf(people, row.invited_by)?.split(/\s+/)[0] || 'their'}'s household` : `You invited ${nameOf(people, row.invitee_user_id) || 'them'} to your household`,
        detail: invited && status === 'pending' ? "You'd be part of the household in Pantopus." : null,
        note: INVITE_NOTES[status] || (invited ? 'Needs your answer' : 'Waiting for an answer'),
        tone: status === 'accepted' ? 'good' : invited && status === 'pending' ? 'warn' : 'neutral',
        href: status === 'accepted' || !invited ? `/homes/${row.home_id}` : null,
        actions: invited && status === 'pending'
          ? [{ id: 'accept', label: 'Accept', style: 'primary' }, { id: 'decline', label: 'Decline', style: 'plain' }] : [],
      })];
    }));
  },
  async act({ id, action, viewer }) {
    const invitations = require('../homeInvitationService');
    const result = await invitations.act({ invitationId: id, actorId: viewer.id, action });
    if (action !== 'accept') return;
    if (result.kind === 'claim_merge') {
      throw Object.assign(new Error('Finish this one from My homes: it also joins a claim you started.'), { status: 409, code: 'OPEN_MY_HOMES' });
    }
    await invitations.notifyAccepted(result, viewer.id);
  },
};

const KINDS = [homeInvite, plan, moment, post, business, catalogItem, bookingPage, supportTrain, task, listing, person, beacon, story, poll, order, booking];
const byKind = new Map(KINDS.map((one) => [one.kind, one]));

/** The kind by name while it is on here; undefined otherwise. */
const kindOf = (name) => { const found = byKind.get(name); return found && (found.on?.() ?? true) ? found : undefined; };
const allKinds = () => KINDS.filter((one) => one.on?.() ?? true);

module.exports = { kindOf, allKinds };
