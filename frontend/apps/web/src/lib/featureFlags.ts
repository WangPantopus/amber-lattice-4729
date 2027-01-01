const DISABLED_VALUES = ['0', 'false', 'off', 'disabled'];
const PRODUCTION_ENVS = ['production', 'prod'];

function isProductionRuntime(): boolean {
  const runtimeEnv = (
    process.env.NEXT_PUBLIC_APP_ENV ||
    process.env.VERCEL_ENV ||
    process.env.NODE_ENV ||
    ''
  ).toLowerCase();
  return PRODUCTION_ENVS.includes(runtimeEnv);
}

function defaultIdentityFeatureEnabled(): boolean {
  return !isProductionRuntime();
}

function enabled(value: string | undefined, defaultValue = defaultIdentityFeatureEnabled()): boolean {
  if (value == null || value === '') return defaultValue;
  return !DISABLED_VALUES.includes(value.toLowerCase());
}

const defaultEnabled = defaultIdentityFeatureEnabled();
const identityFirewall = enabled(process.env.NEXT_PUBLIC_IDENTITY_FIREWALL_ENABLED, defaultEnabled);
const persona = identityFirewall && enabled(process.env.NEXT_PUBLIC_PERSONA_ENABLED, defaultEnabled);
const personaBroadcast = persona && enabled(process.env.NEXT_PUBLIC_PERSONA_BROADCAST_ENABLED, defaultEnabled);
const personaPaidMemberships = persona && enabled(process.env.NEXT_PUBLIC_PERSONA_PAID_MEMBERSHIPS_ENABLED, false);

// First-launch scope (founder direction, 2026-09-27; Mailbox 2026-10-09). These
// features are hidden for the first launch; their code stays. A feature is OFF in every
// environment unless its key is listed in NEXT_PUBLIC_LAUNCH_FEATURES
// (comma-separated, or "all"), e.g. NEXT_PUBLIC_LAUNCH_FEATURES=marketplace.
// The same keys drive the backend (LAUNCH_FEATURES) and the native apps.
export const LAUNCH_FEATURE_KEYS = [
  'beacon', // 1. Beacon and creator tools
  'personas', // 2. Personas and identity switching
  'marketplace', // 3. Marketplace
  'open_gigs', // 4. Open Gigs marketplace
  'public_scheduling', // 5. Public scheduling for general businesses
  'business_directory', // 6. General business directory
  'household_extras', // 7. Polls, packages, pet section, family calendar, bill management
  'mail_extras', // 8. Letters, e-signing, community mail, event invitations by mail
  'gift_funds', // 9. Support Train gift funds (no app can take a contribution yet)
  'mailbox', // 10. The digital Mailbox (October 9); the Mail tab becomes Messages
  'pulse_redesign', // 11. The Pulse redesign, paused for launch (October 15); the web has no redesign screens
  'holiday_cards', // 12. Christmas cards sent through Mail (October 30); needs `mailbox` on too
  'card_table', // 13. The Christmas card on the table (November 6); needs `mailbox` and `holiday_cards` on too
  'holiday_card_memories', // 14. A card's own photo and voice greeting (November 10); needs `mailbox` on too
] as const;

export type LaunchFeatureKey = (typeof LAUNCH_FEATURE_KEYS)[number];

export function parseLaunchFeatures(raw: string | undefined): Set<LaunchFeatureKey> {
  const listed = (raw || '')
    .split(',')
    .map((key) => key.trim().toLowerCase())
    .filter(Boolean);
  if (listed.includes('all')) return new Set(LAUNCH_FEATURE_KEYS);
  return new Set(LAUNCH_FEATURE_KEYS.filter((key) => listed.includes(key)));
}

const enabledLaunchFeatures = parseLaunchFeatures(process.env.NEXT_PUBLIC_LAUNCH_FEATURES);

// Scheduling, and the owner's side of taking money for it. `public_scheduling` is the one switch: with it on, both are on
// in production too, unless their own variable says "0". What a customer pays to book is never a setting of this build:
// the server says it on each service (confirmUtils.bookableHere).
const schedulingDefault = defaultEnabled || enabledLaunchFeatures.has('public_scheduling');
const scheduling = enabled(process.env.NEXT_PUBLIC_SCHEDULING_ENABLED, schedulingDefault);
const schedulingPaid =
  scheduling && enabled(process.env.NEXT_PUBLIC_SCHEDULING_PAID_ENABLED, schedulingDefault);

export const webFeatureFlags = {
  identityFirewall,
  persona,
  personaBroadcast,
  personaPaidMemberships,
  scheduling,
  schedulingPaid,
};

