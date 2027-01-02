import type { LucideIcon } from 'lucide-react';
import { Activity, CalendarDays, ClipboardList, Contact, FileCheck, Gift, Inbox, LayoutDashboard, Mailbox, Receipt, Route, Scale, ScanBarcode, ShoppingBag, Wallet } from 'lucide-react';
import { BusinessIcons } from '@/lib/icons';
import { isLaunchCutPath } from '@/lib/featureFlags';

// The business workspace's one list of tabs. The app sidebar and the dashboard's own tab bar both draw it, so a
// business shows the same sections, in the same order and to the same roles, wherever its owner looks.

export type BusinessTabKey =
  | 'overview'
  | 'profile'
  | 'file'
  | 'locations'
  | 'catalog'
  | 'registers'
  | 'pages'
  | 'inbox'
  | 'orders'
  | 'crew-days'
  | 'quotes'
  | 'bookings'
  | 'team'
  | 'reviews'
  | 'insights'
  | 'customers'
  | 'loyalty'
  | 'mail'
  | 'money'
  | 'invoices'
  | 'payments'
  | 'legal'
  | 'activity'
  | 'settings';

export interface BusinessTabAccess {
  hasAccess: boolean;
  isOwner: boolean;
  permissions: string[];
}

export interface BusinessTab {
  key: BusinessTabKey;
  label: string;
  /** The tab bar's shorter name, where it differs. */
  shortLabel?: string;
  icon: LucideIcon;
  /** Sections the sidebar separates with a line. */
  group: 'work' | 'people' | 'admin';
  /** Settings is drawn without the business accent in the sidebar, as it always was. */
  plain?: boolean;
  /** Who may open it: the same rule the tab's server route applies. */
  allowed: (access: BusinessTabAccess) => boolean;
  /** A server switch the tab waits for (shown only while it is on for the person). */
  flag?: 'business_file' | 'business_money' | 'business_insights_v2' | 'business_mail_campaigns' | 'loyalty' | 'registers';
  /** A switch that replaces the tab: while it is on, the tab gives way to the one that took it over. */
  hiddenWhen?: 'business_money';
  /** A shortcut: the section is a page of its own, outside the dashboard. Hidden while that page is (launch cuts). */
  page?: (businessId: string) => string;
}

export type BusinessTabFlags = Partial<Record<NonNullable<BusinessTab['flag']>, boolean>>;

const can = (permission: string) => (access: BusinessTabAccess) =>
  access.hasAccess && (access.isOwner || access.permissions.includes(permission));
const member = (access: BusinessTabAccess) => access.hasAccess;

