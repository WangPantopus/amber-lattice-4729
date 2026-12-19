import type { LucideIcon } from 'lucide-react';
import { Activity, CalendarDays, ClipboardList, Contact, FileCheck, Gift, Inbox, Mailbox, Receipt, Scale, ShoppingBag } from 'lucide-react';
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
  | 'pages'
  | 'inbox'
  | 'orders'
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
  flag?: 'business_file' | 'business_money' | 'business_insights_v2' | 'business_mail_campaigns' | 'loyalty';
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
  { key: 'pages', label: 'Pages', icon: BusinessIcons.pages, group: 'work', allowed: member },
  // The inbox's rooms answer only people who may answer for the business. The server lists inbox.reply for exactly
  // those (backend/utils/businessPermissions.js getUserAccess), so the tab never opens on a refusal.
  { key: 'inbox', label: 'Inbox', icon: Inbox, group: 'work', allowed: can('inbox.reply') },
  // Wave D: the counter's queue of pickup orders from the business's page (orders.manage). The server lists every
  // permission it knows, an owner's too, so a server without orders shows no tab.
  { key: 'orders', label: 'Orders', icon: ShoppingBag, group: 'work', allowed: (a) => a.hasAccess && a.permissions.includes('orders.manage') },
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

/** True on either address of the business's dashboard. */
export function isBusinessDashboard(pathname: string, businessId: string): boolean {
  return pathname.startsWith(`/app/businesses/${businessId}/dashboard`) || pathname.startsWith(`/app/business/${businessId}/dashboard`);
}
