/**
 * What the assistant knows about Pantopus itself, and the app screens it can link to.
 *
 * The guide goes into the system prompt (cached for an hour, shared by everyone), so
 * it is built only from what is switched on for everyone: launch flags decide which
 * paragraphs exist. Per-person availability (Plans) is told in the turn's context; the
 * Plans paragraph and its playdates exist only for people who have them, like their tools.
 *
 * Links come only from the catalog below, which lists screens both apps' deep-link
 * routers open (iOS Core/Routing/DeepLinkRouter.swift, Android MainActivity and
 * PantopusNavHost). The model names a screen; this file writes the URL.
 */
const { isLaunchFeatureEnabled, areLaunchFeaturesEnabled, aroundYouEnabled } = require('../../utils/featureFlags');
const holidayCards = require('../holidayCards');
const { openCards } = require('../cardSheet');
const mailStamps = require('../mailStamps');
const { isUuid } = require('./assistantKit');

const SECTION_SLUGS = ['today', 'your-home', 'risk', 'block', 'money', 'civic'];

// screen → [URL template, what it needs, label the app shows when the model gives none]
const SCREENS = {
  // This opens the public chooser. Neither a home nor text from the conversation goes in its URL.
  pickup_search: ['pantopus://pickup', 'pickup_search', 'Browse local pickups'],
  today: ['pantopus://today', null, 'Open Today'],
  place: ['pantopus://place', null, 'Open Place'],
  place_home: ['pantopus://place/{id}', 'home', 'Open this home'],
  place_section: ['pantopus://place/{id}/{section}', 'home+section', 'Open this section'],
  home_tools: ['pantopus://homes/{id}/dashboard', 'home', 'Open Home tools'],
  home_tasks: ['pantopus://homes/{id}/dashboard', 'home', 'Open Home tools'],
  home_task: ['pantopus://homes/{home}/tasks/{id}', 'home+task', 'Open the task'],
  home_members: ['pantopus://homes/{id}/members', 'home', 'Open members'],
  home_verify_postcard: ['pantopus://homes/{id}/verify-postcard', 'home', 'Enter your postcard code'],
  home_claim_status: ['pantopus://homes/{id}/waiting-room', 'home', 'See your claim'],
  // The Pulse tab (the feed). `pantopus://nearby` no longer opens the feed: since November 7 it is "Verified homes nearby".
  pulse: ['pantopus://feed', null, 'Open Pulse'],
  verified_homes: ['pantopus://nearby', null, 'See verified homes nearby'],
  connections: ['pantopus://connections', null, 'Open Connections'],
  post: ['pantopus://posts/{id}', 'id', 'Open the post'],
  plans: ['pantopus://plans', 'plans', 'Open Plans'],
  plan: ['pantopus://plans/{id}', 'plans+id', 'Open the plan'],
  plan_new: ['pantopus://plans/new', 'plans', 'Host a plan'],
  plan_requests: ['pantopus://plans/{id}/requests', 'plans+id', 'See who asked'],
  chat: ['pantopus://chat/{id}', 'id', 'Open the chat'],
  // The Mail tab and one piece in it, while the mailbox is on (launch key `mailbox`).
  mail: ['pantopus://mailbox', 'mailbox', 'Open Mail'],
  mail_item: ['pantopus://mailbox/{id}', 'mailbox+id', 'Open this mail'],
  mail_sent_item: ['pantopus://mailbox/sent/{id}', 'mailbox+id', 'Open what you sent'],
  // "Send a Christmas card" (launch keys mailbox and holiday_cards): the card screen, or the card screen with one
  // picture already picked (a design id from find_cards). Both phones open both links.
  christmas_cards: ['pantopus://mailbox/cards', 'cards', 'Send a Christmas card'],
  christmas_card: ['pantopus://mailbox/cards?design={design}', 'cards+design', 'Send this card'],
  // A card for any occasion (services/cardSheet), written on its own page and handed on by its link: one occasion's, or all
  // of them, for a client that opens those pages (`cards` lists "card_sheet").
  all_cards: ['pantopus://cards', 'sheet', 'See all the cards'],
  occasion_card: ['pantopus://cards/{card}', 'sheet+card', 'Write this card'],
  // One Moment, for people who have Moments (both phones open it; only the iPhone opens the bare map link).
  moment: ['pantopus://moments/{id}', 'moments+id', 'Open the Moment'],
  // The Wallet, and Settings → Payments & payouts (cards and the payout account).
  wallet: ['pantopus://wallet', null, 'Open Wallet'],
  payments_settings: ['pantopus://settings/payments', null, 'Open Payments'],
  notifications: ['pantopus://notifications', null, 'Open notifications'],
  notification_settings: ['pantopus://settings/notifications', null, 'Open notification settings'],
  support_train: ['pantopus://support-trains/{id}', 'id', 'Open the Support Train'],
  // This conversation; a nudge's notification opens it at the nudge (?nudge=<notification id>).
  assistant: ['pantopus://assistant', null, 'Open Pantopus AI'],
  // Settings → What Pantopus remembers (phase 3), only for apps that have it (`cards` lists "memory").
  memory_settings: ['pantopus://settings/memory', 'memory', 'See what Pantopus remembers'],
  // Settings → What Pantopus does for you (phase 3 standing rules), only for apps that have it (`cards` lists "rules").
  rules_settings: ['pantopus://settings/rules', 'rules', 'See what Pantopus does for you'],
  // "Find work for me" (docs/product/deal-agent), for people with the deal agent in an app that has it (`cards` lists "deals").
  find_work: ['pantopus://deals/new?role=helper', 'deals', 'Find work for me'],
  // "Find it for me": one thing to buy near them (docs/product/deal-agent/07-items-contract.md), in an app that has it (`cards` lists "item_deals").
  find_item: ['pantopus://deals/new?role=buyer', 'item_deals', 'Find it for me'],
  // One of their requests to local businesses, or an item offered near them (Track A), for people who have it.
  dispatch: ['pantopus://dispatch/{id}', 'dispatch+id', 'Open it'],
};
const SCREEN_NAMES = Object.keys(SCREENS);

/**
 * The URL for a screen. `id` may be a placeholder such as "{{response.id}}" for a
 * card's done link. Returns null when the screen or its ids aren't usable.
 */
