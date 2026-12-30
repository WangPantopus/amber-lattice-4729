'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight, Mailbox, MessageSquareHeart, Plus, Ticket } from 'lucide-react';
import { mailCampaigns } from '@pantopus/api';
import type { BusinessLocation, BusinessProfile, BusinessUser, MailCampaign, mailCampaigns as mailCampaignTypes } from '@pantopus/api';
import { apiError, formatCents } from '@/components/money/money';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import CampaignComposer from './CampaignComposer';
import CampaignDashboard, { campaignStatusTone, campaignStatusWords } from './CampaignDashboard';
import MailTotals, { NinetyDays } from './MailTotals';

const VERIFIED = new Set(['document_verified', 'government_verified']);

const FORMAT_WORDS: Record<string, string> = { coupon: 'Coupon', postcard: 'Postcard', customer_note: 'Customer note' };

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Mail & Offers (Wave E): the business's mail campaigns to verified homes nearby and its free notes to its own
 * customers. The list, the four-step composer (`view=new`, or `draft=<id>` to go on with one, on a `step` when it says so)
 * one campaign's results (`campaign=<id>`) and the 90-day totals (`view=totals`) share the tab. Shown only while `business_mail_campaigns` is on for the person.
 */
export default function MailOffersTab({ businessId, business, profile, locations, canManage, onScan, onOrderingSettings, onPunchCard }: {
  businessId: string;
  business: BusinessUser;
  profile: BusinessProfile | null;
  locations: BusinessLocation[];
  canManage: boolean;
  /** Opens Scan coupon; null for someone who can't. */
  onScan: (() => void) | null;
  /** Opens the ordering settings; null for someone who can't. */
  onOrderingSettings: (() => void) | null;
  /** Opens the punch card; null for someone who can't set one up. */
  onPunchCard: (() => void) | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const campaignId = searchParams.get('campaign');
  const draftId = searchParams.get('draft');
  const composing = searchParams.get('view') === 'new' || Boolean(draftId);
  const adding = searchParams.get('view') === 'totals';

  const [campaigns, setCampaigns] = useState<MailCampaign[] | null>(null);
  const [summary, setSummary] = useState<mailCampaignTypes.MailSummaryCard | null>(null);
  const [error, setError] = useState('');
  // The server keeps the list from a business that isn't verified and published: the note above it says so, and what to do.
  const [notYet, setNotYet] = useState(false);

  const go = useCallback((params: Record<string, string>) => {
    const next = new URLSearchParams({ tab: 'mail', ...params });
    router.push(`${window.location.pathname}?${next.toString()}`);
  }, [router]);

  // Only the newest read counts: a slow earlier one never replaces it.
  const listRead = useRef(0);
  const load = useCallback(async () => {
    const turn = ++listRead.current;
    try {
      const { campaigns: list, card } = await mailCampaigns.listMailCampaigns(businessId, { limit: 50 });
      if (turn !== listRead.current) return;
      setCampaigns(list);
      setSummary(card ?? null);
      setNotYet(false);
      setError('');
    } catch (e) {
      if (turn !== listRead.current) return;
      const { code, message } = apiError(e);
      setNotYet(code === 'business_not_verified');
      setError(code === 'business_not_verified' ? '' : message);
    }
  }, [businessId]);
  // Read again whenever the list comes back into view (a campaign was just made, paid for or ended).
  useEffect(() => { if (!composing && !campaignId && !adding) void load(); }, [load, composing, campaignId, adding]);

  // For a draft a results page just made: what is different from the campaign it came from.
  const [madeFrom, setMadeFrom] = useState<{ id: string; said: string } | null>(null);
  // A draft, or a campaign whose card step was left before paying, opens the composer from the server's own copy of
  // it (its `composer` answers every step), read fresh each time.
  const [draft, setDraft] = useState<MailCampaign | null>(null);
  const [draftError, setDraftError] = useState('');
  const draftRead = useRef(0);
  const loadDraft = useCallback(async (id: string) => {
    const turn = ++draftRead.current;
    setDraftError('');
    try {
      const { campaign } = await mailCampaigns.getMailCampaign(businessId, id);
      if (turn !== draftRead.current) return;
      if (campaign.status === 'draft' || campaign.status === 'funding_pending') setDraft(campaign);
      // Paid for or ended meanwhile: its results page.
      else router.replace(`${window.location.pathname}?tab=mail&campaign=${id}`);
    } catch (e) {
      if (turn === draftRead.current) setDraftError(apiError(e).message);
    }
  }, [businessId, router]);
  useEffect(() => {
    // A read still on its way is for the draft that was left.
    draftRead.current += 1;
    setDraft(null);
    if (draftId) void loadDraft(draftId);
  }, [draftId, loadDraft]);

  const verified = VERIFIED.has(String(profile?.verification_status || ''));
  const ready = verified && Boolean(profile?.is_published) && !notYet;
  const canProve = useFeatureFlag('business_claim', { enabled: canManage && !verified });

  if (campaignId) {
    return (
      <CampaignDashboard key={campaignId} businessId={businessId} campaignId={campaignId} canManage={canManage} onBack={() => go({})}
        onDraft={(id, step, said) => { setMadeFrom({ id, said }); go({ draft: id, step }); }} onScan={onScan} onOrderingSettings={onOrderingSettings}
        onTotals={() => go({ view: 'totals' })} onPunchCard={onPunchCard} />
    );
  }

  if (adding) {
    return <MailTotals businessId={businessId} onBack={() => go({})} onNewDraft={canManage && ready ? (kind) => go({ view: 'new', offer: kind }) : null} />;
  }

  if (composing && canManage) {
    if (draftId && draft?.id !== draftId) {
      return draftError
        ? <p role="alert" className="text-sm text-app-text-secondary">{draftError} <button type="button" onClick={() => void loadDraft(draftId)} className="font-semibold text-violet-600 hover:underline">Try again</button> · <button type="button" onClick={() => go({})} className="font-semibold text-violet-600 hover:underline">Back to Mail &amp; Offers</button></p>
        : <div className="h-64 animate-pulse rounded-2xl bg-app-surface-sunken" role="status" aria-label="Opening your draft" />;
    }
    return (
      <CampaignComposer key={draft?.id || 'new'} businessId={businessId} business={business} verified={verified} locations={locations}
        draft={draft} openOn={searchParams.get('step') === 'audience' ? 'audience' : searchParams.get('step') === 'offer' ? 'offer' : null}
        startAs={searchParams.get('format') === 'customer_note' ? 'customer_note' : null}
        startWith={searchParams.get('offer')} sellItemId={searchParams.get('sell')} onOrderingSettings={onOrderingSettings}
        madeFrom={madeFrom && madeFrom.id === draftId ? madeFrom.said : null} onClose={() => go({})} onDone={(id) => go({ campaign: id })} />
    );
  }

  return (
    <div className="space-y-5" data-testid="mail-offers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-app-text">Mail &amp; Offers</h2>
          <p className="text-sm text-app-text-secondary">Coupons and postcards to verified homes nearby, in their morning mail. You pay only for mail that is read.</p>
        </div>
        {canManage ? (
          <button type="button" onClick={() => go({ view: 'new' })} disabled={!ready}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
            <Plus className="h-4 w-4" aria-hidden="true" /> Send local mail
          </button>
        ) : null}
      </div>

      {!ready ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          {verified ? 'Publish your business page to send local mail.' : (
            <>
              Mail goes out only from businesses Pantopus has verified.{' '}
              {canProve && canManage
                ? <Link href={`/app/businesses/${businessId}/claim`} className="font-semibold underline">Verify your business</Link>
                : 'Verify your business'} to send local mail.
            </>
          )}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-app-text-secondary">{error} <button type="button" onClick={() => void load()} className="font-semibold text-violet-600 hover:underline">Try again</button></p>
      ) : !campaigns && !notYet ? (
        <div className="space-y-2" role="status" aria-label="Loading your campaigns">
          {[1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-xl bg-app-surface-sunken" />)}
        </div>
      ) : notYet || !campaigns?.length ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-app-border px-6 py-12 text-center">
          <Mailbox className="h-10 w-10 text-app-text-muted" aria-hidden="true" />
          <h3 className="mt-3 text-base font-semibold text-app-text">{notYet ? 'What you can send' : 'No mail sent yet'}</h3>
          <p className="mt-1 max-w-sm text-sm text-app-text-secondary">
            Send a coupon to verified homes around your storefront, or a free note to the customers you already have. No addresses are ever shown to you.
          </p>
        </div>
      ) : (
        <>
        {summary ? <NinetyDays summary={summary} onOpen={() => go({ view: 'totals' })} /> : null}
        <ul className="divide-y divide-app-border-subtle overflow-hidden rounded-2xl border border-app-border bg-app-surface" data-testid="campaign-list">
          {campaigns.map((campaign) => {
            const draft = campaign.status === 'draft';
            const unpaid = campaign.status === 'funding_pending';
            const Icon = campaign.format === 'customer_note' ? MessageSquareHeart : campaign.format === 'coupon' ? Ticket : Mailbox;
            const pill = campaign.creative.offer?.pill;
            return (
              <li key={campaign.id}>
                <button type="button" disabled={(draft || unpaid) && !canManage}
                  onClick={() => (draft || unpaid ? go({ draft: campaign.id }) : go({ campaign: campaign.id }))}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-app-hover disabled:hover:bg-transparent">
                  <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-app-surface-sunken text-app-text-secondary"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2">
                      <span className="line-clamp-2 text-sm font-semibold text-app-text sm:line-clamp-1">{campaign.name || campaign.creative.headline || 'Untitled'}</span>
                      {pill ? <span className="flex-shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-extrabold" style={{ background: '#fef3c7', color: '#b45309' }}>{pill}</span> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-app-text-secondary sm:mt-0 sm:truncate">
                      {FORMAT_WORDS[campaign.format] || campaign.format}
                      {campaign.results?.money ? ` · ${campaign.results.money}` : campaign.format !== 'customer_note' && campaign.budget_total_cents > 0 ? ` · ${formatCents(campaign.budget_total_cents)} budget` : ''}
                      {draft ? ` · edited ${day(campaign.updated_at)}` : ` · ${campaign.dispatch_completed_at ? `delivered to ${campaign.delivered_count == null ? 'fewer than 10' : campaign.delivered_count.toLocaleString()}` : `arrives ${day(campaign.deliver_at)}`}`}
                    </span>
                    {campaign.results?.result ? <span className="mt-0.5 block text-[13px] font-semibold tabular-nums text-app-text">{campaign.results.result}</span> : null}
                  </span>
                  <span className={`flex-shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${campaignStatusTone(campaign.status)}`}>{draft ? 'Draft · continue' : unpaid ? 'Waiting for payment · continue' : (campaign.status === 'disputed' && campaign.results?.status) || campaignStatusWords(campaign.status)}</span>
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-text-secondary" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
        </>
      )}
    </div>
  );
}