export const BUSINESS_TABS: BusinessTab[] = [
  { key: 'overview', label: 'Overview', icon: BusinessIcons.overview, group: 'work', allowed: member },
  { key: 'profile', label: 'Profile', icon: BusinessIcons.profile, group: 'work', allowed: member },
  // F1 · Your business file: what the public record says, to confirm, fix or hide (business_file; GET/PATCH …/file).
  { key: 'file', label: 'Business file', icon: FileCheck, group: 'work', allowed: can('profile.edit'), flag: 'business_file' },
  { key: 'locations', label: 'Locations & Hours', shortLabel: 'Locations', icon: BusinessIcons.locations, group: 'work', allowed: member },
  { key: 'catalog', label: 'Catalog', icon: BusinessIcons.catalog, group: 'work', allowed: member },
  // Catalog & Hours → Registers (navigation simplification): the register connections (Square, Shopify, Stripe Products)
  // that the catalog's import opens, as a page of its own. `registers` is no switch: it is whether the dashboard's answer
  // carries the business's register summary and ordering (an older server doesn't). Whoever edits the catalog can look and
  // sync, as in the import; connecting stays catalog.manage (PosPanel).
  { key: 'registers', label: 'Registers', icon: ScanBarcode, group: 'work', allowed: can('catalog.edit'), flag: 'registers' },
  { key: 'pages', label: 'Pages', icon: BusinessIcons.pages, group: 'work', allowed: member },
  // The inbox's rooms answer only people who may answer for the business. The server lists inbox.reply for exactly
  // those (backend/utils/businessPermissions.js getUserAccess), so the tab never opens on a refusal.
  { key: 'inbox', label: 'Inbox', icon: Inbox, group: 'work', allowed: can('inbox.reply') },
  // Wave D: the counter's queue of pickup orders from the business's page (orders.manage). The server lists every
  // permission it knows, an owner's too, so a server without orders shows no tab.
  { key: 'orders', label: 'Orders', icon: ShoppingBag, group: 'work', allowed: (a) => a.hasAccess && a.permissions.includes('orders.manage') },
  // One crew's street days: a route of private bookings from one invitation (components/crew-day/crew). Any member works a
  // route; the server says what each may do on it.
  { key: 'crew-days', label: 'Crew Days', icon: Route, group: 'work', allowed: member },
  // Every quote the business sent, by where it stands. GET …/quotes reads with quotes.manage or finance.view.
  { key: 'quotes', label: 'Quotes', icon: ClipboardList, group: 'work', allowed: (a) => can('quotes.manage')(a) || can('finance.view')(a) },
  // The bookings inbox, on this business. The server lets every active member read it.
  { key: 'bookings', label: 'Bookings', icon: CalendarDays, group: 'work', allowed: member,
    page: (businessId) => `/app/scheduling/bookings?ot=business&oid=${encodeURIComponent(businessId)}` },
  { key: 'team', label: 'Team', icon: BusinessIcons.team, group: 'people', allowed: can('team.view') },
  { key: 'reviews', label: 'Reviews', icon: BusinessIcons.reviews, group: 'people', allowed: can('reviews.view') },
  { key: 'insights', label: 'Insights', icon: BusinessIcons.insights, group: 'people', allowed: can('insights.view') },
  // Wave F: the people the business knows, by first name, straight from the workspace (the same list Money's Customers
  // section shows). insights.view reads it (GET …/customers); money figures need finance.view on the server.
  { key: 'customers', label: 'Customers', icon: Contact, group: 'people', allowed: can('insights.view'), flag: 'business_insights_v2' },
  // Phase C1: the business's own punch card. `loyalty` is no switch: it is whether the server answered GET …/loyalty (an
  // older one can't), and who may read it is that route's rule.
  { key: 'loyalty', label: 'Punch card', icon: Gift, group: 'people', allowed: (a) => can('catalog.view')(a) || can('orders.manage')(a), flag: 'loyalty' },
  // Wave E: Mail & Offers, the business's mail campaigns to verified homes nearby and free notes to its own
  // customers (business_mail_campaigns; ads.view reads GET …/mail-campaigns, ads.manage writes).
  { key: 'mail', label: 'Mail & Offers', shortLabel: 'Mail & Offers', icon: Mailbox, group: 'people', allowed: can('ads.view'), flag: 'business_mail_campaigns' },
  // Wave A: Money brings invoices, payment links, the statement, customers and payouts together while any of the
  // business's money switches is on (business_money: GET /api/businesses/:id/money); Invoices and Payments give way.
  { key: 'money', label: 'Money', icon: BusinessIcons.payments, group: 'people', allowed: can('finance.view'), flag: 'business_money' },
  // Invoices are read with finance.view (backend/routes/businessMoney.js).
  { key: 'invoices', label: 'Invoices', icon: Receipt, group: 'people', allowed: can('finance.view'), hiddenWhen: 'business_money' },
  { key: 'payments', label: 'Payments', icon: BusinessIcons.payments, group: 'people', allowed: (a) => a.hasAccess && a.isOwner, hiddenWhen: 'business_money' },
  { key: 'legal', label: 'Legal', icon: Scale, group: 'admin', allowed: can('sensitive.view') },
  { key: 'activity', label: 'Activity', icon: Activity, group: 'admin', allowed: can('team.manage') },
  { key: 'settings', label: 'Settings', icon: BusinessIcons.settings, group: 'admin', plain: true, allowed: can('profile.edit') },
];

export function businessTabsFor(access: BusinessTabAccess | null | undefined, flags: BusinessTabFlags = {}): BusinessTab[] {
  if (!access) return [];
  return BUSINESS_TABS.filter((tab) => tab.allowed(access) && (!tab.flag || flags[tab.flag] === true)
    && !(tab.hiddenWhen && flags[tab.hiddenWhen] === true)
    && !(tab.page && isLaunchCutPath(tab.page(''))));
}

export function isBusinessTabKey(value: string | null | undefined): value is BusinessTabKey {
  return BUSINESS_TABS.some((tab) => tab.key === value);
}

/** The workspace's address. `/app/business/:id/dashboard` is the same page, kept for older links. */
export function businessDashboardPath(businessId: string): string {
  return `/app/businesses/${businessId}/dashboard`;
}

export function businessTabHref(businessId: string, key: BusinessTabKey): string {
  const page = BUSINESS_TABS.find((tab) => tab.key === key)?.page;
  if (page) return page(businessId);
  const base = businessDashboardPath(businessId);
  return key === 'overview' ? base : `${base}?tab=${key}`;
}

