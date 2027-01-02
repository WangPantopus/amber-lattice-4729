import { isLaunchCutNotification } from '@/lib/featureFlags';
import { webPathForAppLink } from '@/lib/appLinks';
import { takenCareOfOn } from '@/lib/takenCareOf';
import { handoverPath } from '@/components/deals/items/paths';

type NotificationTarget = { type?: string; metadata?: Record<string, unknown> | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// The assistant's brief and nudges open the apps' assistant thread
// (pantopus://assistant?nudge=<id>), which the web doesn't have. Its yearly
// memory review (pantopus://settings/memory) and a standing rule's notices
// (pantopus://settings/rules, a plan or Today) have their pages here while
// `taken_care_of` is on: What Pantopus remembers and Taken care of. The server
// leaves the same ones out of the web's lists and counts; this catches live ones.
const APP_ONLY_TYPES = new Set(['assistant_brief', 'assistant_nudge']);
const TAKEN_CARE_OF_TYPES = new Set(['assistant_memory_review', 'assistant_rule']);
// A table at a café (contract 15): the same address opens it on the phones and here.
const TABLE_TYPES = new Set(['table_request', 'table_answer', 'table_let_go']);
// About a refund (contract 14): the order, for whoever asked and for the shop's team.
const REFUND_TYPES = new Set(['order_refund_answer', 'order_refund_asked']);
// About a reservation (docs/product/deal-agent/09-commitment-contract.md, section 7): the bids for the poster, the task for the helper.
const RESERVED_TYPES = new Set(['bid_reserved']);
// How somebody's identity check ended (docs/product/deal-agent/21-hiring-hold-contract.md): the instruction or the search for work it was for.
const IDENTITY_TYPES = new Set(['identity_check']);

/** True when the web leaves a notification out: one only the apps open, or one of a feature hidden for the launch. */
export function isHiddenOnWeb(notification: NotificationTarget & { link?: string | null; context?: string | null }): boolean {
  if (notification.type && APP_ONLY_TYPES.has(notification.type)) return true;
  if (notification.type && TAKEN_CARE_OF_TYPES.has(notification.type) && !takenCareOfOn()) return true;
  return isLaunchCutNotification(notification, resolveWebNotificationPath(notification.link, notification));
}

export function resolveWebNotificationPath(link: string | null | undefined, notification?: NotificationTarget): string | null {
  // The old dashboard link remains usable by older clients. Current clients
  // resolve task notifications through the exact current-permission detail page.
  if (notification?.type === 'task_assigned' || notification?.type === 'task_completed') {
    const home = notification.metadata?.home_id;
    const task = notification.metadata?.task_id;
    if (typeof home === 'string' && uuid.test(home) && typeof task === 'string' && uuid.test(task)) {
      return `/app/homes/${home.toLowerCase()}/tasks/${task.toLowerCase()}`;
    }
  }
  // A reviewer's request for more opens the claim's upload page, which shows
  // the note (the apps open the claim's waiting room from the link). Older
  // notices name no claim and go to My Homes, which lists it.
  if (notification?.type === 'ownership_claim_needs_more_info') {
    const home = notification.metadata?.home_id;
    const claim = notification.metadata?.claim_id;
    if (typeof home === 'string' && uuid.test(home) && typeof claim === 'string' && uuid.test(claim)) {
      const page = notification.metadata?.claim_type === 'resident' ? 'verify-residency' : 'claim-owner/evidence';
      return `/app/homes/${home.toLowerCase()}/${page}?claimId=${claim.toLowerCase()}`;
    }
    return '/app/homes';
  }
  // A person is looking at an owner's claim (VERIFY2): the claim's own page says where it stands. The link's dashboard is closed to a
  // claimant who has no way into the home yet.
  if (notification?.type === 'home_owner_check_person') {
    const home = notification.metadata?.home_id;
    const claim = notification.metadata?.claim_id;
    if (typeof home === 'string' && uuid.test(home) && typeof claim === 'string' && uuid.test(claim)) {
      return `/app/homes/${home.toLowerCase()}/claim-owner/evidence?claimId=${claim.toLowerCase()}`;
    }
  }
  // A claim that was not approved grants no Home access, so its dashboard
  // link (kept for the native routers) can't show it. My Homes lists the
  // claim with its next step.
  if (notification?.type === 'ownership_claim_rejected') {
    return '/app/homes';
  }
  // A business verification decision opens the business's verification page,
  // where its documents and their history are (the apps open the business).
  if (notification?.type === 'business_verification_approved' || notification?.type === 'business_verification_rejected') {
    const business = notification.metadata?.business_user_id;
    if (typeof business === 'string' && uuid.test(business)) return `/app/business/${business.toLowerCase()}/settings/legal`;
  }
  // About a held card, while the Marketplace is closed: it goes out as a payment's, and opens what it is about (its two people alone can).
  if (notification?.type === 'payment' && link?.trim() === '/app/wallet') {
    const listing = notification.metadata?.listingId;
    const offer = notification.metadata?.offerId;
    if (typeof listing === 'string' && uuid.test(listing) && typeof offer === 'string' && uuid.test(offer)) return handoverPath(listing.toLowerCase(), offer.toLowerCase());
  }
  if (!link) return null;
  const trimmed = link.trim();
  if (!trimmed) return null;

  // Stored Support Train notices used this exact custom-scheme API-style path.
  // Keep all other non-web schemes rejected.
  const legacySupport = trimmed.match(/^pantopus:\/\/activities\/support-trains\/([^/?#]+)$/i);
  if (legacySupport && uuid.test(legacySupport[1])) return `/app/support-trains/${legacySupport[1]}`;

  // A rule's or the memory review's notice carries an address from the assistant's own catalog.
  if (notification?.type && TAKEN_CARE_OF_TYPES.has(notification.type)) return webPathForAppLink(trimmed);

  // These come with either address: the app's own, or the website's, which goes on below.
  if (notification?.type && (REFUND_TYPES.has(notification.type) || TABLE_TYPES.has(notification.type) || RESERVED_TYPES.has(notification.type) || IDENTITY_TYPES.has(notification.type)) && webPathForAppLink(trimmed)) return webPathForAppLink(trimmed);

  const path = extractPath(trimmed);
  if (!path || !safeInternalPath(path)) return null;

  // Stored rows keep links to pages that live elsewhere on web: the host
  // booking detail is under /app/scheduling, a received invoice at /app/invoice.
  const bookingMatch = path.match(/^\/app\/profile\/schedule\/bookings\/([^/?#]+)/i);
  if (bookingMatch && uuid.test(bookingMatch[1])) {
    return `/app/scheduling/bookings/${bookingMatch[1]}${path.slice(bookingMatch[0].length)}`;
  }
  const invoiceMatch = path.match(/^\/app\/invoices\/([^/?#]+)/i);
  if (invoiceMatch && uuid.test(invoiceMatch[1])) {
    return `/app/invoice/${invoiceMatch[1]}${path.slice(invoiceMatch[0].length)}`;
  }

  // A letter link (/app/mailbox/<id>) opens the letter in Me, which moves to
  // the letter's own drawer once it loads. A Home letter's deleted or
  // dismissed notice already knows its drawer: Home.
  const letterMatch = path.match(/^\/(?:app\/)?mailbox\/([^/?#]+)(?=$|[?#])/i);
  if (letterMatch && uuid.test(letterMatch[1]) && notification?.type === 'home_mail_removed') {
    return `/app/mailbox/home/${letterMatch[1].toLowerCase()}`;
  }

  // An offer for discussion on a task, for its two people (docs/product/deal-agent/05-negotiation-contract.md, section 12).
  const talkMatch = path.match(/^\/gigs\/([^/?#]+)\/talks\/([^/?#]+)\/?$/i);
  if (talkMatch && uuid.test(talkMatch[1]) && uuid.test(talkMatch[2])) return `/app/gigs/${talkMatch[1].toLowerCase()}/talks/${talkMatch[2].toLowerCase()}`;

  // A private request for one more visit, for its two people.
  const requestMatch = path.match(/^\/gigs\/requests\/([^/?#]+)\/?$/i);
  if (requestMatch && uuid.test(requestMatch[1])) return `/app/gigs/requests/${requestMatch[1].toLowerCase()}`;

  // An order's own page for whoever placed it, and the business's queue at that order for its team (Wave D).
  const orderMatch = path.match(/^\/order\/([^/?#]+)/i);
  if (orderMatch && uuid.test(orderMatch[1])) return `/app/orders/${orderMatch[1].toLowerCase()}`;
  const queueMatch = path.match(/^\/app\/businesses\/([^/?#]+)\/orders\/([^/?#]+)/i);
  if (queueMatch && uuid.test(queueMatch[1]) && uuid.test(queueMatch[2])) {
    return `/app/businesses/${queueMatch[1].toLowerCase()}/dashboard?tab=orders&order=${queueMatch[2].toLowerCase()}`;
  }

  // The apps' Pulse is /app/pulse; the web's is the Nearby tab's feed.
  const pulse = path.match(/^\/app\/pulse(?=$|[?#])/i);
  if (pulse) return `/app/feed${path.slice(pulse[0].length)}`;

  if (path.startsWith('/app/')) return path;

  const postMatch = path.match(/^\/posts?\/([^/?#]+)/i);
  if (postMatch) {
    const suffix = path.slice(postMatch[0].length);
    return `/app/feed/post/${postMatch[1]}${suffix}`;
  }

  // A conversation in the apps' vocabulary (a person was paid or declined a request: money loop) opens it on the web.
  const chatMatch = path.match(/^\/chat\/([^/?#]+)/i);
  if (chatMatch && uuid.test(chatMatch[1])) return `/app/chat/${chatMatch[1].toLowerCase()}${path.slice(chatMatch[0].length)}`;

  const listingMatch = path.match(/^\/(?:listings?|marketplace)\/([^/?#]+)/i);
  if (listingMatch && uuid.test(listingMatch[1])) {
    const suffix = path.slice(listingMatch[0].length);
    return `/app/marketplace/${listingMatch[1]}${suffix}`;
  }

  // Plain plan notices open the member view. Invitation tokens and payment links
  // keep their existing public handlers. The host's request list is in the plan.
  const plan = path.match(/^\/plans\/([^/?#]+)(\/requests)?\/?$/i);
  // Somebody who asks through the shared link waits there too (the phones open Who's coming by the same link).
  const asks = plan?.[2] || notification?.type === 'plan_guest_waiting';
  if (plan && uuid.test(plan[1])) return `/app/plans/${plan[1]}${asks ? '#requests' : ''}`;

  // Older Home notices linked to pages the web never had: /homes/:id/ownership
  // (the Owners page) and /homes/:id/occupants (the Members page).
  const legacyHome = path.match(/^\/homes\/([^/?#]+)\/(ownership|occupants)(?=$|[?#])/i);
  if (legacyHome) {
    const page = legacyHome[2].toLowerCase() === 'ownership' ? 'owners' : 'members';
    return `/app/homes/${legacyHome[1]}/${page}${path.slice(legacyHome[0].length)}`;
  }
  if (path.startsWith('/homes/')) return `/app${path}`;

  // Job links use the mobile deep-link vocabulary — bare hosts with no
  // /app prefix (the mobile routers discard an unknown `app` host).
  // Mail Day: '/mailbox' → the web mailbox surface.
  if (path === '/mailbox' || path.startsWith('/mailbox/') || path.startsWith('/mailbox?')) {
    return `/app${path}`;
  }
  // Tax appeal of one home: '/tax-appeal' by itself is the website's own free page.
  const taxAppeal = path.match(/^\/tax-appeal\?home=([0-9a-f-]+)$/i);
  if (taxAppeal && uuid.test(taxAppeal[1])) return `/app/tax-appeal?home=${taxAppeal[1].toLowerCase()}`;
  // Place: '/place?section=money' → the web group-detail route.
  // Today's section is the Today tab (one Today, 2026-12-03).
  if (path === '/place' || path.startsWith('/place?')) {
    const section = path.match(/[?&]section=([a-z-]+)/i);
    if (section?.[1].toLowerCase() === 'today') return '/app/today';
    return section ? `/app/place/${section[1]}` : '/app/place';
  }
  // ...and the apps' section paths, e.g. the calendar signal's '/place/today'.
  const placeSection = path.match(/^\/place\/([a-z-]+)(?=$|[?#])/i);
  if (placeSection?.[1].toLowerCase() === 'today') return `/app/today${path.slice(placeSection[0].length)}`;
  if (placeSection) return `/app/place/${placeSection[1]}${path.slice(placeSection[0].length)}`;

  return path;
}

function extractPath(link: string) {
  if (link.startsWith('/')) return safeInternalPath(link) ? link : null;
  try {
    const parsed = new URL(link);
    if (!['https:', 'http:'].includes(parsed.protocol)) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function safeInternalPath(path: string): boolean {
  try {
    const decoded = decodeURIComponent(path);
    return decoded.startsWith('/') && !decoded.startsWith('//')
      && !/[\\\u0000-\u001f\u007f]/.test(decoded);
  } catch { return false; }
}