export const launchFeatures = {
  beacon: enabledLaunchFeatures.has('beacon'),
  personas: enabledLaunchFeatures.has('personas'),
  marketplace: enabledLaunchFeatures.has('marketplace'),
  openGigs: enabledLaunchFeatures.has('open_gigs'),
  publicScheduling: enabledLaunchFeatures.has('public_scheduling'),
  businessDirectory: enabledLaunchFeatures.has('business_directory'),
  householdExtras: enabledLaunchFeatures.has('household_extras'),
  mailExtras: enabledLaunchFeatures.has('mail_extras'),
  giftFunds: enabledLaunchFeatures.has('gift_funds'),
  mailbox: enabledLaunchFeatures.has('mailbox'),
  holidayCards: enabledLaunchFeatures.has('holiday_cards'),
  // The Christmas card on the table: never on without the two keys it builds on.
  cardTable: enabledLaunchFeatures.has('card_table') && enabledLaunchFeatures.has('holiday_cards') && enabledLaunchFeatures.has('mailbox'),
  // A card's own photo and voice greeting. The apps also ask the server (GET /api/mailbox/cards `media`).
  holidayCardMemories: enabledLaunchFeatures.has('holiday_card_memories') && enabledLaunchFeatures.has('mailbox'),
  // The profile with sources: on everywhere, with no key (the founder, November 24: "if they are built and merged they
  // should be available"). The profile asks GET /api/profile-page and draws today's page whenever the server answers
  // anything else: the backend's PROFILE_SOURCES=0 (its emergency off) or an older server.
  profileSources: true,
};