/** Ask Pantopus inside this business. */
export const businessAskPath = (businessId: string) => `/app/businesses/${businessId}/ask`;

/** True on either address of the business's dashboard. */
export function isBusinessDashboard(pathname: string, businessId: string): boolean {
  return pathname.startsWith(`/app/businesses/${businessId}/dashboard`) || pathname.startsWith(`/app/business/${businessId}/dashboard`);
}

// ── The five pillars and Business setup (navigation simplification, founder 2026-12-20; spec 3.4, lead's R5/R7) ──
// The same tabs, grouped: five pillars pinned at the top of the sidebar (and the phone's bottom bar), each with its
// sub-tabs inside the main pane, then a collapsible "Business setup". A tab keeps its address (`?tab=<key>`), so every
// older link lands on its pillar and sub-tab. A sub-tab shows while one of its tabs does (the rules above); a section
// shows while one of its sub-tabs does (R5: Money needs finance.view; a counter-only member never sees it).

export type BusinessPillarKey = 'home' | 'work' | 'catalog' | 'money' | 'customers';
export type BusinessSetupKey = 'page' | 'locations' | 'file' | 'team' | 'records' | 'settings';
export type BusinessSectionKey = BusinessPillarKey | BusinessSetupKey;

export interface BusinessSubTab {
  label: string;
  /** The tabs it holds, in order: the first one the person may open is where it goes. */
  keys: BusinessTabKey[];
}

export interface BusinessSection {
  key: BusinessSectionKey;
  /** The sidebar's name. */
  label: string;
  /** The phone's bottom bar's shorter name (pillars). */
  barLabel?: string;
  icon: LucideIcon;
  kind: 'pillar' | 'setup';
  subTabs: BusinessSubTab[];
  /** A setup row that opens a pillar's sub-tab (Locations & hours is Catalog & Hours → Hours & booking): never lit. */
  shortcut?: boolean;
}

export const BUSINESS_SECTIONS: BusinessSection[] = [
  { key: 'home', label: 'Home', barLabel: 'Home', icon: LayoutDashboard, kind: 'pillar', subTabs: [{ label: 'Home', keys: ['overview'] }] },
  {
    key: 'work', label: 'Orders & Work', barLabel: 'Orders', icon: ShoppingBag, kind: 'pillar',
    subTabs: [{ label: 'Orders', keys: ['orders'] }, { label: 'Bookings', keys: ['bookings'] }, { label: 'Crew Days', keys: ['crew-days'] }, { label: 'Quotes', keys: ['quotes'] }, { label: 'Inbox', keys: ['inbox'] }],
  },
  {
    key: 'catalog', label: 'Catalog & Hours', barLabel: 'Catalog', icon: BusinessIcons.catalog, kind: 'pillar',
    subTabs: [{ label: 'Items & stock', keys: ['catalog'] }, { label: 'Hours & booking', keys: ['locations'] }, { label: 'Registers', keys: ['registers'] }],
  },
  {
    key: 'money', label: 'Money', barLabel: 'Money', icon: Wallet, kind: 'pillar',
    // Money while business_money is on; Invoices and Payments while it is off (as the sidebar had them).
    subTabs: [{ label: 'Money', keys: ['money'] }, { label: 'Invoices', keys: ['invoices'] }, { label: 'Payments', keys: ['payments'] }],
  },
  {
    key: 'customers', label: 'Customers & Growth', barLabel: 'Customers', icon: Contact, kind: 'pillar',
    subTabs: [{ label: 'Customers', keys: ['customers'] }, { label: 'Reviews', keys: ['reviews'] }, { label: 'Loyalty & Offers', keys: ['loyalty', 'mail'] }, { label: 'Insights', keys: ['insights'] }],
  },
  { key: 'page', label: 'Public page & profile', icon: BusinessIcons.profile, kind: 'setup', subTabs: [{ label: 'Profile', keys: ['profile'] }, { label: 'Pages', keys: ['pages'] }] },
  { key: 'locations', label: 'Locations & hours', icon: BusinessIcons.locations, kind: 'setup', shortcut: true, subTabs: [{ label: 'Locations & hours', keys: ['locations'] }] },
  { key: 'file', label: 'Business file', icon: FileCheck, kind: 'setup', subTabs: [{ label: 'Business file', keys: ['file'] }] },
  { key: 'team', label: 'Team', icon: BusinessIcons.team, kind: 'setup', subTabs: [{ label: 'Team', keys: ['team'] }] },
  { key: 'records', label: 'Activity & legal', icon: Activity, kind: 'setup', subTabs: [{ label: 'Activity', keys: ['activity'] }, { label: 'Legal', keys: ['legal'] }] },
  { key: 'settings', label: 'Settings', icon: BusinessIcons.settings, kind: 'setup', subTabs: [{ label: 'Settings', keys: ['settings'] }] },
];

