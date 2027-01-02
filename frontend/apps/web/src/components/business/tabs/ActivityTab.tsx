'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  UserPlus, UserMinus, LogOut, ArrowLeftRight, ShieldCheck, PenLine,
  MapPin, PlusCircle, Trash2, Tag, Globe, EyeOff, Clock, AlertCircle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import * as api from '@pantopus/api';
import type { BusinessAuditEntry } from '@pantopus/api';
import { formatTimeAgo } from '@pantopus/ui-utils';
import { chosenUsername } from '@pantopus/utils';
import { ROLE_PERMISSIONS } from '../seats/rolePermissions';

const PAGE_SIZE = 30;

const ACTION_META: Record<string, { icon: LucideIcon; color: string }> = {
  invite_member:       { icon: UserPlus,        color: '#0284c7' },
  remove_member:       { icon: UserMinus,       color: '#dc2626' },
  self_leave:          { icon: LogOut,          color: '#ca8a04' },
  change_role:         { icon: ArrowLeftRight,  color: '#7c3aed' },
  apply_role_preset:   { icon: ShieldCheck,     color: '#0284c7' },
  toggle_permission:   { icon: ShieldCheck,     color: '#ea580c' },
  update_profile:      { icon: PenLine,         color: '#0284c7' },
  update_location:     { icon: MapPin,          color: '#16a34a' },
  create_location:     { icon: PlusCircle,      color: '#16a34a' },
  delete_location:     { icon: Trash2,          color: '#dc2626' },
  create_catalog_item: { icon: Tag,             color: '#16a34a' },
  update_catalog_item: { icon: Tag,             color: '#0284c7' },
  delete_catalog_item: { icon: Trash2,          color: '#dc2626' },
  publish:             { icon: Globe,           color: '#16a34a' },
  unpublish:           { icon: EyeOff,          color: '#ca8a04' },
};

const DEFAULT_META = { icon: Clock, color: '#6b7280' };

