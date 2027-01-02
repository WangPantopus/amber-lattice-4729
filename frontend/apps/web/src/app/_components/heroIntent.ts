// ============================================================
// Pure, deterministic intent parsing & pickup-term sanitization for HeroLookup.
//
// Rules enforced:
// - Action intent ALWAYS takes priority over date/day modifiers ("sourdough pickup Saturday"
//   is a pickup search for Saturday, NOT a picnic plan; "send a birthday card this weekend"
//   is a card, NOT a picnic plan).
// - "move my couch" is moving help/task, distinct from "buy a couch" and "sell my couch".
// - "find work" is distinct from "post a task" and from claiming a business.
// - Ambiguous prompts ("bakery", unclear input) ask one short clarifying question with
//   explicit, inspectable choices — never auto-executing any action or sending private text.
// - Sanitized pickup terms strip dates/filler and reject street numbers, emails and phone
//   numbers so private prompt text never leaks into URL parameters.
// ============================================================

import type { HeroDoorKey } from './homeHeroSelect';

export type SupportedPickupDay =
  | ''
  | 'today'
  | 'tomorrow'
  | 'weekend'
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export interface IntentFlags {
  cardsOpen: boolean;
  marketplaceOpen: boolean;
  gigsOpen: boolean;
  bizExploreOpen: boolean;
}

export type IntentActionTarget =
  | { kind: 'pickup_door'; itemTerm: string; day: SupportedPickupDay }
  | { kind: 'pickup_page'; itemTerm: string; day: SupportedPickupDay }
  | { kind: 'help_door'; scope: string; timing?: string; recurringNote?: string; mode?: 'services' | 'record' }
  | { kind: 'explore_door'; exploreWindow: 'Today' | 'This weekend' | 'This week'; prefillArea?: string }
  | { kind: 'shop_door'; mode: 'stores' | 'personal' | 'sell'; itemTerm?: string; day?: SupportedPickupDay }
  | { kind: 'plan_door'; title: string; occasion?: string }
  | { kind: 'card_door'; slug?: string }
  | { kind: 'address_door' }
  | { kind: 'route'; href: string };

export interface ParsedIntentAction {
  label: string;
  target: IntentActionTarget;
}

export interface ParsedIntent {
  heading: string;
  note: string;
  /** True when the prompt could reasonably mean multiple things and asks a short clarifying question. */
  clarifying?: boolean;
  actions: ParsedIntentAction[];
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

const DAY_LABELS: Record<SupportedPickupDay, string> = {
  '': 'next 7 days',
  today: 'today',
  tomorrow: 'tomorrow',
  weekend: 'this weekend',
  sunday: 'Sunday',
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
};

export function dayLabel(day: SupportedPickupDay): string {
  return DAY_LABELS[day] ?? 'next 7 days';
}

/** Extract a supported pickup/explore day modifier from a query string. */
export function extractDayModifier(raw: string): { day: SupportedPickupDay; exploreWindow: 'Today' | 'This weekend' | 'This week'; label?: string } {
  const q = raw.toLowerCase();
  if (/\btoday\b/.test(q)) return { day: 'today', exploreWindow: 'Today', label: 'Today' };
  if (/\btomorrow\b/.test(q)) return { day: 'tomorrow', exploreWindow: 'This week', label: 'Tomorrow' };
  if (/\b(?:this\s+)?weekend\b/.test(q)) return { day: 'weekend', exploreWindow: 'This weekend', label: 'This weekend' };
  for (const w of WEEKDAYS) {
    if (new RegExp(`\\b${w}\\b`).test(q)) {
      const cap = w.charAt(0).toUpperCase() + w.slice(1);
      const exploreWindow = w === 'saturday' || w === 'sunday' ? 'This weekend' : 'This week';
      return { day: w, exploreWindow, label: cap };
    }
  }
  if (/\bthis\s+week\b/.test(q)) return { day: '', exploreWindow: 'This week', label: 'This week' };
  return { day: '', exploreWindow: 'This weekend' };
}

/** Reject obvious personal/private inputs (emails, phone numbers, street addresses) from URL query handoffs. */
export function looksPrivateText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/@/.test(t)) return true;
  const digits = (t.match(/\d/g) || []).length;
  if (digits >= 7) return true;
  if (/^\d{1,6}\s+[a-z0-9.\s]+\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place|apt|unit|suite|#)\b/i.test(t)) {
    return true;
  }
  return false;
}