export interface VisibleSubTab extends BusinessSubTab {
  /** Where it goes: the first of its tabs the person may open. */
  key: BusinessTabKey;
}

export interface VisibleSection {
  section: BusinessSection;
  subTabs: VisibleSubTab[];
}

/** The sections and sub-tabs the person sees, from the tabs `businessTabsFor` gave them. */
export function businessSectionsFor(tabs: BusinessTab[]): VisibleSection[] {
  const open = new Set(tabs.map((tab) => tab.key));
  return BUSINESS_SECTIONS.map((section) => ({
    section,
    subTabs: section.subTabs
      .map((sub) => ({ ...sub, key: sub.keys.find((key) => open.has(key)) }))
      .filter((sub): sub is VisibleSubTab => Boolean(sub.key)),
  })).filter((row) => row.subTabs.length > 0);
}

/** The section a tab belongs to (a pillar first: Locations & hours is Catalog & Hours → Hours & booking). */
export function businessSectionOf(key: BusinessTabKey): BusinessSection {
  return BUSINESS_SECTIONS.find((section) => !section.shortcut && section.subTabs.some((sub) => sub.keys.includes(key))) ?? BUSINESS_SECTIONS[0];
}

/** The section's own address: its first sub-tab the person may open. */
export function businessSectionHref(businessId: string, row: VisibleSection): string {
  return businessTabHref(businessId, row.subTabs[0].key);
}

/** Food, bakery and cafe businesses call their catalog "Menu & Hours"; everyone else "Catalog & Services" (R7). */
export function catalogTitle(profile: { business_type?: string | null; categories?: string[] | null } | null | undefined): string {
  const words = [profile?.business_type ?? '', ...(profile?.categories ?? [])].join(' ');
  return /food|bakery|baker|cafe|café|coffee|restaurant|catering|pizza|bistro|(?:^|[^a-z])delis?(?![a-z])/i.test(words) ? 'Menu & Hours' : 'Catalog & Services';
}

const SCHEDULING_PATH = /^\/app\/scheduling(?:\/|$)/;

/**
 * The business a page under /app/scheduling is for: its bookings and its booking setup live there and name it in the
 * address (?ot=business&oid=…), so they open inside its workspace. Null on every other page, and on the person's own.
 */
export function schedulingBusinessId(pathname: string, params: { get(name: string): string | null }): string | null {
  if (!SCHEDULING_PATH.test(pathname) || params.get('ot') !== 'business') return null;
  const id = params.get('oid') ?? '';
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

/** The pillar or setup row a business page belongs to: the dashboard by its tab, the business's other pages by what they are. */
export function businessSectionForPath(pathname: string, businessId: string, tab: string | null): BusinessSectionKey | null {
  if (isBusinessDashboard(pathname, businessId)) return businessSectionOf(isBusinessTabKey(tab) ? tab : 'overview').key;
  // Its bookings, and the walk-in line opened from them, are Orders & Work → Bookings; the rest is its booking setup (Catalog & Hours → Hours & booking).
  if (SCHEDULING_PATH.test(pathname)) {
    if (/^\/app\/scheduling\/(bookings|waitlist|business\/line)(\/|$)/.test(pathname)) return 'work';
    return /^\/app\/scheduling\/(invoices|payments)(\/|$)/.test(pathname) ? 'money' : 'catalog';
  }
  const base = [`/app/businesses/${businessId}`, `/app/business/${businessId}`].find((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (!base) return null;
  const rest = pathname.slice(base.length);
  if (/^\/ask(\/|$)/.test(rest)) return 'home';
  if (/^\/(chat|inbox|dispatch|orders|crew-days)(\/|$)/.test(rest)) return 'work';
  if (/^\/(catalog|locations)(\/|$)/.test(rest)) return 'catalog';
  if (/^\/(insights|reviews)(\/|$)/.test(rest)) return 'customers';
  if (/^\/(pages|page-editor|settings\/profile)(\/|$)/.test(rest)) return 'page';
  if (/^\/team(\/|$)/.test(rest)) return 'team';
  if (/^\/(activity|settings\/legal)(\/|$)/.test(rest)) return 'records';
  if (/^\/settings(\/|$)/.test(rest)) return 'settings';
  return null;
}
