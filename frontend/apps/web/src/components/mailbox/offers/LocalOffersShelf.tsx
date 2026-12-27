'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, ChevronDown, ChevronRight, Settings2, Tag, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { mailCampaigns, type LocalOfferItem, type LocalOffersShelf as Shelf } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { mailboxKeys } from '@/lib/mailbox-queries';
import type { MailboxHome } from '@/types/mailbox';
import { BusinessMark } from './CouponTicket';
import OfferSettingsSheet from './OfferSettingsSheet';
import { useSavings } from './SavingsPage';
import useOffersSeen from './useOffersSeen';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';

const COLLAPSED_KEY = 'pantopus_local_offers_collapsed';

/** "0.4 mi" */
export function milesText(miles: number | null | undefined): string | null {
  if (typeof miles !== 'number' || !Number.isFinite(miles)) return null;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

export function daysLeftText(days: number): string {
  // The server counts today: at 1, this is its last day.
  return days <= 1 ? 'Last day' : `${days}d left`;
}

function headerLine(shelf: Shelf): string {
  const offers = shelf.items.filter((item) => item.kind === 'offer').length;
  const notes = shelf.items.length - offers;
  if (offers && notes) return `${shelf.items.length} from businesses you know or near you`;
  if (notes) return `${notes} from ${notes === 1 ? 'a business' : 'businesses'} you know`;
  return `${offers} from ${offers === 1 ? 'a verified business' : 'verified businesses'} nearby`;
}

/**
 * The Home drawer's "Local Offers" shelf (Wave E): one calm, collapsible card under the household's mail. Its count
 * is its own quiet pill; it is never part of the Mail badge or the drawer's count. Drawn only when the server sends
 * a shelf with something on it.
 */
export default function LocalOffersShelf({ shelf, homes, selectedId, onOpen }: {
  shelf: Shelf;
  homes?: MailboxHome[];
  selectedId?: string;
  onOpen: (item: LocalOfferItem) => void;
}) {
  const queryClient = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const seenRef = useOffersSeen();
  const { data: savings } = useSavings(!collapsed);

  useEffect(() => {
    try { setCollapsed(window.localStorage.getItem(COLLAPSED_KEY) === '1'); } catch { /* storage off: it starts open */ }
  }, []);
  const toggle = () => {
    setCollapsed((was) => {
      try { window.localStorage.setItem(COLLAPSED_KEY, was ? '0' : '1'); } catch { /* storage off */ }
      return !was;
    });
  };

  const remove = async (item: LocalOfferItem) => {
    setRemoving(item.delivery_id);
    try {
      await mailCampaigns.dismissOffer(item.delivery_id);
      await queryClient.invalidateQueries({ queryKey: [...mailboxKeys.all, 'drawer', 'home'] });
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setRemoving(null);
    }
  };

  const sheetHomes = shelf.homes.map((home) => {
    const known = homes?.find((h) => h.home_id === home.home_id);
    return { home_id: home.home_id, label: known?.name || known?.address_line || null };
  });
  const weekly = shelf.homes.length === 1 ? shelf.homes[0].max_offers_per_week : null;

  return (
    <section aria-label="Local Offers" className="px-3 pt-4" data-testid="local-offers-shelf">
      <div className="overflow-hidden rounded-2xl border border-app-border bg-app-surface">
        <div className="flex items-center gap-1 pl-3 pr-1">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls="local-offers-rows"
            className="flex min-h-[48px] min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: '#d97706' }} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-app-text">Local Offers</span>
              <span className="block truncate text-xs text-app-text-secondary">
                {headerLine(shelf)}
              </span>
            </span>
            {shelf.unread_count > 0 ? (
              <span
                className="flex-shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                aria-label={`${shelf.unread_count} new`}
              >
                {shelf.unread_count} new
              </span>
            ) : null}
            <ChevronDown className={`h-4 w-4 flex-shrink-0 text-app-text-secondary transition-transform ${collapsed ? '' : 'rotate-180'}`} aria-hidden="true" />
          </button>
          {sheetHomes.length > 0 ? (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Household offer settings"
              title="Household offer settings"
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-app-text-secondary hover:bg-app-hover hover:text-app-text"
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {!collapsed ? (
          <ul id="local-offers-rows" className="border-t border-app-border-subtle">
            {shelf.items.map((item) => {
              const distance = milesText(item.distance_miles);
              const line = item.headline || item.subline;
              const selected = selectedId === item.delivery_id;
              return (
                <li key={item.delivery_id} ref={seenRef(item.delivery_id)} className={`relative flex items-stretch border-b border-app-border-subtle last:border-b-0 ${selected ? 'bg-app-hover' : ''}`}>
                  <span className="w-1 flex-shrink-0" style={{ background: '#f59e0b' }} aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => onOpen(item)}
                    aria-current={selected ? 'true' : undefined}
                    className="flex min-h-[60px] min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-2.5 pr-1 text-left hover:bg-app-hover"
                  >
                    <BusinessMark name={item.business.name} logoUrl={item.business.logo_url} initials={item.business.initials} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1">
                        <span className={`truncate text-sm text-app-text ${item.unread ? 'font-bold' : 'font-semibold'}`}>{item.business.name}</span>
                        {item.business.verified ? (
                          <span className="inline-flex flex-shrink-0" title={item.business.verification?.text || 'Verified business'}>
                            <BadgeCheck className="h-3.5 w-3.5 text-emerald-600" aria-label={item.business.verification?.text || 'Verified business'} />
                          </span>
                        ) : null}
                        {item.unread ? <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-500" aria-label="New" /> : null}
                      </span>
                      <span className="block truncate text-xs text-app-text-secondary">{line || (item.kind === 'customer_note' ? 'A note for you' : 'Local offer')}</span>
                    </span>
                    <span className="flex flex-shrink-0 flex-col items-end gap-1">
                      {item.offer_pill ? (
                        <span className="rounded-md px-2 py-0.5 text-xs font-extrabold tabular-nums" style={{ background: '#fef3c7', color: '#b45309' }}>{item.offer_pill}</span>
                      ) : (
                        <span className="rounded-md bg-app-surface-sunken px-2 py-0.5 text-xs font-semibold text-app-text-secondary">{item.kind === 'customer_note' ? 'Note' : 'Postcard'}</span>
                      )}
                      <span className="flex items-center gap-1.5 text-[11px] tabular-nums text-app-text-secondary">
                        {/* Tier E3 only: the server says when a read of this piece can still pay this reader. */}
                        {item.earn?.eligible && item.earn.reward_cents > 0 ? (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 text-[10.5px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                            aria-label={`Earn ${item.earn.reward_cents} cents for reading it`} data-testid="offer-earn-tag">
                            +{item.earn.reward_cents}¢
                          </span>
                        ) : null}
                        {/* Beside the days left, where a long headline can't push it off the row. */}
                        <span>{[item.clipped ? 'Clipped' : distance, daysLeftText(item.days_left)].filter(Boolean).join(' · ')}</span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(item)}
                    disabled={removing === item.delivery_id}
                    aria-label={`Remove the offer from ${item.business.name}`}
                    title="Remove"
                    className="flex w-10 flex-shrink-0 items-center justify-center text-app-text-muted hover:bg-app-hover hover:text-app-text disabled:opacity-40"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {!collapsed && weekly != null ? (
          <p className="border-t border-app-border-subtle px-3 py-1.5 text-[11px] text-app-text-secondary">
            Your household gets up to {weekly} a week, with the morning mail.
          </p>
        ) : null}
      </div>
      {savings?.line ? <SavingsLine text={savings.line} /> : null}
      <OfferSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} homes={sheetHomes} />
    </section>
  );
}

/** "You saved $86.40 this year", once something was saved: the way to the person's own savings. */
function SavingsLine({ text }: { text: string }) {
  return (
    <Link href="/app/mailbox/home/offers/savings" className="mt-2.5 flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-app-border bg-app-surface px-3.5 text-left text-sm font-semibold text-app-text hover:bg-app-hover" data-testid="savings-line">
      <Tag className="h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
      <span className="min-w-0 flex-1">{text}</span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
    </Link>
  );
}

/**
 * Where the shelf would be when there is nothing on it: one quiet line with the way to the household's settings, so
 * a home that turned local offers off can turn them on again. Nothing at all while `business_mail_campaigns` is off.
 */
export function LocalOffersOff({ shelf, homes }: { shelf?: Shelf; homes?: MailboxHome[] }) {
  const on = useFeatureFlag('business_mail_campaigns');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { data: savings } = useSavings(on || Boolean(shelf));
  const open = (shelf?.homes.map((home) => home.home_id) ?? (homes ?? []).filter((home) => home.mail_access === 'open').map((home) => home.home_id));
  if ((!on && !shelf) || open.length === 0) return null;
  const sheetHomes = open.map((id) => {
    const known = homes?.find((home) => home.home_id === id);
    return { home_id: id, label: known?.name || known?.address_line || null };
  });
  return (
    <section aria-label="Local Offers" className="px-4 pt-5 text-center text-xs text-app-text-secondary" data-testid="local-offers-off">
      {savings?.line ? <div className="mb-2"><SavingsLine text={savings.line} /></div> : null}
      {/* Never why: no shelf can also mean it couldn't be read, or that this person turned offers off for themselves. */}
      No local offers right now.{' '}
      <button type="button" onClick={() => setSettingsOpen(true)} className="min-h-[32px] font-semibold text-primary-600 hover:underline">Offer settings</button>
      <OfferSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} homes={sheetHomes} />
    </section>
  );
}