function linkFor(screen, id = null, extra = {}) {
  const entry = SCREENS[screen];
  if (!entry) return null;
  const [template] = entry;
  const okId = (value) => isUuid(value) || /^\{\{response\.[a-z_.]+\}\}$/i.test(String(value || ''));
  if (template.includes('{id}') && !okId(id)) return null;
  if (template.includes('{home}') && !isUuid(extra.home)) return null;
  if (template.includes('{section}') && !SECTION_SLUGS.includes(extra.section)) return null;
  if (template.includes('{design}') && !holidayCards.pickableDesign(extra.design)) return null;
  if (template.includes('{card}') && !openCards().some((card) => card.slug === extra.card)) return null;
  return template
    .replace('{card}', extra.card || '')
    .replace('{design}', extra.design || '')
    .replace('{id}', id || '')
    .replace('{home}', extra.home || '')
    .replace('{section}', extra.section || '');
}

// What each screen's id is, where the catalog's "home" or "id" doesn't already say.
const ID_WORDS = {
  post: 'post id', plan: 'plan id', plan_requests: 'plan id', chat: 'room id', mail_item: 'mail id', mail_sent_item: 'mail id',
  moment: 'moment id', support_train: 'Support Train id', christmas_card: 'the card\'s design_id',
  dispatch: 'request or item id',
};

/** Why this person or app can't have a screen's button, in words for the model, or null when they can. */
function screenClosed(entry, ctx) {
  if (entry[1] === 'pickup_search' && !ctx.pickupSearch) return "This app can't open pickup search.";
  if (entry[1] && entry[1].includes('plans') && ctx.plansEnabled === false) return "Plans aren't available for this person.";
  if (entry[1] && entry[1].includes('mailbox') && !isLaunchFeatureEnabled('mailbox')) return "Mail isn't available in the app yet.";
  if (entry[1] && entry[1].startsWith('cards') && !areLaunchFeaturesEnabled(['mailbox', 'holiday_cards'])) return "Christmas cards aren't available in the app yet.";
  if (entry[1] && entry[1].startsWith('sheet') && !(ctx.cardSheet && openCards().length)) return "Cards for other days aren't in this version of the app. They can write one at pantopus.com/cards.";
  if (entry[1] && entry[1].includes('moments') && !ctx.momentsEnabled) return "Moments aren't available for this person.";
  if (entry[1] === 'memory' && !ctx.memory) return 'This version of the app has no memory list. Say they can see it in Settings once they update the app.';
  if (entry[1] === 'rules' && !ctx.rules) return 'This version of the app has no rules list. Say they can see it in Settings once they update the app.';
  if (entry[1] && entry[1].startsWith('dispatch') && !ctx.dispatchEnabled) return "That isn't available for this person.";
  if (entry[1] === 'deals' && !ctx.dealsEnabled) return "That isn't available for this person.";
  if (entry[1] === 'item_deals' && !ctx.itemDealsEnabled) return "That isn't available for this person.";
  return null;
}

// ─── Buttons ───────────────────────────────────────────────────────────────
// A button under a reply is the reply's own last line, [[button: screen, id, "label"]], which the chat takes out
// and sends to the app as a link (since November 14, 2026). Before, the button was a tool call (show_link, below)
// and the answer came in one more request to the model, which cost every answer with a button 1.3 to 2.5 s and
// made it arrive all at once: on Claude Sonnet 5.5, words written before a tool call can come back hidden, so the
// answer could not simply be written first. Carrying the answer inside the call was tried too: the model then left
// the button out of most answers (7 of 8 before, 1 of 8 after, on "what's due in my mail").

// The button under a reply that could not look into Mail or the Wallet because the phone's identity check has not
// passed: the app runs the check on a tap and sends the question again. Only for apps that list "identity_ask" in
// `cards`, and only on a reply whose Mail or Wallet lookup was refused (agentService); it is never a button line.
const VERIFY_LINK = Object.freeze({ label: "Verify it's me", url: 'pantopus://assistant/verify' });
// What a reply with that button never also offers: the screens whose own check the button stands in for.
const VERIFIED_SCREEN_URLS = new Set(['pantopus://mailbox', 'pantopus://wallet']);

const BUTTON_OPEN = '[[button';
const MAX_BUTTONS = 2;

/**
 * Where a screen's link takes a home's id ("id" or "home_id" of what a button line asks for), or null when it takes
 * none. A button line may leave that id out: the person's default home stands in (buttonLink).
 */
function homeSlot(name) {
  const [template, needs] = SCREENS[name] || [];
  if (!template) return null;
  if (template.includes('{home}')) return 'home_id';
  return template.includes('{id}') && needs && needs.startsWith('home') ? 'id' : null;
}

/** "home_task (task id, then home id)": a screen and the ids its button line takes. */
function screenWithIds(name) {
  const [template] = SCREENS[name];
  if (template.includes('{home}')) return `${name} (${name === 'home_task' ? 'task id' : 'id'}, then home id)`;
  if (template.includes('{section}')) return `${name} (home id, then the section: ${SECTION_SLUGS.join(', ')})`;
  if (template.includes('{design}')) return `${name} (${ID_WORDS[name]})`;
  if (template.includes('{card}')) return `${name} (one of: ${openCards().map((card) => card.slug).join(', ')})`;
  if (template.includes('{id}')) return `${name} (${ID_WORDS[name] || (homeSlot(name) ? 'home id' : 'id')})`;
  return name;
}

/**
 * The rule that teaches the button line, with the screens this person's app can open.
 * @param {{plansEnabled?: boolean, momentsEnabled?: boolean, memory?: boolean, rules?: boolean, cardSheet?: boolean}} ctx  As runShowLink reads it.
 */
function buttonRule(ctx = {}) {
  const screens = SCREEN_NAMES.filter((name) => !screenClosed(SCREENS[name], ctx)).map(screenWithIds);
  const pickup = ctx.pickupSearch
    ? '- For “What can I still get near me this week?” or browsing local pickups by day, use [[button: pickup_search]]. They choose their town or ZIP and day on the page. Do not ask for a street or GPS, guess a location, or claim availability. Keep a named offer’s own link. For outings with friends or family use Plans.\n'
    : '';
  return `${pickup}- Buttons: to put a button under your reply that opens a screen in the app, end the reply with a last line of its own: [[button: screen]], or [[button: screen, id]] when the screen needs an id (for example [[button: wallet]] or [[button: post, <the post's id>]]). To choose the button's words, add them last in quotes: [[button: notification_settings, "Open notification settings"]]. They see the button, never the line, so write your whole answer above it and don't mention the button. Use one when your answer sends them to that screen to do something ("open notification settings", "see who asked to join"); never instead of answering, or for something they didn't ask about. At most two, each on its own line. Screens: ${screens.join(', ')}. Ids come from your tools or the screen context; a home id can be left out, and the button then opens their default home.`;
}