// Pages that exist only for a hidden feature, matched against the pathname.
// Each row is [feature on?, pattern]; a surface of two features needs both.
// The middleware turns direct entry away, and in-app links built from server
// data (notifications, search results) skip these pages. Pages that stay are
// deliberately absent: task detail (/app/gigs/<id>), business pages, invoices,
// packages and payouts.
const LAUNCH_CUT_ROUTES: ReadonlyArray<readonly [boolean, RegExp]> = [
  // #1 Beacon: the Beacon directory, audience management and creator inbox.
  [launchFeatures.beacon, /^\/app\/(?:beacons|audience)(?:\/|$)/],
  // #1 + #2: My Beacon, broadcasts, paid follow and public persona pages.
  [launchFeatures.beacon && launchFeatures.personas, /^\/(?:app\/)?persona(?:\/|$)|^\/(?:@|%40)/i],
  // #2 Personas: the Identity Center and view-as.
  [launchFeatures.personas, /^\/app\/identity(?:\/|$)/],
  // #2 + #4: Professional mode, a second public profile for open gig work.
  [launchFeatures.personas && launchFeatures.openGigs, /^\/app\/professional(?:\/|$)/],
  // #3 Marketplace. The page of an item whose buyer's card is held stays: it opens for its two people alone, who can still confirm or cancel it.
  [launchFeatures.marketplace, /^\/app\/(?:marketplace(?!\/[0-9a-f-]{36}\/handover\/[0-9a-f-]{36}\/?$)|my-listings|saved-listings|listing-offers)(?:\/|$)/i],
  [launchFeatures.marketplace, /^\/(?:listing|listings|marketplace)(?:\/|$)/],
  // #4 Open Gigs: browse, composers, bookmarks and bids.
  [launchFeatures.openGigs, /^\/app\/gigs(?:\/new|\/saved)?\/?$/],
  // Editing reopens the open-post composer; task detail and review stay.
  [launchFeatures.openGigs, /^\/app\/gigs\/[^/]+\/edit\/?$/],
  [launchFeatures.openGigs, /^\/app\/gigs-v2(?:\/new)?\/?$/],
  [launchFeatures.openGigs, /^\/app\/(?:my-bids|offers)(?:\/|$)/],
  // Compare bids, an offer for discussion, and the deal agent's pages about tasks (each is behind its own switch too).
  [launchFeatures.openGigs, /^\/app\/gigs\/[^/]+\/(?:bids|talks)(?:\/|$)|^\/app\/deals\/(?:find-work|plan-weekend|repeat-tasks)(?:\/|$)/],
  // Its page for something to buy, and its pages that are about a task or an item: they need the one or the other, as on the phones.
  [launchFeatures.marketplace, /^\/app\/deals\/find-item(?:\/|$)/],
  [launchFeatures.openGigs || launchFeatures.marketplace, /^\/app\/deals(?:\/|$)/],
  [launchFeatures.openGigs, /^\/gigs(?:\/new)?\/?$/],
  // #5 Public scheduling; its invoices, packages and payouts pages stay.
  [launchFeatures.publicScheduling, /^\/app\/scheduling(?:\/(?!(?:invoices|packages|my-packages)(?:\/|$)|payments\/?$)|$)/],
  [launchFeatures.publicScheduling, /^\/book(?:\/(?![^/]+\/packages\/)|$)|^\/booking(?:\/|$)/],
  // #5 + #7: the Home scheduling hub (household agenda, find-a-time polls).
  [launchFeatures.publicScheduling && launchFeatures.householdExtras, /^\/app\/homes\/[^/]+\/scheduling(?:\/|$)|^\/poll(?:\/|$)/],
  // #6 Business directory: the public one, open to anyone (/businesses and business pages stay).
  [launchFeatures.businessDirectory, /^\/businesses\/explore(?:\/|$)/],
  // #3 + #4 + #6: the Discover hub (business, task and listing rails).
  [launchFeatures.businessDirectory && launchFeatures.openGigs && launchFeatures.marketplace, /^\/app\/discover-hub(?:\/|$)/],
  // #7 Household extras, incl. the mailbox's package tracking and unboxing.
  [launchFeatures.householdExtras, /^\/app\/homes\/[^/]+\/(?:bills|calendar|packages|pets|polls)(?:\/|$)/],
  [launchFeatures.householdExtras, /^\/app\/mailbox\/(?:package|unboxing)(?:\/|$)/],
  // #4 + #7: a package's "Ask a neighbor" task post.
  [launchFeatures.openGigs && launchFeatures.householdExtras, /^\/app\/mailbox\/gig(?:\/|$)/],
  // #8 Mail extras, incl. Earn (offers and ad earnings that never reach the withdrawable wallet).
  [launchFeatures.mailExtras, /^\/app\/mailbox\/(?:certified|community|party|translation|earn)(?:\/|$)/],
  // #8 or #12, with #10: the page a letter's or a Christmas card's emailed link opens for someone not on Pantopus
  // (/open/<mail id>).
  [(launchFeatures.mailExtras || launchFeatures.holidayCards) && launchFeatures.mailbox, /^\/open(?:\/|$)/],
  // The public Christmas card pages, where the Christmas card ads send people (founder, November 13: open with
  // Christmas cards, without the rest of card_table).
  [launchFeatures.holidayCards && launchFeatures.mailbox, /^\/cards(?:\/|$)/],
  // #12 + #10: sending a Christmas card.
  [launchFeatures.holidayCards && launchFeatures.mailbox, /^\/app\/mailbox\/cards(?:\/|$)/],
  // #10 Mailbox: every mailbox page. The middleware sends the mailbox itself to Messages.
  // Postcard verification (/app/homes/<id>/verify-postcard) stays.
  [launchFeatures.mailbox, /^\/app\/mailbox(?:\/|$)/],
];

/** One item's own address. While the Marketplace is hidden, nothing links to it; an old link leads its buyer and its seller to what is still held, and anybody else to Place (marketplace/[id]/page.tsx). */
export const isItemPath = (pathname: string): boolean => /^\/app\/marketplace\/[0-9a-f-]{36}\/?$/i.test(pathname);

/** True when `path` opens a page of a feature hidden for the first launch. */
export function isLaunchCutPath(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return LAUNCH_CUT_ROUTES.some(([open, pattern]) => !open && pattern.test(pathname));
}

/**
 * Today's briefing without the rows of hidden features: mail signals while
 * Mailbox (#10) is off, and signals or actions that open a hidden page.
 */
export function withoutLaunchCutTodayRows<T extends {
  signals: ReadonlyArray<{ kind: string; action: { route: string } | null }>;
  actions: ReadonlyArray<{ route: string }>;
}>(today: T): T {
  const hidden = (route?: string | null) => !!route && isLaunchCutPath(route);
  return {
    ...today,
    signals: today.signals.filter((signal) => !(signal.kind === 'mail' && !launchFeatures.mailbox) && !hidden(signal.action?.route)),
    actions: today.actions.filter((action) => !hidden(action.route)),
  };
}

/**
 * True when a notification belongs to a hidden feature: the Audience stream
 * (#1) or a row whose resolved link opens a hidden page.
 */
export function isLaunchCutNotification(
  notification: { context?: string | null },
  path: string | null,
): boolean {
  if (!launchFeatures.beacon && notification.context === 'audience') return true;
  return !!path && isLaunchCutPath(path);
}