/** Each logged action in plain words, the same on the web, iPhone and Android (their `BusinessActivityWords`). */
const ACTION_WORDS: Record<string, string> = {
  create_business: 'Set up the business',
  delete_business: 'Deleted the business',
  update_profile: 'Updated the profile',
  publish: 'Published the page',
  unpublish: 'Took the page down',
  create_location: 'Added a location',
  update_location: 'Changed a location',
  delete_location: 'Removed a location',
  create_mailing_address: 'Saved the mailing address',
  set_hours: 'Changed the weekly hours',
  'assistant.paused': 'Paused Pantopus’s help',
  'assistant.resumed': 'Resumed Pantopus’s help',
  create_special_hours: 'Added holiday hours',
  update_special_hours: 'Changed holiday hours',
  delete_special_hours: 'Removed holiday hours',
  create_catalog_item: 'Added an item',
  update_catalog_item: 'Changed an item',
  delete_catalog_item: 'Archived an item',
  reorder_catalog: 'Reordered the items',
  bulk_update_catalog: 'Changed several items',
  catalog_booking_request: 'Asked to book a service',
  'catalog.booking_on': 'Turned on online booking for a service',
  'catalog.booking_off': 'Turned off online booking for a service',
  'catalog.ways_changed': 'Changed what customers can do with a service',
  'catalog.import_published': 'Published an imported catalog',
  'catalog.sold_out': 'Marked an item sold out',
  'catalog.back_in_stock': 'Put an item back in stock',
  'catalog.batch_offered': 'Offered a batch',
  'catalog.batch_changed': 'Changed a batch',
  'catalog.batch_taken_back': 'Stopped orders for a batch',
  'catalog.batch_ended': 'Sold an item without a batch again',
  'commerce.settings_update': 'Changed the order settings',
  'orders.accept': 'Accepted an order',
  'orders.completed': 'Handed over an order',
  'orders.no_show': 'Marked an order not picked up',
  'orders.decline': 'Declined an order',
  'orders.cancel': 'Cancelled an order',
  'pos.connect': 'Connected a POS',
  'pos.update': 'Changed a connected POS',
  'pos.disconnect': 'Disconnected a POS',
  'loyalty.save': 'Changed the punch card',
  create_page: 'Added a page',
  publish_page: 'Published a page',
  restore_revision: 'Brought back an older version of a page',
  delete_page: 'Deleted a page',
  invite_member: 'Invited someone to the team',
  create_invite: 'Invited someone to the team',
  renew_invite: 'Sent a team invite again',
  accept_invite: 'Joined the team',
  decline_invite: 'Declined a team invite',
  update_seat: "Changed someone's place on the team",
  remove_member: 'Removed someone from the team',
  remove_seat: 'Removed someone from the team',
  self_leave: 'Left the team',
  change_role: "Changed someone's role",
  apply_role_preset: "Changed someone's role",
  toggle_permission: "Changed someone's permissions",
  transfer_ownership: 'Transferred ownership',
  'finance.invoice_send': 'Sent an invoice',
  'finance.invoice_void': 'Cancelled an invoice',
  'finance.pay_link_create': 'Made a payment link',
  'finance.refund': 'Refunded a customer',
  'finance.counter_qr_tips': 'Changed tips at the counter',
  'quotes.send': 'Sent a quote',
  'quotes.revise': 'Changed a quote',
  'quotes.withdraw': 'Withdrew a quote',
  'quotes.bill': "Sent a quote's final bill",
  'quotes.book_visit': "Booked a quote's visit",
  'quotes.unschedule': "Took a quote's visit off the calendar",
  'quotes.deadline_cancel': 'Closed an unscheduled quote and refunded its deposit',
  'customers.meta_update': "Updated a customer's note or tags",
  'review.responded': 'Replied to a review',
  'review.response_edited': 'Changed a reply to a review',
  'review.response_removed': 'Removed a reply to a review',
  'pulse.reply': 'Replied on Pulse',
  'pulse.reply_deleted': 'Deleted a reply on Pulse',
  'moments.post': 'Shared a Business Moment',
  'moments.reply': 'Replied to a Moment',
  'moments.deleted': 'Deleted a Business Moment',
  'plans.post': 'Posted a plan',
  'plans.edit': 'Changed a plan',
  'plans.cancel': 'Cancelled a plan',
  'plans.accept': 'Accepted someone into a plan',
  'plans.decline': 'Declined someone for a plan',
  'plans.remove': 'Removed someone from a plan',
  'coupons.redeem': 'Redeemed a coupon',
  'mail_campaign.create': 'Started a mail campaign',
  'mail_campaign.update': 'Changed a mail campaign',
  'mail_campaign.funded': 'Paid for a mail campaign',
  'mail_campaign.fund_started': 'Started paying for a mail campaign',
  'mail_campaign.pause': 'Paused a mail campaign',
  'mail_campaign.resume': 'Resumed a mail campaign',
  'mail_campaign.end': 'Ended a mail campaign',
  'mail_campaign.send_note': 'Sent a note to customers',
  stripe_connect: 'Set up payouts',
  entity_fee_set: 'Pantopus fee set for this kind of business',
  set_fee_override: 'Pantopus fee changed',
  update_private: 'Updated the legal details',
  upload_verification_evidence: 'Sent verification documents',
  review_verification: 'Reviewed the verification documents',
  admin_review_verification: 'Reviewed the verification documents',
  self_attest: "Confirmed the business's details",
  'business_claim.proved': 'Proved the business is theirs',
  'business_claim.kyb_mismatch': 'Flagged a payout account in another name',
  'business_file.confirm': 'Confirmed a line in the business file',
  'business_file.fix': 'Corrected a line in the business file',
  'business_file.hide': 'Hid a line in the business file',
  'business_file.unhide': 'Showed a line in the business file again',
  'business_file.respond': 'Answered a line in the business file',
  'business_file.unrespond': 'Removed an answer in the business file',
  claim_founding_offer: 'Claimed the founding offer',
  'assistant.visit_moved': 'Approved a new time for a visit',
};

/** Where an action without words of its own happened, by what its code contains; the first that fits. */
const ACTION_AREAS: [string, string[]][] = [
  ['Orders', ['orders', 'commerce']],
  ['Quotes', ['quote']],
  ['Money', ['finance', 'stripe', 'fee', 'invoice']],
  ['Loyalty & Offers', ['mail_campaign', 'coupon', 'loyalty']],
  ['the legal details', ['business_file', 'business_claim', 'verification', 'legal']],
  ['Reviews', ['review']],
  ['Customers', ['customers']],
  ["the business's posts", ['moments', 'pulse', 'plans']],
  ['the team', ['member', 'invite', 'role', 'permission', 'seat', 'ownership']],
  ['Locations & hours', ['location', 'hours', 'address']],
  ['the catalog', ['catalog', 'pos.']],
  ['the public page', ['page', 'profile', 'publish']],
];

const ROLE_WORDS: Record<string, string> = { owner: 'Owner', admin: 'Admin', editor: 'Editor', staff: 'Staff', viewer: 'Viewer' };

/** What it was done to, in the log's own words ("Main shop", "P-101"), when it says. */
const NAME_KEYS = ['label', 'name', 'title', 'display_name', 'order_number', 'item_name'];

