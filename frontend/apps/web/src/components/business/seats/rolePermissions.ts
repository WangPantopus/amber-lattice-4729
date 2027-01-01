/**
 * What each role holds before an owner changes it for one person: the rows of "BusinessRolePermission" (migrations
 * 20261020210000, 20261113061000, 20261207100100 and 20261209100100, and Wave D's). Owners hold every permission in code. The web
 * shows these where a seat's role is picked; SeatPermissions changes them for one person, as iPhone and Android do.
 *
 * `inbox.reply` is listed as the server lists it (`getUserAccess`): whoever may post or run the business's tasks.
 */

export type SeatRole = 'admin' | 'editor' | 'staff' | 'viewer';

export interface RolePermission {
  key: string;
  /** The phones' words where their Manage permissions sheet has the permission. */
  label: string;
  group: string;
  /** Shown only while this is on for the viewer (Plans with businesses, online booking), or once the server takes orders. */
  needs?: 'plans_business' | 'public_scheduling' | 'orders';
}

export const ROLE_PERMISSION_GROUPS = ['Profile & pages', 'Catalog & gigs', 'Plans', 'Customers', 'Team', 'Money'] as const;

export const ROLE_PERMISSIONS: RolePermission[] = [
  { key: 'profile.view', label: 'View profile', group: 'Profile & pages' },
  { key: 'profile.edit', label: 'Edit profile', group: 'Profile & pages' },
  { key: 'locations.view', label: 'View locations', group: 'Profile & pages' },
  { key: 'locations.edit', label: 'Edit locations', group: 'Profile & pages' },
  { key: 'locations.manage', label: 'Manage locations', group: 'Profile & pages' },
  { key: 'hours.view', label: 'View hours', group: 'Profile & pages' },
  { key: 'hours.edit', label: 'Edit hours', group: 'Profile & pages' },
  { key: 'pages.view', label: 'View pages', group: 'Profile & pages' },
  { key: 'pages.edit', label: 'Edit pages', group: 'Profile & pages' },
  { key: 'pages.publish', label: 'Publish pages', group: 'Profile & pages' },
  { key: 'pages.manage', label: 'Manage pages', group: 'Profile & pages' },
  { key: 'catalog.view', label: 'View catalog', group: 'Catalog & gigs' },
  { key: 'catalog.edit', label: 'Edit catalog', group: 'Catalog & gigs' },
  { key: 'catalog.manage', label: 'Manage catalog', group: 'Catalog & gigs' },
  { key: 'gigs.post', label: 'Post gigs', group: 'Catalog & gigs' },
  { key: 'gigs.manage', label: 'Manage gigs', group: 'Catalog & gigs' },
  { key: 'plans.post', label: 'Post plans', group: 'Plans', needs: 'plans_business' },
  { key: 'plans.manage', label: 'Run plans', group: 'Plans', needs: 'plans_business' },
  { key: 'reviews.view', label: 'View reviews', group: 'Customers' },
  { key: 'reviews.respond', label: 'Respond to reviews', group: 'Customers' },
  { key: 'inbox.reply', label: 'Answer messages', group: 'Customers' },
  { key: 'orders.manage', label: 'Handle orders', group: 'Customers', needs: 'orders' },
  { key: 'quotes.manage', label: 'Send quotes', group: 'Customers' },
  { key: 'bookings.manage', label: 'Manage bookings', group: 'Customers', needs: 'public_scheduling' },
  { key: 'pulse.reply', label: 'Reply in Pulse', group: 'Customers' },
  { key: 'moments.post', label: 'Post Moments', group: 'Customers' },
  { key: 'mail.view', label: 'View mail', group: 'Customers' },
  { key: 'mail.send', label: 'Send mail', group: 'Customers' },
  { key: 'team.view', label: 'View team', group: 'Team' },
  { key: 'team.invite', label: 'Invite teammates', group: 'Team' },
  { key: 'team.manage', label: 'Manage team', group: 'Team' },
  { key: 'finance.view', label: 'View finances', group: 'Money' },
  { key: 'finance.manage', label: 'Manage finances', group: 'Money' },
  { key: 'insights.view', label: 'View insights', group: 'Money' },
  { key: 'ads.view', label: 'View ads', group: 'Money' },
  { key: 'ads.manage', label: 'Manage ads', group: 'Money' },
  { key: 'sensitive.view', label: 'View private details', group: 'Money' },
];

const VIEWER = ['profile.view', 'locations.view', 'hours.view', 'pages.view', 'catalog.view', 'reviews.view'];
const STAFF = [...VIEWER, 'team.view', 'gigs.post', 'mail.view', 'mail.send', 'inbox.reply', 'orders.manage'];
const EDITOR = [
  ...STAFF,
  'profile.edit', 'locations.edit', 'hours.edit', 'pages.edit', 'pages.publish', 'catalog.edit',
  'reviews.respond', 'ads.view', 'insights.view',
  'plans.post', 'plans.manage', 'pulse.reply', 'moments.post', 'quotes.manage', 'bookings.manage',
];

/** Each role's permissions before an owner changes them for one person. Admins hold every one. */
export const ROLE_DEFAULTS: Record<SeatRole, ReadonlySet<string>> = {
  admin: new Set(ROLE_PERMISSIONS.map((p) => p.key)),
  editor: new Set(EDITOR),
  staff: new Set(STAFF),
  viewer: new Set(VIEWER),
};
