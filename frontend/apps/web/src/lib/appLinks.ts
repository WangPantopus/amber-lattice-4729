import { activityHref, isActivityTab } from '@/lib/activityHub';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { businessTabHref, isBusinessTabKey } from '@/components/business/workspaceTabs';
import { bidPath, bidsPath, dealPath, FIND_ITEM_PATH, FIND_WORK_PATH, homeSearchPath, talkPath } from '@/components/deals/paths';
import { LEARNING_PATH, PLAN_PATH, REPEAT_TASKS_PATH, preferencePath } from '@/components/deals/learn/paths';
import { askPath, itemTalkPath, listingPath, offersPath } from '@/components/deals/items/paths';
import { AWAY_PATH, cafeTablesPath, dealAgentOn, dealItemsOn, gigScopeOn, homeSearchesOn, itemDealsOn, learningOn, MEMORY_PATH, TABLES_PATH, TAKEN_CARE_OF_PATH, takenCareOfOn, WEEK_PATH } from '@/lib/takenCareOf';

// The assistant's link buttons carry the apps' own addresses (pantopus://…), written by the server from one fixed
// catalog (backend/services/ai/appGuide.js, SCREENS). The phones open them with their deep-link routers; this is the
// web's router for the same catalog.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const one = (pattern: string) => new RegExp(`^${pattern}$`);
const PLACE_SECTIONS = new Set(['today', 'your-home', 'risk', 'block', 'money', 'civic']);
// A Christmas card picture's id ("christmas-2026-16").
const DESIGN = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** The assistant's own page: a button that would only open the page it is on is left out there. */
export const ASSISTANT_PATH = '/app/chat/ai-assistant';

// Screens that are one fixed page.
const FIXED: Record<string, string> = {
  pickup: '/pickup',
  today: '/app/today',
  place: '/app/place',
  // Pulse is the feed; `nearby` has been "Verified homes nearby" since November 7.
  feed: '/app/feed',
  nearby: '/app/nearby',
  connections: '/app/connections',
  plans: '/app/plans',
  'plans/new': '/app/plans/new',
  mailbox: '/app/mailbox/personal',
  'mailbox/cards': '/app/mailbox/cards',
  cards: '/cards',
  wallet: '/app/wallet',
  'settings/payments': '/app/settings/payments',
  'settings/notifications': '/app/settings/notifications',
  notifications: '/app/notifications',
  'mailbox/vacation': '/app/mailbox/travel',
  chat: '/app/chat',
  assistant: ASSISTANT_PATH,
};

// The phones' two assistant pages, which the web has while `taken_care_of` is on.
const TAKEN_CARE_OF: Record<string, string> = {
  'settings/memory': MEMORY_PATH,
  'settings/rules': TAKEN_CARE_OF_PATH,
};