/** What someone did, in words: never the code or an id. */
export function activityWords({ action, metadata }: BusinessAuditEntry): string {
  const md = metadata || {};
  const role = ROLE_WORDS[md.new_role_base || md.role_base];
  if (action === 'invite_member' && role) return `${ACTION_WORDS.invite_member} as ${role}`;
  if ((action === 'change_role' || action === 'apply_role_preset') && role) return `${ACTION_WORDS.change_role} to ${role}`;
  if (action === 'toggle_permission') {
    const permission = ROLE_PERMISSIONS.find((p) => p.key === md.permission)?.label;
    if (permission) return `Turned ${md.allowed ? 'on' : 'off'} “${permission}” for someone on the team`;
  }
  const area = ACTION_AREAS.find(([, marks]) => marks.some((mark) => action.includes(mark)))?.[0] ?? 'the business';
  const words = ACTION_WORDS[action] ?? `Changed something in ${area}`;
  const detail = NAME_KEYS.map((key) => md[key]).find((value) => typeof value === 'string' && value.trim());
  return detail ? `${words}: ${detail}` : words;
}

/** Who did it. No account behind a line: Pantopus itself, or someone whose account is gone. */
export function activityActor(actor: BusinessAuditEntry['actor']): string {
  return actor?.name || chosenUsername(actor?.username) || (actor ? 'Someone on your team' : 'Pantopus or a former member');
}

function EntryRow({ entry }: { entry: BusinessAuditEntry }) {
  const meta = ACTION_META[entry.action] || DEFAULT_META;
  const Icon = meta.icon;
  const actor = (entry as any).actor;

  return (
    <div className="flex items-start gap-3 py-3 border-b border-app-border-subtle last:border-0">
      <div className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: meta.color + '18' }}>
        <Icon className="w-3.5 h-3.5" style={{ color: meta.color }} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          {actor?.profile_picture_url ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={actor.profile_picture_url} alt="" className="w-[18px] h-[18px] flex-shrink-0 rounded-full" />
          ) : (
            <div className="w-[18px] h-[18px] flex-shrink-0 rounded-full bg-blue-100 flex items-center justify-center">
              <span className="text-[9px] font-bold text-blue-600">{(actor?.name || '?').charAt(0).toUpperCase()}</span>
            </div>
          )}
          <span className="text-sm font-semibold text-app-text truncate">{activityActor(actor)}</span>
        </div>
        <p className="text-sm text-app-text-secondary">{activityWords(entry)}</p>
        <p className="text-xs text-app-text-muted mt-0.5">{formatTimeAgo(entry.created_at)}</p>
      </div>
    </div>
  );
}

export default function ActivityTab({ businessId }: { businessId: string }) {
  const [entries, setEntries] = useState<BusinessAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (offset = 0) => {
    if (offset === 0) { setLoading(true); setError(null); } else { setLoadingMore(true); }
    try {
      const result = await api.businessIam.getAuditLog(businessId, { limit: PAGE_SIZE, offset });
      const newEntries = result.entries || [];
      setEntries(prev => offset === 0 ? newEntries : [...prev, ...newEntries]);
      setHasMore(newEntries.length >= PAGE_SIZE);
    } catch (e: any) {
      setError(e?.message || 'Failed to load activity');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [businessId]);

  useEffect(() => { load(0); }, [load]);

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-app-text">Activity</h2>
        <button onClick={() => load(0)} disabled={loading} className="text-xs text-violet-600 font-medium hover:underline disabled:opacity-50">
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>
      ) : error ? (
        <div className="text-center py-16">
          <AlertCircle className="w-10 h-10 mx-auto text-red-500 mb-3" />
          <p className="text-sm text-red-600">{error}</p>
          <button onClick={() => load(0)} className="text-sm text-violet-600 font-medium mt-3 hover:underline">Retry</button>
        </div>
      ) : entries.length === 0 ? (
        <div className="text-center py-16">
          <Clock className="w-12 h-12 mx-auto text-app-text-muted mb-3" />
          <p className="text-sm font-medium text-app-text-secondary">No activity yet</p>
          <p className="text-xs text-app-text-muted mt-1">Team actions will appear here</p>
        </div>
      ) : (
        <div className="bg-app-surface border border-app-border rounded-xl p-4">
          {entries.map(entry => <EntryRow key={entry.id} entry={entry} />)}

          {hasMore && (
            <button onClick={() => load(entries.length)} disabled={loadingMore}
              className="w-full py-3 text-sm text-violet-600 font-medium hover:underline disabled:opacity-50 mt-2">
              {loadingMore ? 'Loading...' : 'Load more'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