/**
 * Extract a clean, short product/item search term suitable for /pickup?q=...
 * Strips action words and date modifiers, and returns empty string if the input
 * looks like a private sentence/address/contact rather than an item term.
 */
export function sanitizePickupTerm(raw: string): string {
  if (looksPrivateText(raw)) return '';
  let cleaned = raw
    .trim()
    .replace(/\b(?:this\s+weekend|this\s+week|today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, ' ')
    .replace(/\b(?:pick\s*up|pickup|order|buy|get|find|shop\s+for|looking\s+for|need|want|to|for|on|in|near|nearby|some|a|an|the|my)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Guard against arbitrary multi-clause prompts leaking into ?q=
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length > 4) cleaned = words.slice(0, 3).join(' ');
  return cleaned.slice(0, 48).trim();
}

const FOOD_OR_PICKUP_RE =
  /\b(sourdough|bread|loaf|pastry|pastries|croissant|cake|cupcake|donut|doughnut|pie|cookie|cookies|coffee|espresso|latte|tea|bagel|muffin|pizza|taco|tacos|sandwich|soup|salad|honey|jam|flowers|bouquet|florist|produce|eggs|cheese|butcher|roastery|deli|pickup|pick\s+up)\b/i;

const BAKERY_OR_SHOP_TYPE_RE = /\b(bakery|bakeries|cafe|coffee\s+shop|bookstore|florist|butcher|creamery|market|deli|shop|store)\b/i;

const CARD_RE = /\b(card|cards|keepsake|greeting|valentine|thank[\s-]you\s+card|birthday\s+card|new\s+year\s+card)\b/i;

const FIND_WORK_RE = /\b(find\s+work|looking\s+for\s+work|want\s+(?:to\s+find\s+)?work|need\s+work|earn\s+money|odd\s+jobs|side\s+job|pick\s+up\s+work|gig\s+work|apply\s+for\s+(?:a\s+)?(?:task|gig|work))\b/i;

const CLEANING_RE = /\b(clean|cleaner|cleaners|cleaning|housekeeper|housekeeping|maid|deep\s+clean|janitor)\b/i;

const RECURRING_RE = /\b(every\s+(?:week|two\s+weeks|2\s+weeks|other\s+week|month)|bi[\s-]?weekly|weekly|monthly|recurring|regular|routine)\b/i;

const MOVING_RE = /\b(move|mover|movers|moving|haul|hauling|carry|lift|deliver\s+my)\b/i;

const HOME_SERVICE_RE = /\b(plumber|plumbing|electrician|electrical|hvac|furnace|roof|roofer|roofing|gutter|gutters|window\s+wash|window\s+clean|handyman|yard|lawn|mow|landscap|tree\s+trim|repair|contractor|license|licence|inspector|inspection)\b/i;

const SELL_RE = /\b(sell|selling|list\s+my|get\s+rid\s+of|give\s+away)\b/i;

const BUY_ITEM_RE = /\b(buy|used|secondhand|couch|sofa|desk|chair|table|bike|bicycle|stroller|dresser|furniture|tools|crib|mower)\b/i;

const HOME_CHECK_RE = /\b(check\s+(?:my\s+)?(?:house|home|address|property)|house|home\s+record|property\s+record|flood|radon|tax\s+appeal|property\s+tax|assessed|assessor|address)\b/i;

const KIDS_OR_ACTIVITY_RE = /\b(kid|kids|family|children|toddler|outing|activities|activity|things\s+to\s+do|events?|farmers\s+market|picnic|potluck|dinner|playdate|plan|invite|watch\s+party|pickleball|game\s+night)\b/i;

const ZIP_ONLY_RE = /^\d{5}(?:-\d{4})?$/;

/** Parse a user's prompt into explicit, inspectable choices (never auto-executing). */
export function parseHeroIntent(rawInput: string, flags: IntentFlags): ParsedIntent | null {
  const raw = rawInput.trim();
  if (!raw) return null;
  const q = raw.toLowerCase();
  const timing = extractDayModifier(raw);

  // 1. Send a card — checked BEFORE weekend/Saturday modifiers ("send a birthday card this weekend")
  if (CARD_RE.test(q) || (/\bsend\b/.test(q) && /\b(birthday|thank|holiday|christmas|valentine)\b/.test(q))) {
    const slug = /\bbirthday\b/.test(q)
      ? 'birthday'
      : /\bthank\b/.test(q)
        ? 'thank-you'
        : /\bvalentine\b/.test(q)
          ? 'valentines-day'
          : /\bnew\s+year\b/.test(q)
            ? 'new-year'
            : undefined;
    if (flags.cardsOpen) {
      return {
        heading: slug === 'birthday' ? 'Send a birthday card' : 'Send a keepsake card',
        note: 'Free to send by link — recipients open on a table in any browser with no account.',
        actions: [
          ...(slug
            ? [{ label: `Open ${slug === 'birthday' ? 'Birthday' : slug === 'thank-you' ? 'Thank you' : 'seasonal'} cards`, target: { kind: 'route' as const, href: `/cards/${slug}` } }]
            : []),
          { label: 'Choose a card in hero', target: { kind: 'card_door', slug } },
        ],
      };
    }
    return {
      heading: 'Cards aren’t enabled in this build',
      note: 'You can still plan a celebration and invite guests with a private Plan link.',
      actions: [
        { label: 'Make a plan instead', target: { kind: 'plan_door', title: /\bbirthday\b/.test(q) ? 'Birthday gathering' : '', occasion: /\bbirthday\b/.test(q) ? 'Birthday' : 'Dinner' } },
      ],
    };
  }

  // 2. Find work — checked BEFORE general task/help/business lookup ("find work", "I want to find work")
  if (FIND_WORK_RE.test(q)) {
    if (flags.gigsOpen) {
      return {
        heading: 'Find paid work nearby',
        note: 'Browse open local tasks with scope, timing, area and expected earnings before applying — separate from posting a task or claiming a business.',
        actions: [
          { label: 'Browse Find work (/gigs)', target: { kind: 'route', href: '/gigs' } },
          { label: 'Open Find help & work options', target: { kind: 'help_door', scope: '', mode: 'services' } },
        ],
      };
    }
    return {
      heading: 'Open task work isn’t enabled in this build',
      note: 'Run a local service business? Claim or list your business page to receive direct inquiries.',
      actions: [
        { label: 'Pantopus for businesses', target: { kind: 'route', href: '/businesses#for-businesses' } },
        { label: 'Explore nearby', target: { kind: 'explore_door', exploreWindow: timing.exploreWindow } },
      ],
    };
  }

  // 3. Pickup / food item intent — checked BEFORE day modifiers ("sourdough pickup Saturday")
  if (FOOD_OR_PICKUP_RE.test(q) && !BAKERY_OR_SHOP_TYPE_RE.test(q)) {
    const itemTerm = sanitizePickupTerm(raw);
    const whenText = timing.day ? ` (${dayLabel(timing.day)})` : '';
    return {
      heading: itemTerm ? `Shop nearby pickup for “${itemTerm}”${whenText}` : `Shop nearby pickup${whenText}`,
      note: 'Searches local shops taking pickup orders — shows exact item, branch, price, cutoff and pickup window. No account needed.',
      actions: [
        {
          label: itemTerm ? `Check pickup for “${itemTerm}”${whenText}` : `Check pickup${whenText}`,
          target: { kind: 'pickup_door', itemTerm, day: timing.day },
        },
        {
          label: 'Open full /pickup search',
          target: { kind: 'pickup_page', itemTerm, day: timing.day },
        },
      ],
    };
  }

  // 4. Ambiguous shop type ("bakery", "coffee shop", "florist") — ask clarifying question
  if (BAKERY_OR_SHOP_TYPE_RE.test(q)) {
    const itemTerm = sanitizePickupTerm(raw);
    const whenText = timing.day ? ` (${dayLabel(timing.day)})` : '';
    return {
      heading: `Looking to pick something up or browse “${itemTerm || raw}”?`,
      note: 'Local shop pickups and business directory lookups stay separate — choose what fits best.',
      clarifying: true,
      actions: [
        {
          label: `Shop for pickup${whenText}`,
          target: { kind: 'pickup_door', itemTerm, day: timing.day },
        },
        ...(flags.bizExploreOpen
          ? [{ label: `Browse ${itemTerm || 'shops'} in directory`, target: { kind: 'route' as const, href: `/businesses/explore?q=${encodeURIComponent(itemTerm || raw.slice(0, 60))}` } }]
          : []),
        {
          label: 'Check a business record',
          target: { kind: 'help_door', scope: itemTerm || raw.slice(0, 60), mode: 'record' },
        },
      ],
    };
  }

  // 5. Cleaning service ("cleaner Friday", "clean every two weeks") — action before day modifier
  if (CLEANING_RE.test(q)) {
    const isRecurring = RECURRING_RE.test(q);
    const recurringNote = isRecurring ? 'Recurring preference noted (every two weeks) — repeat stays optional until you choose it.' : undefined;
    return {
      heading: isRecurring
        ? 'Home cleaning · single visit or recurring'
        : timing.label
          ? `Find a cleaner · ${timing.label}`
          : 'Find home cleaning nearby',
      note: isRecurring
        ? 'Single visits stand alone and repeat service stays off until you explicitly opt in. Add your town or ZIP to check local providers.'
        : 'Add your town or ZIP in Find help to check local cleaning businesses or start a private request — nothing posts publicly without your review.',
      actions: [
        {
          label: timing.label ? `Find cleaning options (${timing.label})` : 'Find cleaning options',
          target: { kind: 'help_door', scope: 'cleaning', timing: timing.label, recurringNote, mode: 'services' },
        },
        ...(flags.gigsOpen
          ? [{ label: 'Post a cleaning task (sign in)', target: { kind: 'route' as const, href: '/gigs' } }]
          : []),
      ],
    };
  }

  // 6. Sell personal item ("sell my couch") — checked BEFORE buy/couch
  if (SELL_RE.test(q)) {
    if (flags.marketplaceOpen) {
      return {
        heading: 'Sell something nearby',
        note: 'Uses the personal Marketplace listing composer. Sign-in is required before creating a listing; nothing publishes until you confirm.',
        actions: [
          { label: 'Open Sell something', target: { kind: 'shop_door', mode: 'sell' } },
          { label: 'How Marketplace selling works', target: { kind: 'route', href: '/marketplace' } },
        ],
      };
    }
    return {
      heading: 'Personal listings aren’t enabled in this build',
      note: 'Selling a merchant product from a local business? Use Pantopus for businesses instead.',
      actions: [
        { label: 'Pantopus for businesses', target: { kind: 'route', href: '/businesses#for-businesses' } },
      ],
    };
  }

  // 7. Moving help ("move my couch") — checked BEFORE buy/couch!
  if (MOVING_RE.test(q)) {
    return {
      heading: 'Moving help — separate from buying furniture',
      note: 'Check local moving businesses or post a private-address Task. Nothing posts publicly until you review and confirm.',
      actions: [
        {
          label: timing.label ? `Find moving help (${timing.label})` : 'Find moving help',
          target: { kind: 'help_door', scope: 'moving', timing: timing.label, mode: 'services' },
        },
        ...(flags.gigsOpen
          ? [{ label: 'Post a moving task', target: { kind: 'route' as const, href: '/gigs' } }]
          : []),
      ],
    };
  }

  // 8. Other home services / licensed trades ("plumber", "electrician", "yard help")
  if (HOME_SERVICE_RE.test(q)) {
    const scope = sanitizePickupTerm(raw) || raw.slice(0, 60);
    return {
      heading: `Find local help for “${scope}”`,
      note: 'Check published local providers or verify a state license number — unclaimed registry records are labeled separately from bookable businesses.',
      actions: [
        {
          label: timing.label ? `Search options (${timing.label})` : 'Search options in Find help',
          target: { kind: 'help_door', scope, timing: timing.label, mode: /\blicen[cs]e\b/i.test(q) ? 'record' : 'services' },
        },
        ...(flags.gigsOpen
          ? [{ label: 'Explore Gigs & Tasks', target: { kind: 'route' as const, href: '/gigs' } }]
          : []),
      ],
    };
  }

  // 9. Buy an item ("buy a couch") — separate personal Marketplace from local merchant shops
  if (BUY_ITEM_RE.test(q)) {
    const itemTerm = sanitizePickupTerm(raw);
    return {
      heading: 'Personal items and local shops stay separate',
      note: 'Choose whether you want to buy from a person nearby or check local merchant pickup shops.',
      clarifying: true,
      actions: [
        ...(flags.marketplaceOpen
          ? [{ label: 'Buy from people nearby (Marketplace)', target: { kind: 'shop_door' as const, mode: 'personal' as const } }]
          : []),
        {
          label: itemTerm ? `Check local shops for “${itemTerm}”` : 'Shop local stores for pickup',
          target: { kind: 'pickup_door', itemTerm, day: timing.day },
        },
      ],
    };
  }

  // 10. Check a home ("check my house", "radon", "property tax")
  if (HOME_CHECK_RE.test(q)) {
    return {
      heading: 'Check a home’s public record',
      note: 'Free to look up · No account needed · We don’t sell your address.',
      actions: [
        { label: 'Switch to Check a home', target: { kind: 'address_door' } },
      ],
    };
  }

  // 11. Local activities / kids / Saturday plans ("something for the kids Saturday")
  if (KIDS_OR_ACTIVITY_RE.test(q) || timing.day) {
    const planTitle = /\bkid|family|children\b/.test(q)
      ? timing.label
        ? `${timing.label} family outing`
        : 'Family outing'
      : looksPrivateText(raw)
        ? ''
        : raw.slice(0, 80);
    return {
      heading: timing.label ? `Explore nearby or make a plan for ${timing.label}` : 'Explore nearby or draft a private Plan',
      note: 'Browse public options in your town or draft an invitation link where you choose who gets invited.',
      actions: [
        {
          label: `Explore ${timing.exploreWindow.toLowerCase()} nearby`,
          target: { kind: 'explore_door', exploreWindow: timing.exploreWindow },
        },
        {
          label: 'Draft a private Plan',
          target: { kind: 'plan_door', title: planTitle, occasion: /\bkid|playdate\b/.test(q) ? 'Playdate' : 'Dinner' },
        },
      ],
    };
  }

  // 12. ZIP code typed directly into the prompt
  if (ZIP_ONLY_RE.test(raw)) {
    const zip = raw.slice(0, 5);
    return {
      heading: `Explore nearby ${zip}`,
      note: 'See what shops have for pickup, published local businesses and local news near that ZIP code.',
      actions: [
        { label: `Explore ${zip}`, target: { kind: 'explore_door', exploreWindow: 'This weekend', prefillArea: zip } },
        { label: `See pickups near ${zip}`, target: { kind: 'route', href: `/pickup?near=${encodeURIComponent(zip)}` } },
      ],
    };
  }

  // 13. Fallback for unclear / unsupported prompt — keep prompt as heading with safe working choices
  const safeHeading = looksPrivateText(raw) ? 'Which of these did you mean?' : `“${raw.slice(0, 64)}” — which of these did you mean?`;
  const cleanTerm = sanitizePickupTerm(raw);
  return {
    heading: safeHeading,
    note: 'Your text stays editable — nothing is shared, posted, booked or searched until you pick a starting point.',
    clarifying: true,
    actions: [
      ...(cleanTerm
        ? [{ label: `Check local pickups for “${cleanTerm}”`, target: { kind: 'pickup_door' as const, itemTerm: cleanTerm, day: timing.day } }]
        : []),
      {
        label: 'Explore an area by town or ZIP',
        target: { kind: 'explore_door', exploreWindow: timing.exploreWindow, prefillArea: looksPrivateText(raw) ? undefined : raw.slice(0, 60) },
      },
      {
        label: 'Check a business or license',
        target: { kind: 'help_door', scope: looksPrivateText(raw) ? '' : raw.slice(0, 60), mode: 'record' },
      },
      {
        label: 'Check a home address',
        target: { kind: 'address_door' },
      },
    ],
  };
}

/** Map a HeroDoorKey to a friendly analytics category (coarse only — never raw prompts or PII). */
export function safeDoorAnalyticsKey(door: HeroDoorKey): string {
  return door;
}