function pageFor(path: string, query: URLSearchParams): string | null {
  // Its item in Needs you is there only while `your_week` is on; the page itself checks both switches.
  if (path === 'week') return takenCareOfOn() ? WEEK_PATH : null;
  // One of two trips, by its id: that says nothing to whoever reads the address.
  if (path === 'away') return takenCareOfOn() ? `${AWAY_PATH}${new RegExp(`^${UUID}$`, 'i').test(query.get('id') ?? '') ? `?id=${query.get('id')}` : ''}` : null;
  if (TAKEN_CARE_OF[path]) return takenCareOfOn() ? TAKEN_CARE_OF[path] : null;
  // Who asked to connect, or to join a home: the list's own tab.
  const requests = query.get('tab') === 'requests' ? '?tab=requests' : '';
  if (path === 'connections') return `${FIXED[path]}${requests}`;
  if (path === 'mailbox/cards') {
    // One picture already picked.
    const design = (query.get('design') || '').toLowerCase();
    return DESIGN.test(design) ? `/app/mailbox/cards?design=${design}` : FIXED[path];
  }
  // Tax appeal, of one home when it names it.
  if (path === 'tax-appeal') return `/app/tax-appeal${new RegExp(`^${UUID}$`, 'i').test(query.get('home') ?? '') ? `?home=${query.get('home')}` : ''}`;
  // One suggestion's own thread: only the phones open it.
  if (path === 'assistant' && query.has('nudge')) return null;
  if (FIXED[path]) return FIXED[path];

  let m = path.match(one(`place/(${UUID})(?:/([a-z-]+))?`));
  if (m) {
    if (!m[2]) return `/app/place?home=${m[1]}`;
    return PLACE_SECTIONS.has(m[2]) ? `/app/place/${m[2]}?home=${m[1]}` : null;
  }
  m = path.match(one(`homes/(${UUID})/(dashboard|members|verify-postcard|waiting-room)`));
  if (m) return `/app/homes/${m[1]}/${m[2]}${m[2] === 'members' ? requests : ''}`;
  m = path.match(one(`homes/(${UUID})/tasks`));
  if (m) return `/app/homes/${m[1]}/tasks`;
  m = path.match(one(`homes/(${UUID})/tasks/(${UUID})`));
  if (m) return `/app/homes/${m[1]}/tasks/${m[2]}`;
  m = path.match(one(`posts/(${UUID})`));
  if (m) return `/app/feed/post/${m[1]}`;
  // The host's list of who asked to join is a part of the plan's own page.
  m = path.match(one(`plans/(${UUID})(/requests)?`));
  if (m) return `/app/plans/${m[1]}${m[2] ? '#requests' : ''}`;
  m = path.match(one(`chat/(${UUID})`));
  if (m) return `/app/chat/${m[1]}`;
  // One occasion's card (backend/services/cardSheet), on its own page.
  m = path.match(one('cards/([a-z][a-z-]{1,39})'));
  if (m) return `/cards/${m[1]}`;
  // A piece of mail opens in Me and moves to its own drawer once it loads (mailbox/[drawer]/layout.tsx).
  m = path.match(one(`mailbox/(${UUID})`));
  if (m) return `/app/mailbox/${m[1]}`;
  m = path.match(one(`mailbox/sent/(${UUID})`));
  if (m) return `/app/mailbox/sent/${m[1]}`;
  m = path.match(one(`moments/(${UUID})`));
  if (m) return `/app/moments/${m[1]}`;
  m = path.match(one(`support-trains/(${UUID})`));
  if (m) return `/app/support-trains/${m[1]}`;
  // A "What do you need?" request (Track A): the person's own page for it.
  m = path.match(one(`dispatch/(${UUID})`));
  if (m) return `/app/dispatch/${m[1]}`;
  // A street's Crew Day, by its share code.
  m = path.match(one('crew-day/([a-hjkmnp-z2-9]{8})'));
  if (m) return `/crew-day/${m[1]}`;
  // A business's private quote request, or the job it became (Track A).
  m = path.match(one(`business/(${UUID})/dispatch/(${UUID})`));
  if (m) return `/app/businesses/${m[1]}/dispatch/${m[2]}`;
  // A table at a café (contract 15), as whoever asked sees it and as the café does.
  m = path.match(one(`tables/(${UUID})`));
  if (m) return `${TABLES_PATH}/${m[1]}`;
  m = path.match(one(`business/(${UUID})/tables(?:/(${UUID}))?`));
  if (m) return `${cafeTablesPath(m[1])}${m[2] ? `/${m[2]}` : ''}`;
  // The deal agent's pages, while their switches are on: a task's bids side by side, one bid, a deal, and setting up a search.
  m = path.match(one(`gigs/(${UUID})/bids(?:/(${UUID}))?`));
  if (m) return !gigScopeOn() ? `/app/gigs/${m[1]}` : m[2] ? bidPath(m[1], m[2]) : bidsPath(m[1]);
  // An offer for discussion: it opens whatever the switch says, so that one under way can be read and ended. The server decides.
  m = path.match(one(`gigs/(${UUID})/talks/(${UUID})`));
  if (m) return talkPath(m[1], m[2]);
  m = path.match(one(`gigs/(${UUID})`));
  if (m) return `/app/gigs/${m[1]}`;
  // What was completed in a week or a month.
  if (path === 'taken-care-of/recap') {
    const [period, of] = [query.get('period') === 'week' ? 'week' : 'month', query.get('of') ?? ''];
    return dealAgentOn() || itemDealsOn() ? `/app/deals/recap?period=${period}${/^\d{4}-\d{2}-\d{2}$/.test(of) ? `&of=${of}` : ''}` : null;
  }
  if (path === 'deals/new') {
    const again = learningOn() && query.get('repeat') === '1' ? '?repeat=1' : '';
    if (query.get('role') === 'buyer') return itemDealsOn() ? `${FIND_ITEM_PATH}${again}` : null;
    if (!dealAgentOn()) return null;
    if (query.get('role') === 'poster') return again ? REPEAT_TASKS_PATH : null;
    return learningOn() && query.get('plan') === 'weekend' ? PLAN_PATH : `${FIND_WORK_PATH}${again}`;
  }
  // What it may learn from, and one remembered preference.
  if (path === 'settings/memory/learning') return learningOn() ? LEARNING_PATH : takenCareOfOn() ? MEMORY_PATH : null;
  // Something bought or sold (07-items-contract.md, section 11): its page, its seller's offers and questions, a discussion. The
  // newer pages only while their switch is on; a discussion opens whatever it says, so that one under way can be read and ended.
  m = path.match(one(`listings/(${UUID})(?:/(offers|ask)(?:/([a-z_]{1,40}))?)?`));
  if (m) return !m[2] || !dealItemsOn() ? listingPath(m[1]) : m[2] === 'offers' ? offersPath(m[1]) : askPath(m[1], m[3]);
  m = path.match(one(`listings/(${UUID})/talks/(${UUID})`));
  if (m) return itemTalkPath(m[1], m[2]);
  // A search of the home that this person joined (11-household-search-contract.md, section 5).
  m = path.match(one(`home-searches/(${UUID})`));
  if (m) return homeSearchesOn() ? homeSearchPath(m[1]) : null;
  m = path.match(one(`settings/memory/(${UUID})`));
  if (m) return learningOn() ? preferencePath(m[1]) : takenCareOfOn() ? MEMORY_PATH : null;
  m = path.match(one(`deals/(${UUID})`));
  if (m) return dealAgentOn() || itemDealsOn() ? dealPath(m[1]) : null;
  // One order in a business's own queue.
  m = path.match(one(`business/(${UUID})/orders/(${UUID})`));
  if (m) return `/app/businesses/${m[1]}/dashboard?tab=orders&order=${m[2]}`;
  // One of a business's own pages, under an answer of Ask inside it.
  m = path.match(one(`business/(${UUID})/page/([a-z-]{1,20})`));
  // Two of its pages that aren't tabs: a day's visits with who answered, and the waiting list.
  const day = query.get('day') ?? '';
  if (m && m[2] === 'move-day') return `/app/scheduling/bookings/move-day?ot=business&oid=${m[1]}${/^\d{4}-\d{2}-\d{2}$/.test(day) ? `&day=${day}` : ''}`;
  if (m && m[2] === 'waiting-list') return `/app/scheduling/waitlist?ot=business&oid=${m[1]}`;
  if (m) return isBusinessTabKey(m[2]) ? businessTabHref(m[1], m[2]) : null;
  // A business's public page, by its username.
  m = path.match(one('business/([a-z0-9_.-]{1,60})'));
  if (m) return `/b/${m[1]}`;
  // What waits with businesses: a business's new orders, an order's pickup code, a bill, and the hub's segments.
  m = path.match(one(`businesses/(${UUID})/orders`));
  // Several refunds asked for: the list that holds just those.
  if (m) return `/app/businesses/${m[1]}/dashboard?tab=orders${query.get('status') === 'refund_asks' ? '&view=refunds' : ''}`;
  m = path.match(one(`(order|invoice)/(${UUID})`));
  if (m) return m[1] === 'order' ? `/app/orders/${m[2]}` : `/app/invoice/${m[2]}`;
  if (path === 'activity') {
    const tab = query.get('tab');
    return activityHref(isActivityTab(tab) ? tab : undefined);
  }
  return null;
}

/**
 * The web page one of the apps' addresses opens (pantopus://settings/notifications → /app/settings/notifications),
 * or null where the web has no such screen (the phones' identity check, their memory and rules lists while
 * `taken_care_of` is off, anything this build doesn't know) or the screen belongs to a feature that is hidden for the launch. A button is drawn only
 * for an address this answers, so none leads nowhere.
 */
export function webPathForAppLink(url: string | null | undefined): string | null {
  const match = /^pantopus:\/\/([^?#]*)(?:\?([^#]*))?$/i.exec((url ?? '').trim());
  if (!match) return null;
  const path = match[1].toLowerCase().replace(/\/+$/, '');
  const page = pageFor(path, new URLSearchParams(match[2] || ''));
  if (!page) return null;
  return isLaunchCutPath(page.split(/[?#]/)[0]) ? null : page;
}