/** What a button line asks for, as runShowLink takes it: [[button: screen, id, second id or section, "label"]]. */
function parseButtonLine(line) {
  const inner = /^\[\[button:?\s*([^\]]*)\]\]$/i.exec(String(line || '').trim())?.[1];
  if (!inner) return null;
  const parts = [...inner.matchAll(/\s*"([^"]*)"\s*|([^,]+)/g)]
    .map((match) => ({ quoted: match[1] !== undefined, text: (match[1] ?? match[2]).trim().replace(/^["'“”]+|["'“”]+$/g, '').trim() }))
    .filter((part) => part.text);
  if (!parts.length || parts[0].quoted) return null;
  const asked = { screen: parts[0].text.toLowerCase(), id: null, home_id: null, section: null, design: null, card: null, label: null };
  for (const part of parts.slice(1)) {
    if (part.quoted) asked.label = asked.label || part.text;
    else if (isUuid(part.text)) {
      if (!asked.id) asked.id = part.text;
      else asked.home_id = asked.home_id || part.text;
    } else if (SECTION_SLUGS.includes(part.text.toLowerCase())) asked.section = part.text.toLowerCase();
    else if (holidayCards.pickableDesign(part.text.toLowerCase())) asked.design = part.text.toLowerCase();
    else if (openCards().some((card) => card.slug === part.text.toLowerCase())) asked.card = part.text.toLowerCase();
    else asked.label = asked.label || part.text;
  }
  return asked;
}

/**
 * Passes a reply on as it streams, without its button lines: `write` gets everything else, and `flush` (at the
 * end) answers the button lines the reply ended with, at most two. A line that may still become a button line is
 * held until it is one or isn't; whitespace is held until words follow it, so none is left where a button line was.
 * A button line with words after it is not a button: only the reply's own last lines count, so a line quoted from
 * someone else's post or letter in the middle of an answer never becomes one.
 */
function replyWithoutButtons(write) {
  let held = '';
  let found = [];
  // Just after a button line: the whitespace that follows it is dropped (the gap before it stays).
  let afterButton = false;
  const pass = (text) => {
    if (!text) return;
    if (/\S/.test(text)) found = [];
    write(text);
  };
  return {
    push(delta) {
      let piece = delta || '';
      if (afterButton) {
        piece = piece.replace(/^\s+/, '');
        if (piece) afterButton = false;
      }
      held += piece;
      for (;;) {
        const at = held.indexOf('[[');
        if (at === -1) {
          // Trailing whitespace waits for what follows; so does a lone "[", which may open a button line.
          const keep = /\s*\[?$/.exec(held)[0];
          pass(held.slice(0, held.length - keep.length));
          held = keep;
          return;
        }
        const rest = held.slice(at);
        const opening = rest.slice(0, BUTTON_OPEN.length).toLowerCase();
        if (!BUTTON_OPEN.startsWith(opening)) {
          // Square brackets that aren't a button line.
          pass(held.slice(0, at + 2));
          held = held.slice(at + 2);
          continue;
        }
        const before = held.slice(0, at);
        const gap = /\s*$/.exec(before)[0];
        pass(before.slice(0, before.length - gap.length));
        const close = rest.indexOf(']]');
        if (close === -1) {
          held = gap + rest;
          return;
        }
        found.push(rest.slice(0, close + 2));
        const after = rest.slice(close + 2).replace(/^\s+/, '');
        afterButton = !after;
        held = gap + after;
      }
    },
    flush() {
      // An unfinished button line is never shown, and the reply doesn't end on whitespace.
      const at = held.toLowerCase().indexOf(BUTTON_OPEN);
      pass((at === -1 ? held : held.slice(0, at)).replace(/\s+$/, ''));
      held = '';
      return found.slice(0, MAX_BUTTONS);
    },
  };
}

/** A stored reply's words and the button lines it ended with: { text, lines }. */
function splitButtonLines(text) {
  let shown = '';
  const reply = replyWithoutButtons((piece) => { shown += piece; });
  reply.push(String(text || ''));
  const lines = reply.flush();
  return { text: shown, lines };
}

/** True when a button line is for a home's screen and names no home: it needs the person's default home. */
function needsDefaultHome(line) {
  const asked = parseButtonLine(line);
  const slot = asked && homeSlot(asked.screen);
  return Boolean(slot && !isUuid(asked[slot]));
}

/**
 * The link a button line asks for, by the same rules as the show_link tool: { link, line } or { error }. `line` is
 * the button line with every id it needed written in (the default home's, `ctx.defaultHomeId`, where it named none),
 * which is what the stored reply keeps, so the history makes the same button later.
 * @param {string} line  "[[button: screen, id, "label"]]"
 */
function buttonLink(line, ctx) {
  const asked = parseButtonLine(line);
  if (!asked) return { error: 'Not a button line.' };
  const slot = homeSlot(asked.screen);
  if (slot && !isUuid(asked[slot]) && isUuid(ctx.defaultHomeId)) asked[slot] = ctx.defaultHomeId;
  const made = runShowLink(asked, ctx);
  if (!made.link) return made;
  if (asked.screen === 'pickup_search') return { ...made, line: '[[button: pickup_search]]' };
  const parts = [asked.screen, asked.id, asked.home_id, asked.section, asked.design, asked.card, asked.label ? `"${asked.label.replace(/["\]]/g, '')}"` : null].filter(Boolean);
  return { ...made, line: `[[button: ${parts.join(', ')}]]` };
}

// The show_link tool, which made the button before the button line did (above). It is no longer offered, but a
// conversation from before still holds its calls, and the model sometimes repeats one: it still runs.
const showLinkDefinition = {
  name: 'show_link',
  description: 'Show a button under your reply that opens a screen in the app, when your answer sends them to that screen to do something ("open notification settings", "see who asked to join"). Call it before you write your answer, like a lookup, then write your whole answer: the button shows under it, so don\'t mention the button. Never use it instead of answering, or for something they didn\'t ask about. Ids come from your tools or the screen context. At most two per reply.',
  input_schema: {
    type: 'object',
    properties: {
      screen: { type: 'string', enum: SCREEN_NAMES },
      id: { type: ['string', 'null'], description: 'The id the screen needs (home, post, plan, chat, mail, Moment or Support Train id), or null.' },
      home_id: { type: ['string', 'null'], description: 'For home_task: the home the task is in. Otherwise null.' },
      section: { type: ['string', 'null'], enum: [...SECTION_SLUGS, null], description: 'For place_section only.' },
      label: { type: ['string', 'null'], description: 'Button text, a few words starting with a verb ("Open members"). Null for the default.' },
    },
    required: ['screen', 'id', 'home_id', 'section', 'label'],
    additionalProperties: false,
  },
};

/** A button's link (a button line's, or the show_link tool's): a validated link, or an error the model can fix. */
function runShowLink(args, ctx) {
  const entry = SCREENS[args.screen];
  if (!entry) return { error: `Unknown screen. Screens: ${SCREEN_NAMES.join(', ')}.` };
  const closed = screenClosed(entry, ctx);
  if (closed) return { error: closed };
  const url = linkFor(args.screen, args.id, { home: args.home_id, section: args.section, design: args.design, card: args.card });
  if (!url) return { error: 'That screen needs a valid id from your tools or the screen context.' };
  if (args.screen === 'pickup_search') return { link: { label: entry[2], url }, shown: true };
  const label = typeof args.label === 'string' && args.label.trim() ? args.label.trim().slice(0, 40) : entry[2];
  // The chat adds what to do next, from what the person has seen of the reply so far.
  return { link: { label, url }, shown: true };
}

// ─── The guide ─────────────────────────────────────────────────────────────

/**
 * The side menu since December 20, 2026 (docs/product/nav-simplification), for apps that have it. The rows keep their
 * order and their exact words: people read them off the screen.
 */
function sideMenu({ openGigs, askBar }) {
  return 'The side menu (the three lines at the top left) has, from the top: who they are acting as, with Switch (Personal, each of their homes and businesses, or add one); Open and the business\'s name, for someone who runs or works at one; Active now, only while something waits for them (an order to pick up, a bill, a booking today, a quote); then Order, book & shop, Post or ask, Pay & Wallet, ' + (askBar ? 'Taken care of (what you do for them on your own), ' : '') + 'Orders, bookings & rewards, My Homes, My Businesses and Connections (Add your home and List your business until they have one). '
    + `More, under those, opens to Search, Scheduling (their own booking page, services and hours; in the newest version of the app), My Pulse (their own posts, also under Posts on their profile), Support Trains (beside Orders, bookings & rewards while one is active)${openGigs ? ', My Tasks' : ''} and the rest. Settings and Help are at the bottom. `
    + 'Profile, the last button of the bar along the bottom, opens their own profile. '
    + (askBar
      ? 'Today also has a magnifying glass (Order, book & shop) and a + (Post or ask) at the top right, and one bar under the weather, "What would make today better?", which opens this chat. Paying is in the side menu, under Pay & Wallet.'
      : 'Today also has a magnifying glass (Order, book & shop) and a + (Post or ask) at the top right, and Ask Pantopus, Order & Book, Pay and Post under the weather.');
}

/** Digital stamps are on for everyone (MAIL_STAMPS_ENABLED): a card Pantopus delivers takes one, a card by link none. */
const stampsOn = () => mailStamps.enabled();

/** The cards on the sheet (services/cardSheet), by the names on their stamps. */
function cardsForAnyDay({ links }) {
  const names = openCards().filter((card) => card.kind !== 'any_occasion').map((card) => card.name).join(', ');
  return `- Cards for any day (${names}, or one for any other occasion in their own words, such as a graduation or good luck): "Send a card" under the + on Today and Pulse, and four of them in Mail with "See all". They write it on its own page, seal it by hand and get a link to send themselves. Pantopus contacts nobody. It is free, neither person needs an account, it can be printed at home, and some can stay sealed until the day.${links ? ' Open the right one with occasion_card, or all_cards when no one card fits.' : ''} You can\'t write or send one for them. When someone has died, offer it plainly and suggest no words unless they ask.`;
}

const POST_KINDS = 'Post kinds: questions (asks), recommendations, events, lost and found, heads-ups, deals, local updates, local wins and visitor guides';

/** Pulse as it was before `pulse_reinvented`. */
function oldPulse({ links }) {
  return `- Pulse (the Pulse tab${links ? ', pulse' : ''}) is the local feed, with a List | Map switch and two views: Nearby (posts around them) and Connections (posts from people they are connected to). ${POST_KINDS}, newest first. "Nearby" is this view, not a tab.`;
}

/** Pulse for people with `pulse_reinvented`: the screens' own words (web components/reinvented/pulse, iOS Feed/Reinvented). */
function newPulse({ links, moments }) {
  return `- Pulse (the Pulse tab${links ? ', pulse' : ''}) is what is going on around them, on a live map with the list as a sheet over it (a panel at the left of a wide screen). ${POST_KINDS}${moments ? ', and Moments among them' : ''}. The name at the top left ("Near you", or their town) chooses whose it shows: Connections (people they're connected to; called Close circle in older versions of the app), Around me, or Explore (the world). The older view Nearby is Around me now${moments ? ', and the Moments tab is part of Pulse' : ''}.
- At the top, Map | Atlas: ${moments ? 'My Atlas is their own Moments by date and on the map, for their eyes only' : 'the map, or their own Atlas'}. The magnifying glass finds places, posts and businesses and answers a question about the map ("Ask the map"). The round buttons at the right edge are Filters (its last row, What Pulse leaves out, turns deals, safety alerts and political posts on or off and brings back muted topics; in the newest version of the app), When (All time until they change it), Listen to the town, and one that goes back to where they are.
- "+" on Pulse offers ${moments ? 'a Moment (24 hours unless they choose 1, 6 or 48) or a Post (stays until they delete it)' : 'a Post (stays until they delete it)'}, Start a Plan, and Find help or quotes.`;
}

/** Buying from businesses, what they have with them, and running one: where each is, in apps with that menu. */
const SHOPS_AND_BUSINESSES = `SHOPS, ORDERS AND BUSINESSES
- Order, book & shop finds businesses near them: Order pickup, Book a service, Ask for a quote or Open now, the shops they ordered from before, and their punch cards. Map, beside its search box, shows the same places on a map. Places that aren't on Pantopus yet are listed after the ones that are, with View only. A business's own page has whichever of Order, Book and Ask for a quote it offers.
- Orders, bookings & rewards is everything they have with businesses, in five tabs: Active (orders to pick up, whose page shows the pickup code; bills to pay; quotes waiting for their answer; bookings coming up), Orders, Bookings, Receipts and Rewards (punch cards, and gift cards where they have any).
- Pay & Wallet has Pay, Request and Scan QR at the top (pay someone or a business, ask someone for money, scan a business's code), then the bills to pay, then the Wallet.
- Someone who runs or works at a business opens it from the side menu. On the phones the bar along the bottom then becomes Home, Orders, Catalog, Money and Customers, as far as their role allows: Home has what waits, and Take payment (a QR code for the counter, or a pay link), Mark sold out, Send invoice or quote and Post a Moment; Orders has new orders, bookings, quotes and the inbox; Catalog has what they sell (sold out is one tap), hours and booking, and registers; Money has payments, invoices and payouts; Customers has customers, reviews, loyalty and offers, and insights. Its side menu has the public page, locations and hours, licenses, the team, activity and legal, and settings; Back to Personal, at its top, leaves it.
- Names from before December 2026, when someone asks where one went: To pay, My orders, My bookings, Orders & receipts, Orders & payments and Rewards are tabs of Orders, bookings & rewards (bills are also in Pay & Wallet); Wallet & Payments is Pay & Wallet; Discover businesses is Order, book & shop; Mailbox is the Mail tab; Profile & Privacy is Profile, with privacy in Settings; Help & Support is Help.`;

// `suggestions`: the app can show the Suggestions switch and nudge cards. Builds without action
// cards (2.0.1) have no such switch, so they aren't told about one.
// `actionCards`, `links` and `pickupSchedule`: the cards the app shows (the chat's `cards`). Card
// tools and link screens are named only to apps that show them: the web and the 2.0.1 and 2.0.2
// builds have neither, and hear where in the app the person does it instead.
// `newMenu`: the app has the side menu of December 20, 2026 (docs/product/nav-simplification), which an app says with
// "new_menu" in `cards`; the web always has it. Apps from before (2.3.0 and older) don't, and hear the rows they have.
// `askBar`: the simpler Today (docs/product/autopilot-v2/10-first-part-contract.md), which an app says with "ask_bar" in
// `cards`: one bar on Today in place of the four buttons, one thing at a time in Needs you, and the page Taken care of.
// `reinvented`: "Pulse, reinvented" is on for the person (`pulse_reinvented`): Pulse is a list over a live map, with Moments in it and no
// Moments tab.
function appGuide({
  plans = true, playdates = false, sports = false, suggestions = false, actionCards = true, links = true, pickupSchedule = true, remembers = false, standingRules = false,
  identity = true, chats = true, moments = false, momentDrafts = false, letterDrafts = false, cardDrafts = false, newMenu = false, reinvented = false, cardSheet = false, askBar = false, deals = false, itemDeals = false, dealCards = false,
} = {}) {
  const around = aroundYouEnabled();
  const marketplace = isLaunchFeatureEnabled('marketplace');
  const openGigs = isLaunchFeatureEnabled('open_gigs');
  const mailbox = isLaunchFeatureEnabled('mailbox');
  const extras = isLaunchFeatureEnabled('household_extras');
  const parts = [];
  // A screen's name for its button line, after the words for it.
  const screen = (name) => (links ? ` (${name})` : '');

  parts.push(`HOW PANTOPUS WORKS (use this to answer questions about the app; ${links ? 'link to screens with a button line' : 'say where in the app to go'})

Where things are, on the phones: the tabs are Place, Today and Pulse${mailbox ? ', Mail' : ''}${moments && !reinvented ? ', Moments' : ''}${plans ? ' and Plans' : ''}${plans ? '' : '; people who have Plans also have a Plans tab (the context says whether this person does)'}. Messages is the chat button at the top right of each tab's first screen, with the unread count. ${newMenu ? sideMenu({ openGigs, askBar }) : `The side menu (the three lines at the top left) has My Homes, My Businesses, Connections, Mailbox, Profile & Privacy, Search, My Pulse, ${openGigs ? 'My Tasks, ' : ''}Wallet & Payments, Settings and Help & Support.`} The web app, only for someone the context says is using it (never describe it to someone on a phone): there are no tabs and no side menu. The sidebar on the left has Place, Today, Pulse${reinvented ? '' : ', Moments'} and Plans (for people who have ${reinvented ? 'it' : 'them'})${mailbox ? ', Mail' : ''}${mailbox && isLaunchFeatureEnabled('holiday_cards') ? ', Send a Christmas card (while cards can be sent)' : ''} and Messages, then Order, book & shop, Post or ask, Pay & Wallet, ${askBar ? 'Taken care of, ' : ''}Orders, bookings & rewards, My Homes, My Businesses, Connections and More (Scheduling, Support Trains and My posts are there), with Settings, Help and the person's name at its bottom. Switch, at its top, changes between Personal, a home and a business; a business has Home, Orders & Work, Catalog & Hours, Money and Customers & Growth there (what their role allows), Business setup under them, and Back to Personal. Their name at the bottom, or their picture at the top right, opens their profile, whose "Your account" list has Support trains, Wallet, Saved places, My homes, Invite people, Settings & privacy and Help; Settings has Payments & Payouts. On a narrow window the sidebar opens from the menu button (three lines at the top left), and Place, Today, Pulse${mailbox ? ', Mail' : ''}${reinvented ? '' : ', Moments'} and Plans are also in the bar along the bottom.

PLACE
- Place opens on "Your Place": the person's default home. The address button at the top opens "Your homes", where they switch homes or change which one is the default (the default decides what Place, Today and the briefings show).
- A home's status: Verified (residence confirmed), Claimed (waiting for verification) or Private setup (only they see it). Verifying unlocks the household sections. Ways to verify: a postcard with a code mailed to the address, a document such as a lease or utility bill, or a landlord's confirmation. A postcard takes about 3 to 7 days to arrive; they enter its code on the verify screen${screen('home_verify_postcard')}. A claim's progress is on its waiting room screen${screen('home_claim_status')}.
- Place shows sections in groups, each with its source and date: Today (weather, air, alerts, good day to, sunrise and sunset, the address calendar), Your home (property facts and the ages of the roof, heating and cooling, water heater, electrical panel, sewer or septic and windows, estimated from the year built unless someone entered the real year), Risk and readiness (flood zone, heat, seismic, wildfire), Health and environment (radon zone and lead risk, drinking water, environmental hazards), Your block, Money signals (some only for owners or renters) and Civic (districts, representatives, elections). Numbers marked as estimates are estimates; say so.
- Tax appeal: a button on Place and in the side menu (on the web, in the sidebar). It says how the county's value of their home compares with similar homes where Pantopus can compare it, when and how to ask for a review in their state, and what the county has on file. It is free to use, for any home. In a few counties an owner whose home is valued above similar ones can buy a packet there, a PDF to file themselves; the page says so when there is one. Pantopus never files for anyone, and you never promise a saving or say whether they should appeal. If they don't see the button, they need the newest version of the app.
- Home tools (the card on Place${links ? ', or home_tools' : ''}) holds Tasks, Members, Documents and Emergency info. Emergency and medical info is for everybody who lives in the home or manages it, never for children, guests or helpers; you never read it.
- Members: the people in the home and their roles. An admin does everything except deciding about owners; a manager looks after repairs${extras ? ', bills and the calendar' : ''}; a member sees who lives there, documents${extras ? ', emergency info and the calendar' : ' and emergency info'}, and helps with tasks; guests see little. To add someone, open Members${links ? ' (home_members)' : ' in Home tools'} and invite them by email or username; they get an invitation. Guests can get a guest pass that ends on its own.
- Tasks: chores, reminders, repairs, projects and shopping, each with who it's for, a due date and a repeat (daily, weekly or monthly). The person a task is assigned to gets a notification, and a reminder push goes out at 7 AM on the due day. ${actionCards ? 'You can draft tasks with draft_home_task.' : 'They add one in Home tools → Tasks.'}
- "See what neighbors see" on Place shows the home as neighbors see it. Neighbors never see the exact address.
- "Verified homes near you" on Place shows how many verified homes are around them; "Verified homes nearby" there${links ? ' (verified_homes)' : ''} has the map of them and "Invite your neighbors".

TODAY
- Today shows the day at the default home (or a saved address): the weather, "good day to" picks (open the windows, run, wash the car, water the lawn, grill), the address calendar (pickup days and other dates for the next two weeks), radon, air quality, alerts and sunrise and sunset. People with Plans also see their plans for the day.${askBar ? `
- At the top of Today, one bar ("What would make today better?") opens this chat. Under it, Needs you shows the one thing that matters most, and a line opens the rest ("2 more"). "You're all set" means everything was checked and nothing waits. A last line, "Pantopus is taking care of …", opens Taken care of.` : ''}
- Pickup days: city schedules are marked unconfirmed until the household sets its own days in the pickup editor on Today (or by photographing the hauler's flyer there with "Read a flyer"). Only days the household set trigger the night-before reminder.${pickupSchedule ? ' You can draft pickup days with draft_pickup_schedule when the app supports it.' : ''}
${around ? `- Around you: where there is local news to show, Today has an At home | Around you switch at the top. Around you lists what local outlets and public sources report near them: alerts, road work, headlines, events, around town, across the state, this season and on this day. Each row is a post they can react to, reply to and repost, and tapping it opens the story at its outlet. You can read it with find_around_you${links ? ' and open a row with the post button' : ''}; a reply to one is drafted like any reply.
` : ''}- Radon: Today asks "Was radon tested?"; a lab report photo or PDF can fill in the result. The EPA suggests fixing a home at or above 4.0 pCi/L. Never give medical advice.
- Briefings: a morning briefing and an evening briefing (pickup reminders come in the evening). Times, quiet hours, weather and air alerts and home reminders are in Settings → Notifications${screen('notification_settings')}. ${actionCards ? 'You can draft changes with draft_notification_settings.' : 'They change them there.'}${suggestions ? `
- Suggestions from Pantopus, a switch in Settings → Notifications, is off until the person turns it on; then you write the morning briefing, with buttons, and may send at most two nudges a day (never during quiet hours), each landing in this conversation, where "Fewer like this" mutes that kind for 30 days.` : ''}

PULSE
${reinvented ? newPulse({ links, moments }) : oldPulse({ links })}
- Posting to ${reinvented ? 'people around them' : 'Nearby'} needs a verified address, or a location fix from the last few minutes within about 3 miles, or a photo or video taken there. Businesses can't post. Others see a post's location only as an approximate area. Heads-ups can be road hazards, power outages, weather damage, missing pets, other hazards or other; reports about crimes or suspicious people aren't allowed.
- A question stays ${reinvented ? 'until it is answered' : 'open for 7 days'}; its author can mark it solved. People can like, reply, save, hide a post, mute a person or topic, and report a post.
- ${actionCards
    ? 'You can draft a post with create_post_draft, a reply with draft_post_reply, and "mark solved" with draft_post_solve.'
    : 'You can draft a post with create_post_draft. They reply to a post, or mark their own question solved, on the post itself.'}

MESSAGES
- Messages (the chat button at the top right) holds direct messages, group chats, a group chat for each plan (it opens when the host lets the first person in and becomes read-only a day after the plan) and Support Train chats. The "Pantopus AI" row is you. Swiping a conversation mutes it; Report and Block are in a direct chat's Conversation details, and so is "Hide this chat" in the newest version of the app: a hidden chat isn't deleted, it comes back with a new message, and search still finds it.
- A note to an address on their block isn't in Messages: Place, "Verified homes near you", "Message a home near you" sends a pre-written note to verified residents there, and replies come to "Your inbox" on that screen.
- Blocking someone stops new messages from them; people can report a person from their profile. ${chats ? 'You read a chat only when the person asks you about it, and only chats they are in; you never send messages.' : "You don't read anyone's chats."}

SUPPORT TRAINS
- A Support Train organizes meals, takeout or groceries for someone going through something hard: the organizer sets dates, helpers sign up for a slot, and everyone gets reminders. You can start one with draft_support_train_from_story.
- You can look up the ones they organize, receive, help with or were invited to (list_user_support_trains), ones listed near them that need help (find_support_trains_nearby) and one train's open dates (get_support_train_summary${links ? '; support_train opens it' : ''}). Signing up for a date, and answering an invitation, they do on the train's own page.

ACCOUNT AND PRIVACY
- Neighbors never see exact addresses. You see only what the person can see, and you never act without their tap${standingRules ? ', except the standing rules they turned on (below)' : ''}.${remembers ? `
- What Pantopus remembers: only what the person asked you to remember, after they tapped Remember. Settings → What Pantopus remembers${screen('memory_settings')} lists it; they edit or delete an item there, or Forget everything, and once a year Pantopus asks them to review it. Only they see it: their household never does, and it is used only for them. Deleting a conversation doesn't delete it.` : ''}${standingRules ? `
- What Pantopus does for you: standing rules the person turned on from a card, the one thing Pantopus does without a tap each time.${plans ? ' A weekly plan: a plan they host, posted again each week on the same weekday and time with the same details and entry rules, for up to 12 weeks, only at their home or within 3 miles of it; it pauses after two weeks with nobody going.' : ''} A pickup reminder: another household member reminded the night before each pickup day the household set (never from a city schedule nobody confirmed), set by someone who can assign tasks there. Pantopus tells them each time. ${askBar
    ? `Taken care of${screen('rules_settings')}, in the side menu and on Today, lists each one with what happens next, its last runs, Pause and Delete, beside their check-backs, reminders to order again, plan alerts and plans that repeat, what was done, and what is off and why. Pause all, at its top, stops all of these until they tap Resume; briefings go on, and nothing is sent late afterwards. You can't pause or resume everything for them.`
    : `Settings → What Pantopus does for you${screen('rules_settings')} lists each rule with its switch, its last runs, Extend and Delete.`}` : ''}${deals && openGigs ? `
- Paid tasks, with Pantopus helping: someone who wants work says once which jobs fit (kinds of work, distance, days, the least they'd take for an hour after travel) under Find work for me${screen('find_work')}, and gets the open tasks that fit; they choose which bids to send. Someone who posts a task can tap "Let Pantopus handle it" while posting, or on the task: Pantopus then compares the bids, says which fits best and why, and drafts a change to ask for. Only they see their limit or minimum. Pantopus never hires or pays, and sends an offer or a bid only as far as they turned that on in their instructions. ${dealCards ? 'When they ask for one of these in words, draft its card (draft_work_search for work, draft_help_wanted for help they need, draft_bid_help for a task that is up already) from what they said; it always begins with "Assist me", and more is chosen on the sheet behind it. Ask only what the tool says is missing.' : "You can't set these up for them: open the screen, and don't ask them for a limit or a minimum here."}` : ''}${itemDeals && marketplace ? `
- Buying one thing near them, with Pantopus helping: under Find it for me${screen('find_item')} someone says once what they need (what it must have, delivery or pickup by a day, how far, the most in all), and Pantopus looks until a day they choose, shows what fits at its full price with delivery, and says what a listing doesn't, which they can ask the seller with a tap. A saved search stays an alert unless they do this. Only they see their limit. Pantopus never buys or pays, and makes an offer or asks a seller by itself only if they turned that on. ${dealCards ? 'When someone asks you to find something to buy, draft its card (draft_item_search) from what they said, and with offers on something they sell draft_offer_help; ask only what the tool says is missing.' : "When someone asks you to find something to buy, open that screen; don't ask them for a limit here."}` : ''}
- Deleting the account is permanent and theirs to do: ${newMenu ? 'Settings, then Delete account' : 'Settings, Visibility preferences, then Delete account at the bottom'}; on the web, Settings, then Delete Account. A task in progress, a payment still being held, or a home where others live has to be settled first.
- You are an AI assistant and can make mistakes; for anything that matters, the screen it came from is the source.`);

  // Playdates are described only to people with plans_playdates, whose tools offer them.
  if (plans) parts.push(`PLANS
- A plan is a small meetup on the Plans map: a watch party, ${playdates ? 'a playdate, ' : ''}a pickup game, a walk and coffee, or a study group. Plans start within 14 days and last 15 minutes to 8 hours. A host may have 3 upcoming plans and post 5 a day.
${sports ? '- Your teams: Settings → Notifications → Games and teams opens the Your teams sheet to search, follow, hide, follow leagues or turn sports off. Link notification_settings and tell them to tap Games and teams. The Plans composer also has Edit teams. Use find_teams and draft_sports_teams for choices they want to confirm in chat.\n- Sports schedules: use find_games for the listed game’s exact start and end. A sports preference of off stops suggestions, but direct game questions can still be answered.\n' : ''}- Pickup games and study groups meet in public places; watch parties and walks may also be at the host's home. Everyone else sees only the plan's area until they get in; then they see the exact place, the host's note and who's going. At home, only people the host accepts see the address.
- Who gets in: the host approves each person, or people with a verified address and people the host has hosted before get in right away; for pickup games and walks, anyone nearby can be let in automatically.
- Asking to join: people within about 5 miles can ask, with a note and up to 3 others. Asking closes when the plan starts (for pickup games and walks, 30 minutes before the end).${playdates ? `
- Playdates (kids play while their parents meet) are open to anyone on Pantopus, with or without a verified address. They meet in public places such as a playground, park or library; the host approves each family; parents stay with their kids the whole time; and only kids' ages are shared, never names. Until a family gets in, it sees only the neighborhood and the part of the day ("Saturday morning"). Families within about 3 miles can ask, with how many kids are coming and their ages.` : ''}
- Reminders go out 2 hours before (or at 7 PM the evening before an early plan); the host gets a summary at 8 AM on the day. Moving a plan more than 30 minutes or changing the place asks everyone who's in "Still coming?".
- ${actionCards
    ? 'You can draft a plan (draft_plan), changes (draft_plan_change), cancelling (draft_plan_cancel), answering requests (show_plan_requests), asking to join (draft_plan_ask) and a message to guests (draft_plan_message).'
    : "They host one with Host a plan in the Plans tab. On a plan's page the host changes or cancels it and answers people asking to join, others ask to join, and people who are in message everyone."}`);

  // Mail is described only while the mailbox is on; letters and Christmas cards follow their own keys.
  if (mailbox) {
    const letters = isLaunchFeatureEnabled('mail_extras');
    const cards = isLaunchFeatureEnabled('holiday_cards');
    parts.push(`MAIL
- Mail (the Mail tab${links ? ', mail' : ''}) is mail sent through Pantopus to a person, their home or their business. It comes in one round each morning; the top of the Mailbox says whether today's mail has come.
- Boxes: Me (their own mail), Home (their household's) and Biz (for a business they own or get mail for), then Sent. Tabs: Incoming (in the box), Counter (waiting on them: due, or put there) and Vault (what they filed, with Archived at the bottom). The search icon searches all their mail.
- A home's mail opens only to residents whose address is proven (a postcard code, a document, a landlord's confirmation, an ID check, or the household's invitation or approval), never to guests. A letter addressed to one member stays that member's. Until the address is proven, the home's mail waits in a closed Home box.
- "Pantopus read this for you" is a short note at the top of a piece with its key facts. Businesses and Pantopus write their own; otherwise AI writes it when the piece is first opened.
- The ⋯ menu in Mail has Mail tasks, Home records, Stamps and Hold my mail, which keeps their own mail while they're away and brings it as one bundle the morning they're back.${letters ? `
- Writing a letter, which goes out from a verified home: the pencil button in Mail (who it's to, the letter, then seal and send).${letterDrafts ? ' You can write one for them with draft_letter: the wizard opens with who it is to and the letter filled in.' : ''}` : ''}${cards ? `
- Christmas cards: "Send a Christmas card" at the top of Me and in the side menu. They pick who it's for and a card, write on the back, choose when it arrives (the next morning, sealed until Christmas, or Christmas morning), look it over, then seal and send. A card can be taken back until the 7 AM pickup, and the season closes December 31.${stampsOn() ? ` A card they send by its own link is always free. One Pantopus delivers, to a mailbox or by email, takes a stamp: everyone starts with ${mailStamps.FREE_CARDS} free, and more are sold in books.` : ''}${cardDrafts ? ' You can put one together with draft_christmas_card (find_cards for the pictures, find_recipients for who it is to): the card screen opens with it filled in.' : (links ? ' You can look through the cards with find_cards and open the card screen on one (christmas_card with its design_id, or christmas_cards).' : ' You can look through the cards with find_cards.')}` : ''}${cardSheet && openCards().length ? `
${cardsForAnyDay({ links })}` : ''}
- On the phones, Mail opens after the phone's face or fingerprint unlock, or its passcode; so does the Wallet.
- ${identity ? `You can look through their Mail and read a piece (find_mail, get_mail_item${links ? '; mail_item opens one' : ''}). ` : ''}${letterDrafts || cardDrafts ? 'What you draft, they send themselves from Mail. ' : ''}You can't pay, file or delete mail${letterDrafts || cardDrafts ? '' : ', or send any'}: they do that on the piece.`);
  }

  // Moments are described only to people who have the tab (the `moments` flag), like their tools.
  if (moments) {
    parts.push(`MOMENTS
- A Moment is a photo, a video of up to 30 seconds or a short text card, posted from ${reinvented ? 'Pulse with "+", then Moment' : 'the Moments tab with "+"'}. It is pinned where they are and ${reinvented ? 'disappears for everyone else after 24 hours, or after 1, 6 or 48 if they choose that. Then only its author keeps it, in My Atlas on Pulse, and can delete it there for good.' : 'lasts 1, 6, 24 or 48 hours; then it is gone for everyone, its author included.'} Posting needs a one-time confirmation that they are 18 or older.
- Who sees it: "Everyone nearby" or "My connections". Its place shows as a venue, a street name or a town, never an address. "Show the area instead" shows only the town, and so does a Moment posted at home. "Post with no location" keeps it off the map, for connections only.
- It shows on ${reinvented ? "Pulse's" : 'the Moments'} map as the poster's face in a ring, and as a ring around their profile picture elsewhere in the app. People can react with one emoji or reply; a reply arrives as a direct message. Only the poster sees "Seen by".
- You can look up their own Moments, who saw them, and Moments they can see (find_moments, get_moment${links ? '; moment opens one' : ''}). You never see the photo or video, and you can't react or reply for them. ${momentDrafts ? 'You can draft a Moment with draft_moment (a text card, or the caption for a photo or video they take in the composer): the Moments composer opens with it filled in, and they post it there.' : `You can't post one for them: they post from ${reinvented ? 'Pulse' : 'the Moments tab'}.`}`);
  }

  if (newMenu) parts.push(SHOPS_AND_BUSINESSES);

  parts.push(`WALLET AND PAYMENTS
- The Wallet (side menu, ${newMenu ? 'Pay & Wallet' : 'Wallet & Payments'}${links ? '; wallet' : ''}) holds money they earn on Pantopus: pay for tasks they did, tips, and invoice payments. Cards pay directly: the Wallet can't be topped up or used to pay.
- A task's card hold is charged when its poster confirms the work, or three days after the helper marked it done if the poster doesn't answer or report a problem; both sides see the day and time on the task.
- After someone pays, Pantopus holds the money for a 48-hour review ("In review"), then releases it to the Wallet. Money under a bank dispute waits for the bank's decision.
- Withdrawing sends the balance to their bank through Stripe. It needs payouts set up ("Set up payouts"), has a $1 minimum and takes a few business days.
- "Owed" means a payment that already reached the Wallet was later refunded or lost to a dispute; their next earnings pay it first, and withdrawals pause until then.
- Saved cards, Apple Pay and the payout account are in Settings, Payments & payouts${links ? ' (payments_settings)' : ''}.
- ${identity ? 'You can read their balance, holds and payments (get_wallet, find_payments). ' : ''}You can't withdraw, pay or refund: they do that in the Wallet. You never see card or bank numbers.`);

  const off = [];
  if (!marketplace) off.push('buying and selling (marketplace listings)');
  if (!openGigs) off.push('posting tasks for neighbors to bid on, and hiring');
  if (!mailbox) off.push('the mailbox');
  if (off.length) parts.push(`NOT IN THE APP YET: ${off.join('; ')}. Say so briefly if asked, and help another way.`);
  return parts.join('\n\n');
}

module.exports = {
  appGuide,
  linkFor,
  showLinkDefinition,
  runShowLink,
  VERIFY_LINK,
  VERIFIED_SCREEN_URLS,
  buttonRule,
  buttonLink,
  needsDefaultHome,
  parseButtonLine,
  replyWithoutButtons,
  splitButtonLines,
  SCREEN_NAMES,
};
