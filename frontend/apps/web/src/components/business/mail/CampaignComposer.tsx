'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, BadgeCheck, Check, ImagePlus, Lightbulb, Lock, MailCheck, ShieldCheck, Trash2 } from 'lucide-react';
import { mailCampaignMoney, mailCampaigns, upload } from '@pantopus/api';
import type { BusinessLocation, BusinessUser, MailCampaign, MailCampaignInput, ReachEstimate, businessMoney } from '@pantopus/api';
import PayWithStripe from '@/components/money/PayWithStripe';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import CampaignForecast from './CampaignForecast';
import CouponTicket, { BusinessMark, QrGlyph } from '@/components/mailbox/offers/CouponTicket';

const CoverageMap = dynamic(() => import('./CoverageMap'), { ssr: false });

type Format = mailCampaigns.CampaignFormat;
type DiscountType = mailCampaigns.CampaignDiscountType;
type Mode = mailCampaigns.CampaignRedemptionMode;
type Segment = mailCampaigns.CampaignAudienceSegment;
type TargetOption = mailCampaigns.CampaignOrderTargetOption;
type RemainingItem = mailCampaigns.RemainingItems['items'][number];
type Target = mailCampaigns.CampaignOrderTarget;

const COUNTER: Target = { type: 'business_page', id: null };
const targetKey = (t: { type: string; id?: string | null }) => `${t.type}:${t.id ?? ''}`;

const RADII: mailCampaigns.CampaignRadiusMiles[] = [0.5, 1, 2, 3, 5];
const RADIUS_WORDS: Record<number, string> = { 0.5: 'walkable', 1: 'around the corner', 2: 'the neighborhood', 3: 'this side of town', 5: 'town-wide' };
/** What these take off depends on what is on the counter, so the server takes them in store only. */
const IN_STORE_TYPES = new Set<Form['discountType']>(['free_item', 'bogo']);
// What a server from before the area's own budgets offered (its estimate names no choices).
const BUDGET_PRESETS = [5000, 10000, 20000];
const BUDGET_MIN = 2500;
const BUDGET_FLOOR = 500;
const BUDGET_MAX = 500000;
const wholeDollars = (cents: number) => formatCents(cents).replace(/\.00$/, '');
const STEPS = ['Format', 'Offer', 'Audience', 'Budget'] as const;
const NOTE_STEPS = ['Format', 'Your note', 'Who gets it', 'Delivery'] as const;

const FORMATS: Array<{ key: Format; title: string; line: string; tag?: string }> = [
  { key: 'coupon', title: 'Coupon ticket', line: 'A coupon people use on Pantopus or show in store.' },
  { key: 'postcard', title: 'Local postcard', line: 'A headline and a few lines: an opening, a new menu, a reminder.' },
  { key: 'customer_note', title: 'Customer note', line: 'To your own customers and followers. Two a month.', tag: 'Free' },
];

const SEGMENTS: Array<{ key: Segment; label: string }> = [
  { key: 'all', label: 'All verified homes' },
  { key: 'new_movers_90d', label: 'Just moved in (under 90 days)' },
  { key: 'non_customers', label: "People who haven't visited yet" },
  { key: 'returning_customers', label: 'Past customers' },
];

interface Form {
  /** What the business wants from it; it only chooses what is offered first. */
  goal: mailCampaigns.CampaignGoal | null;
  format: Format;
  name: string;
  discountType: DiscountType;
  percent: string;
  amount: string;
  itemLabel: string;
  minPurchase: string;
  mode: Mode;
  codePrefix: string;
  headline: string;
  subline: string;
  body: string;
  finePrint: string;
  ownFinePrint: boolean;
  expiry: '7' | '14' | '30' | 'date';
  expiresOn: string;
  audienceMode: 'radius' | 'zipcodes';
  locationId: string | null;
  radius: mailCampaigns.CampaignRadiusMiles;
  zipcodes: string;
  segment: Segment;
  budgetCents: number;
  customBudget: string;
  deliverOn: string;
  /** The campaign's photo, as the upload answered it. */
  heroUrl: string;
  /** What "Order on Pantopus" opens: the counter, or a service booked and paid online. */
  orderTarget: Target;
  /** The item this mail is there to sell ("Sell what I have left"), and whether it pauses once that is sold out. */
  sellItemId: string | null;
  pauseSoldOut: boolean;
  /** The headline that item brought: it goes when the item does. */
  itemHeadline: string;
  /** Once the draft has had one, taking it back is said too. */
  hadItem: boolean;
  /** A postcard's or a note's button: its words and the link it opens. Both, or neither. */
  ctaLabel: string;
  ctaUrl: string;
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] || '') + (words[1]?.[0] || words[0]?.[1] || '')).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function blankForm(business: BusinessUser, locations: BusinessLocation[]): Form {
  const primary = locations.find((l) => l.is_primary && l.location) || locations.find((l) => l.location) || locations[0];
  return {
    goal: null, format: 'coupon', name: '', discountType: 'percentage', percent: '25', amount: '5', itemLabel: '', minPurchase: '', mode: 'both',
    codePrefix: initialsOf(business.name || '').slice(0, 4), headline: '', subline: '', body: '', finePrint: '', ownFinePrint: false,
    expiry: '14', expiresOn: '', audienceMode: 'radius', locationId: primary?.id ?? null, radius: 2, zipcodes: '', segment: 'all',
    budgetCents: 10000, customBudget: '', deliverOn: '', heroUrl: '', orderTarget: COUNTER,
    sellItemId: null, pauseSoldOut: true, itemHeadline: '', hadItem: false, ctaLabel: '', ctaUrl: '',
  };
}

const dollars = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, '');

/** The form as the campaign's own `composer` answers it: every step opens as it was left. */
function formFromDraft(draft: MailCampaign, base: Form): Form {
  const c = draft.composer;
  const offer = c.offer;
  const days = c.expires_in_days;
  return {
    ...base,
    goal: c.goal ?? null,
    format: c.format,
    name: c.name || '',
    discountType: offer?.discount_type ?? base.discountType,
    percent: offer?.discount_type === 'percentage' && offer.discount_value ? String(offer.discount_value) : base.percent,
    amount: offer?.discount_type === 'fixed' && offer.discount_value ? dollars(offer.discount_value) : base.amount,
    itemLabel: offer?.item_label || '',
    minPurchase: offer?.min_purchase_cents ? dollars(offer.min_purchase_cents) : '',
    // One saved before free items and two for ones were in store only opens as the server keeps it now.
    mode: offer && IN_STORE_TYPES.has(offer.discount_type) ? 'instore' : offer?.redemption_mode ?? base.mode,
    codePrefix: offer ? offer.code_prefix || '' : base.codePrefix,
    headline: c.creative.headline || '',
    subline: c.creative.subline || '',
    body: c.creative.body || '',
    // The composer's fine print is the business's own; null means the server writes it.
    finePrint: c.creative.fine_print || '',
    ownFinePrint: Boolean(c.creative.fine_print),
    expiry: c.expires_on ? 'date' : days === 7 || days === 30 ? (String(days) as '7' | '30') : '14',
    expiresOn: c.expires_on || '',
    audienceMode: c.audience_mode === 'zipcodes' ? 'zipcodes' : 'radius',
    locationId: c.business_location_id ?? base.locationId,
    radius: c.radius_miles ?? base.radius,
    zipcodes: c.zipcodes.join(', '),
    segment: c.audience_segment,
    budgetCents: c.budget_total_cents || base.budgetCents,
    customBudget: c.budget_total_cents && !BUDGET_PRESETS.includes(c.budget_total_cents) ? dollars(c.budget_total_cents) : '',
    deliverOn: c.deliver_on || '',
    heroUrl: c.creative.hero_image_url || '',
    orderTarget: offer?.order_target ? { type: offer.order_target.type, id: offer.order_target.id ?? null } : COUNTER,
    sellItemId: c.sell_item_id ?? null,
    hadItem: Boolean(c.sell_item_id),
    itemHeadline: c.item_headline ?? '',
    pauseSoldOut: c.sell_item_id ? c.pause_when_sold_out === true : base.pauseSoldOut,
    ctaLabel: c.creative.cta?.label ?? '',
    ctaUrl: c.creative.cta?.url ?? '',
  };
}

/** A new coupon of the kind the totals page suggested. */
function withKind(form: Form, kind: string | null): Form {
  if (kind !== 'percentage' && kind !== 'fixed' && kind !== 'free_item' && kind !== 'bogo') return form;
  return { ...form, format: 'coupon', discountType: kind, mode: IN_STORE_TYPES.has(kind) ? 'instore' : form.mode };
}

/** How far a draft got: the first step that still wants an answer. */
function draftStep(draft: MailCampaign): number {
  if (draft.status === 'funding_pending') return 3;
  const c = draft.composer;
  if (!c.creative.headline) return 1;
  if (c.format === 'customer_note') return 2;
  return c.budget_total_cents > 0 ? 3 : 2;
}

/** The button's link as the server reads it: "HTTPS://" typed by a capitalizing keyboard is the same address. */
const linkOf = (text: string) => text.trim().replace(/^https:\/\//i, 'https://');

function isLink(text: string): boolean {
  if (!text.startsWith('https://') || text.length > 1000 || /\s/.test(text)) return false;
  try { return new URL(text).hostname.includes('.'); } catch { return false; }
}

/** What is wrong with a postcard's or a note's button; empty when there is none, or it can be sent. */
function buttonProblem(form: Pick<Form, 'format' | 'ctaLabel' | 'ctaUrl'>): string {
  if (form.format === 'coupon') return '';
  const link = linkOf(form.ctaUrl);
  if (link && !isLink(link)) return 'A link starts with https:// (for example https://yourshop.com/menu).';
  if (form.ctaLabel.trim() && !link) return 'Add the link your button opens, or clear its words.';
  if (link && !form.ctaLabel.trim()) return 'Add words for your button, or clear the link.';
  return '';
}

const zipList = (text: string) => [...new Set(text.split(/[\s,]+/).map((z) => z.trim()).filter((z) => /^\d{5}$/.test(z)))];

/** What the form says, as the server takes it. Null (with why) while a required piece is missing. */
function toInput(form: Form, step: number): { input: MailCampaignInput | null; missing: string } {
  const headline = form.headline.trim();
  if (!headline) return { input: null, missing: 'Write a headline.' };
  // A notice template's blanks: "We’re closed [day]" never goes out like that.
  if (form.format !== 'coupon' && /\[[^\]]+\]/.test(`${headline} ${form.body}`)) return { input: null, missing: 'Fill in the words in [brackets] first.' };
  const wrongButton = buttonProblem(form);
  if (wrongButton) return { input: null, missing: wrongButton };
  const note = form.format === 'customer_note';
  const input: MailCampaignInput = {
    name: (form.name.trim() || headline).slice(0, 120),
    goal: form.goal,
    format: form.format,
    audience_mode: note ? 'own_customers' : form.audienceMode,
    creative: {
      headline,
      subline: form.subline.trim() || null,
      body: form.format === 'coupon' ? null : form.body.trim() || null,
      hero_image_url: form.heroUrl || null,
      ...(form.format !== 'coupon' ? { cta: form.ctaLabel.trim() ? { label: form.ctaLabel.trim(), url: linkOf(form.ctaUrl) } : null } : {}),
      ...(form.format === 'coupon' ? { fine_print: form.ownFinePrint && form.finePrint.trim() ? form.finePrint.trim() : null } : {}),
    },
    deliver_on: form.deliverOn || null,
  };
  if (form.expiry === 'date') {
    if (!form.expiresOn) return { input: null, missing: 'Choose the last day of the offer.' };
    input.expires_on = form.expiresOn;
  } else {
    input.expires_in_days = Number(form.expiry) as 7 | 14 | 30;
    input.expires_on = null;
  }
  if (!note) {
    if (form.locationId) input.business_location_id = form.locationId;
    input.audience_segment = form.segment;
    if (form.audienceMode === 'radius') input.radius_miles = form.radius;
    else {
      const zips = zipList(form.zipcodes);
      // Before the audience step a draft is saved with the ring; the ZIP codes come with that step.
      if (zips.length === 0 && step >= 2) return { input: null, missing: 'Enter 1 to 5 five-digit ZIP codes.' };
      if (zips.length) input.zipcodes = zips.slice(0, 5); else { input.audience_mode = 'radius'; input.radius_miles = form.radius; }
    }
    if (step >= 3) input.budget_total_cents = form.budgetCents;
  }
  // Said only for mail about an item, or to take one back: a server from before it wouldn't know the words.
  if (!note && (form.sellItemId || form.hadItem)) { input.sell_item_id = form.sellItemId; input.pause_when_sold_out = Boolean(form.sellItemId) && form.pauseSoldOut; input.item_headline = form.sellItemId ? form.itemHeadline || null : null; }
  if (form.format === 'coupon') {
    const offer: mailCampaigns.CampaignOfferInput = {
      discount_type: form.discountType, redemption_mode: form.mode,
      // An in-store coupon opens no checkout; the server keeps the counter for it.
      order_target: form.mode === 'instore' || form.orderTarget.type === 'business_page' ? { type: 'business_page' } : { type: form.orderTarget.type, ...(form.orderTarget.id ? { id: form.orderTarget.id } : {}) },
      code_prefix: /^[A-Za-z0-9]{2,8}$/.test(form.codePrefix) ? form.codePrefix.toUpperCase() : null,
    };
    if (form.discountType === 'percentage') {
      const pct = Number(form.percent);
      if (!Number.isInteger(pct) || pct < 1 || pct > 100) return { input: null, missing: 'A percentage is a whole number from 1 to 100.' };
      offer.discount_value = pct;
    } else if (form.discountType === 'fixed') {
      const cents = parseDollars(form.amount);
      if (cents === null || cents < 50) return { input: null, missing: 'An amount off is 50¢ or more.' };
      offer.discount_value = cents;
    } else {
      if (!form.itemLabel.trim()) return { input: null, missing: 'Say which item the offer is for.' };
      offer.item_label = form.itemLabel.trim();
    }
    const min = form.minPurchase.trim() ? parseDollars(form.minPurchase) : 0;
    if (min === null) return { input: null, missing: 'The minimum purchase is an amount of money.' };
    offer.min_purchase_cents = min;
    input.offer = offer;
  }
  return { input, missing: '' };
}

/** The pill as it will read, for the preview before the server has saved a draft (the server's own once it has). */
function pillPreview(form: Form): string {
  if (form.discountType === 'percentage') return `${form.percent || '0'}% OFF`;
  if (form.discountType === 'fixed') { const cents = parseDollars(form.amount); return `${cents ? formatCents(cents).replace(/\.00$/, '') : '$0'} OFF`; }
  if (form.discountType === 'free_item') return `FREE ${(form.itemLabel || 'ITEM').toUpperCase()}`;
  return 'BOGO';
}

function morningText(iso: string | null | undefined, deliverOn: string): string {
  const date = deliverOn ? new Date(`${deliverOn}T12:00:00`) : iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}

const field = 'w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-2 focus:ring-violet-500';
const label = 'mb-1 block text-xs font-medium text-app-text-secondary';
const primaryButton = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50';
const quietButton = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-app-border bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

/**
 * "Send Local Mail" (Wave E, surface 1): four steps on the left, the resident's view on the right (stacked on a
 * phone). The draft is the server's: it is saved as the owner goes, the reach, the paper comparison, the fine print
 * and every amount come back from it, and nothing is charged until the card step. The creative locks once funded.
 */
export default function CampaignComposer({ businessId, business, verified, locations, draft, openOn = null, startAs = null, madeFrom = null, startWith = null, sellItemId = null, onOrderingSettings = null, onClose, onDone }: {
  businessId: string;
  business: BusinessUser;
  verified: boolean;
  locations: BusinessLocation[];
  /** A draft to go on with. */
  draft?: MailCampaign | null;
  /** The step a draft opens on, when a results page made it for one change; otherwise the first that wants an answer. */
  openOn?: mailCampaigns.CampaignDraftStep | null;
  /** What a new one starts as, when the button that opened it was for that ("Write them a free note"). */
  startAs?: Form['format'] | null;
  /** What a new one is about, when a link said it ("Draft a mail for my squash"): an item with a count that can be ordered now. */
  sellItemId?: string | null;
  /** What is different from the campaign a results page made this draft from, said on the step it opens on. */
  madeFrom?: string | null;
  /** The kind of coupon a new draft starts with, when the totals page suggested one. */
  startWith?: string | null;
  /** Opens the ordering settings; null for someone who can't. */
  onOrderingSettings?: (() => void) | null;
  onClose: () => void;
  /** Funded or sent: open its page. */
  onDone: (campaignId: string) => void;
}) {
  const base = useMemo(() => blankForm(business, locations), [business, locations]);
  const [form, setForm] = useState<Form>(() => (draft ? formFromDraft(draft, base) : withKind(startAs ? { ...base, format: startAs } : base, startWith)));
  // A campaign whose card step was opened is locked by the server (waiting for payment): only paying is left.
  const [locked, setLocked] = useState(draft?.status === 'funding_pending');
  const [step, setStep] = useState(!draft ? 0 : openOn && draft.status === 'draft' ? (openOn === 'offer' ? 1 : 2) : draftStep(draft));
  const [saved, setSaved] = useState<MailCampaign | null>(draft ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reach, setReach] = useState<ReachEstimate | null>(null);
  const [reachError, setReachError] = useState('');
  const [sheet, setSheet] = useState<mailCampaignMoney.MailCampaignFundingSheet | null>(null);
  const [done, setDone] = useState<{ kind: 'funded' | 'processing' | 'rejected' | 'sent'; text: string } | null>(null);
  const fundKey = useRef(requestId().replace(/-/g, '').slice(0, 32));
  const set = <K extends keyof Form>(key: K, value: Form[K]) => { setForm((f) => ({ ...f, [key]: value })); setError(''); };

  const note = form.format === 'customer_note';
  const steps = note ? NOTE_STEPS : STEPS;

  // ---- what "Order on Pantopus" can open: the counter, then the services booked and paid online ----
  const [targets, setTargets] = useState<TargetOption[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    mailCampaigns.listOrderTargets(businessId)
      .then((answer) => { if (!cancelled) setTargets(answer.targets); })
      .catch(() => { if (!cancelled) setTargets([]); });
    return () => { cancelled = true; };
  }, [businessId]);
  // Goals, notice templates and where a button can lead. Without them the composer is as it was.
  const [help, setHelp] = useState<mailCampaigns.ComposerHelp | null>(null);
  useEffect(() => {
    let cancelled = false;
    mailCampaigns.getComposerHelp(businessId).then((answer) => { if (!cancelled) setHelp(answer); }).catch(() => {});
    return () => { cancelled = true; };
  }, [businessId]);
  const formatLocked = Boolean(saved) && Boolean(draft);
  const left = help?.remaining?.items.length ? help.remaining : null;
  const [choosingLeft, setChoosingLeft] = useState(false);
  // Once, as soon as the list is here: chosen as if tapped, and theirs to change.
  const [takenUp, setTakenUp] = useState(false);
  const sellItem = left?.items.find((item) => item.id === form.sellItemId) ?? null;
  /** The mail as it starts for one item that is left: its words unless they wrote their own, and what it opens. */
  const forItem = (f: Form, item: RemainingItem): Form => {
    const ours = !f.headline.trim() || f.headline.trim() === f.itemHeadline;
    return {
      ...f, goal: 'sell_remaining', sellItemId: item.id, hadItem: true, itemHeadline: item.headline, headline: ours ? item.headline : f.headline, segment: 'all',
      orderTarget: { type: 'catalog_item', id: item.id }, ...(f.format === 'postcard' ? { ctaLabel: 'Order now', ctaUrl: item.url } : {}),
    };
  };
  const asked = !draft && !takenUp ? help?.remaining?.items.find((item) => item.id === sellItemId) : undefined;
  if (asked) {
    setTakenUp(true);
    setForm((f) => (f.sellItemId ? f : forItem(f, asked)));
  }
  /** The mail without its item again: what choosing it brought goes with it, words of their own stay. */
  const withoutItem = (f: Form): Form => {
    const id = f.sellItemId;
    if (!id) return f;
    const brought = f.ctaUrl.includes(id);
    return {
      ...f, sellItemId: null, itemHeadline: '', headline: f.itemHeadline && f.headline.trim() === f.itemHeadline ? '' : f.headline,
      orderTarget: f.orderTarget.type === 'catalog_item' && f.orderTarget.id === id ? COUNTER : f.orderTarget,
      ...(brought ? { ctaLabel: '', ctaUrl: '' } : {}),
    };
  };
  /** The form in another format. "We're closed [day]" is a notice's, never a coupon's: those words don't go along. */
  const inFormat = (was: Form, format: Format, f = format === 'customer_note' ? withoutItem(was) : was): Form => ({ ...f, format, ...(format === 'coupon' && help?.notices.some((n) => n.headline === f.headline && n.body === f.body)
    ? { headline: '', body: '', ctaLabel: '', ctaUrl: '' } : {}),
    ...(format === 'postcard' && f.sellItemId && sellItem ? { ctaLabel: 'Order now', ctaUrl: sellItem.url } : {}) });
  const chooseGoal = (goal: mailCampaigns.ComposerHelp['goals'][number]) => {
    setChoosingLeft(false);
    setForm((f) => (f.goal === goal.key ? { ...f, goal: null } : { ...inFormat(withoutItem(f), formatLocked ? f.format : goal.format), goal: goal.key, segment: goal.segment ?? 'all' }));
    setReach(null);
    setError('');
  };
  const chooseNotice = (notice: mailCampaigns.ComposerHelp['notices'][number]) => {
    setForm((f) => ({ ...f, headline: notice.headline, body: notice.body, ctaLabel: notice.cta?.label ?? '', ctaUrl: notice.cta?.url ?? '' }));
    setError('');
  };
  const chosenTarget = targets?.find((t) => targetKey(t) === targetKey(form.orderTarget)) ?? null;

  // ---- the photo: uploaded for this business's campaigns, cropped to 16:9 by the server ----
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);
  const dayInput = useRef<HTMLInputElement>(null);
  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError('');
    if (!file.type.startsWith('image/')) { setPhotoError('Choose a picture (JPEG, PNG or WebP).'); return; }
    if (file.size > 10 * 1024 * 1024) { setPhotoError('That picture is over 10 MB. Choose a smaller one.'); return; }
    setPhotoBusy(true);
    try {
      const photo = await upload.uploadMailCampaignPhoto(businessId, file);
      set('heroUrl', photo.url);
    } catch (e) {
      setPhotoError(apiError(e).message);
    } finally {
      setPhotoBusy(false);
      if (photoInput.current) photoInput.current.value = '';
    }
  };
  const location = locations.find((l) => l.id === form.locationId) || null;
  const zips = useMemo(() => zipList(form.zipcodes), [form.zipcodes]);
  const zipKey = zips.join(',');

  // ---- the server's reach for the audience as it is set (k-anonymous: rounded, and no number under 25 homes) ----
  useEffect(() => {
    if (step < 2 && !note) return;
    if (!note && form.audienceMode === 'zipcodes' && zips.length === 0) { setReach(null); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      mailCampaigns.estimateReach(businessId, note ? { audience_mode: 'own_customers' } : {
        audience_mode: form.audienceMode,
        business_location_id: form.locationId,
        ...(form.audienceMode === 'radius' ? { radius_miles: form.radius } : { zipcodes: zips.slice(0, 5) }),
        audience_segment: form.segment,
        ...(step >= 3 && form.budgetCents >= BUDGET_FLOOR ? { budget_total_cents: form.budgetCents } : {}),
      })
        .then(({ estimate }) => { if (!cancelled) { setReach(estimate); setReachError(''); } })
        .catch((e) => { if (!cancelled) { setReach(null); setReachError(apiError(e).message); } });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, note, step, form.audienceMode, form.locationId, form.radius, zipKey, form.segment, form.budgetCents]);

  // ---- the budgets this area can be sent for ----
  // A small town is offered what its homes can cost, never a $25 it couldn't spend (the server's own numbers).
  const neighborhood = reach && reach.audience_mode !== 'own_customers' ? reach : null;
  const area = neighborhood && !neighborhood.below_floor ? neighborhood.pantopus : null;
  const budgetChoices = area?.budget_choices_cents?.length ? area.budget_choices_cents : BUDGET_PRESETS;
  const budgetMin = area?.min_budget_cents ?? BUDGET_MIN;
  // Until they choose one, the budget follows the area: what covers every home in a small one, the usual $100 in any other.
  const budgetTouched = useRef(Boolean(draft?.budget_total_cents));
  const areaBudget = !area?.budget_choices_cents?.length ? null
    : area.max_budget_cents < BUDGET_PRESETS[0] ? Math.max(area.max_budget_cents, budgetMin) : 10000;
  useEffect(() => {
    if (budgetTouched.current || locked || areaBudget === null) return;
    setForm((f) => (f.budgetCents === areaBudget ? f : { ...f, budgetCents: areaBudget, customBudget: '' }));
  }, [areaBudget, locked]);

  // ---- saving the draft ----
  const savedRef = useRef(saved);
  useEffect(() => { savedRef.current = saved; }, [saved]);
  const lastSent = useRef('');
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback(async (atStep: number): Promise<MailCampaign | null> => {
    if (locked) return savedRef.current;
    const { input, missing } = toInput(form, atStep);
    if (!input) { setError(missing); return null; }
    // One save at a time: a second one waits, so a draft is never created twice.
    const before = inFlight.current;
    let done: () => void = () => {};
    inFlight.current = new Promise<void>((resolve) => { done = resolve; });
    await before.catch(() => {});
    try {
      return await saveNow(input);
    } finally {
      done();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, form, locked]);
  const saveNow = async (input: MailCampaignInput): Promise<MailCampaign | null> => {
    const body = JSON.stringify(input);
    if (savedRef.current && body === lastSent.current) return savedRef.current;
    setSaving(true);
    try {
      const { campaign } = savedRef.current
        ? await mailCampaigns.updateMailCampaign(businessId, savedRef.current.id, input)
        : await mailCampaigns.createMailCampaign(businessId, input);
      lastSent.current = body;
      savedRef.current = campaign;
      setSaved(campaign);
      setError('');
      return campaign;
    } catch (e) {
      setError(apiError(e).message);
      return null;
    } finally {
      setSaving(false);
    }
  };

  // While the offer is being written, the draft is saved a moment after typing stops, so the fine print and the
  // pill shown are the server's own.
  const offerKey = [form.format, form.discountType, form.percent, form.amount, form.itemLabel, form.minPurchase, form.mode, form.headline,
    form.subline, form.body, form.expiry, form.expiresOn, form.ownFinePrint, form.ownFinePrint ? form.finePrint : '', form.heroUrl,
    targetKey(form.orderTarget), form.ctaLabel, form.ctaUrl].join('|');
  useEffect(() => {
    if (step !== 1 || sheet || done || locked) return;
    if (!toInput(form, 1).input) return;
    const timer = setTimeout(() => { void save(1); }, 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerKey, step]);

  // On the last step the draft is saved a moment after a change, so what to expect is about this budget and this morning.
  useEffect(() => {
    if (step !== 3 || note || sheet || done || locked) return;
    const timer = setTimeout(() => { void save(3); }, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.budgetCents, form.deliverOn, form.pauseSoldOut, step]);

  const selling = choosingLeft || Boolean(form.sellItemId);
  const next = async () => {
    if (step === 0 && selling && !form.sellItemId) { setError('Choose what you have left.'); return; }
    if (step === 0) { setStep(1); return; }
    const campaign = await save(step);
    if (!campaign) return;
    setStep((s) => Math.min(s + 1, 3));
  };

  const canLaunch = note ? (reach?.audience_mode === 'own_customers' ? reach.can_launch : false) : Boolean(reach && !reach.below_floor);

  const pay = async () => {
    const campaign = await save(3);
    if (!campaign) return;
    setSaving(true);
    try {
      setSheet(await mailCampaignMoney.fundMailCampaign(businessId, campaign.id, fundKey.current));
      setLocked(true);
    } catch (e) {
      setError(apiError(e).message);
    } finally {
      setSaving(false);
    }
  };

  const sendNote = async () => {
    const campaign = await save(3);
    if (!campaign) return;
    setSaving(true);
    try {
      const answer = await mailCampaigns.sendCustomerNote(businessId, campaign.id);
      setSaved(answer.campaign);
      setDone({ kind: 'sent', text: `Your note goes to up to ${answer.recipients} ${answer.recipients === 1 ? 'person' : 'people'} with the 7:00 a.m. mail${morningText(answer.campaign.deliver_at, '') ? ` on ${morningText(answer.campaign.deliver_at, '')}` : ''}. ${answer.sends_left} free ${answer.sends_left === 1 ? 'note' : 'notes'} left this month.` });
    } catch (e) {
      setError(apiError(e).message);
    } finally {
      setSaving(false);
    }
  };

  const funded = (result: mailCampaignMoney.MailCampaignFundingResult) => {
    setSheet(null);
    if (result.review === 'rejected') {
      setDone({ kind: 'rejected', text: "This campaign didn't pass our content check, so it won't be sent. Your card was refunded in full." });
    } else if (result.funding === 'processing') {
      setDone({ kind: 'processing', text: 'Your bank payment is on its way. The campaign is scheduled as soon as it clears.' });
    } else if (result.funding === 'funded') {
      setDone({ kind: 'funded', text: result.review === 'pending'
        ? 'Paid. We are checking the campaign once more, then it is scheduled for its 7:00 a.m. delivery.'
        : `Paid and scheduled. It arrives with the 7:00 a.m. mail${morningText(result.campaign.starts_at, '') ? ` on ${morningText(result.campaign.starts_at, '')}` : ''}.` });
    } else {
      setError("The payment hasn't gone through yet. Nothing was scheduled.");
    }
  };

  // ---- the preview's words ----
  const pill = saved?.creative.offer?.pill && lastSent.current ? saved.creative.offer.pill : pillPreview(form);
  const minCents = form.minPurchase.trim() ? parseDollars(form.minPurchase) : 0;
  const days = form.expiry === 'date' ? null : Number(form.expiry);
  const terms = [minCents ? `${formatCents(minCents)} minimum` : 'No minimum', days ? `${days} days` : form.expiresOn ? `Through ${new Date(`${form.expiresOn}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : null, '1 per home'].filter(Boolean).join(' · ');
  const offWords = pill === 'BOGO' ? 'BOGO' : pill.toLowerCase();
  const arrives = morningText(saved?.deliver_at, form.deliverOn);
  const own = reach && reach.audience_mode === 'own_customers' ? reach : null;

  if (done) {
    const good = done.kind !== 'rejected';
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-app-border bg-app-surface p-6 text-center" data-testid="campaign-done">
        <span className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${good ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}`}>
          {good ? <MailCheck className="h-6 w-6" aria-hidden="true" /> : <ShieldCheck className="h-6 w-6" aria-hidden="true" />}
        </span>
        <h2 className="mt-3 text-lg font-semibold text-app-text">
          {done.kind === 'sent' ? 'Your note is on its way' : done.kind === 'funded' ? 'Your campaign is scheduled' : done.kind === 'processing' ? 'Payment on its way' : 'Not sent'}
        </h2>
        <p className="mt-1 text-sm text-app-text-secondary">{done.text}</p>
        <div className="mt-5 flex justify-center gap-2">
          {saved && done.kind !== 'rejected' ? <button type="button" onClick={() => onDone(saved.id)} className={primaryButton}>Open the campaign</button> : null}
          <button type="button" onClick={onClose} className={quietButton}>Back to Mail &amp; Offers</button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="campaign-composer">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onClose} aria-label="Back to Mail & Offers" className="rounded-lg p-2 text-app-text-secondary hover:bg-app-hover hover:text-app-text">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-app-text">Send local mail</h2>
          <p className="truncate text-xs text-app-text-secondary">
            {business.name}{location?.address ? ` · ${location.address}` : ''}
          </p>
        </div>
        {verified ? (
          <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300">
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" /> Verified business
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* ── Left: the steps ───────────────────────────── */}
        <div className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5 lg:col-span-7">
          <ol className="flex items-center gap-1.5" aria-label="Steps">
            {steps.map((title, index) => {
              const state = index < step ? 'done' : index === step ? 'now' : 'later';
              return (
                <li key={title} className="flex min-w-0 flex-1 items-center gap-1.5" aria-current={state === 'now' ? 'step' : undefined}>
                  <button
                    type="button"
                    disabled={index > step || Boolean(sheet) || locked}
                    onClick={() => setStep(index)}
                    className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${state === 'done' ? 'bg-violet-600 text-white' : state === 'now' ? 'border-2 border-violet-600 text-violet-700' : 'border border-app-border text-app-text-secondary'}`}
                    aria-label={`Step ${index + 1}: ${title}`}
                  >
                    {state === 'done' ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
                  </button>
                  <span className={`hidden truncate text-xs font-semibold sm:inline ${state === 'later' ? 'text-app-text-secondary' : 'text-app-text'}`}>{title}</span>
                  {index < steps.length - 1 ? <span className="h-px min-w-[8px] flex-1 bg-app-border" aria-hidden="true" /> : null}
                </li>
              );
            })}
          </ol>
          <p className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary sm:hidden">{step + 1}. {steps[step]}</p>

          {madeFrom && openOn && step === (openOn === 'offer' ? 1 : 2) ? (
            <p className="flex items-start gap-2 rounded-lg bg-app-business-bg px-3 py-2.5 text-sm font-medium text-app-business" role="status" data-testid="made-from">
              <Lightbulb className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />{madeFrom}
            </p>
          ) : null}

          {/* Step 1: format */}
          {step === 0 && help?.goals.length ? (
            <div>
              <span className={label} id="composer-goal">What do you want from this?</span>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="composer-goal">
                {help.goals.map((goal) => (
                  <button key={goal.key} type="button" aria-pressed={form.goal === goal.key} onClick={() => chooseGoal(goal)}
                    className={`min-h-[40px] rounded-full border px-3.5 text-sm font-semibold ${form.goal === goal.key ? 'border-violet-600 bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-300' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>{goal.label}</button>
                ))}
                {left ? (
                  <button type="button" aria-pressed={selling} onClick={() => {
                    if (selling) { setChoosingLeft(false); setForm((f) => ({ ...withoutItem(f), goal: null })); return; }
                    setChoosingLeft(true);
                    setForm((f) => ({ ...inFormat(f, formatLocked || f.format !== 'customer_note' ? f.format : 'coupon'), goal: null }));
                  }}
                    className={`min-h-[40px] rounded-full border px-3.5 text-sm font-semibold ${selling ? 'border-violet-600 bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-300' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>{left.label}</button>
                ) : null}
              </div>
              {help && form.sellItemId && !sellItem ? (
                <div role="status" data-testid="composer-item-gone" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                  <p>{left ? 'The item you chose isn’t in this list now. It may be sold out or off sale. Choose another one, or go on without it.' : 'The item you chose may be sold out or off sale.'}</p>
                  <button type="button" onClick={() => { setChoosingLeft(false); setForm((f) => ({ ...withoutItem(f), goal: null })); }} className="mt-1 min-h-11 text-left font-semibold underline">Go on without an item</button>
                </div>
              ) : null}
              {selling && left ? (
                <div className="mt-4" data-testid="composer-left">
                  <span className={label} id="composer-left">{left.question}</span>
                  <div className="max-h-80 divide-y divide-app-border overflow-y-auto rounded-xl border border-app-border" role="radiogroup" aria-labelledby="composer-left">
                    {left.items.map((item) => {
                      const on = form.sellItemId === item.id;
                      return (
                        <button key={item.id} type="button" role="radio" aria-checked={on} onClick={() => { setForm((f) => forItem(f, item)); setError(''); }}
                          className={`flex w-full items-start gap-3 px-3 py-2.5 text-left ${on ? 'bg-violet-50/60 dark:bg-violet-950/25' : 'bg-app-surface hover:bg-app-hover'}`}>
                          <span className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border ${on ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border'}`}>{on ? <Check className="h-3 w-3" aria-hidden="true" /> : null}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-app-text">{item.name}</span>
                            <span className="block text-xs text-app-text-secondary">{item.line}</span>
                            {item.note ? <span className="block text-xs text-amber-800 dark:text-amber-200">{item.note}</span> : null}
                          </span>
                          <span className="flex-shrink-0 text-sm font-semibold tabular-nums text-app-text">{item.price_text}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-xs text-app-text-secondary">A coupon takes something off. A postcard sells it at full price.</p>
                </div>
              ) : null}
            </div>
          ) : null}
          {step === 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Format">
              {FORMATS.map((f) => {
                const on = form.format === f.key;
                // What suits the goal they picked; a coupon until they pick one.
                const suits = (help?.goals.find((g) => g.key === form.goal)?.format ?? 'coupon') === f.key;
                const tag = [f.tag, suits ? 'Recommended' : null].filter(Boolean).join(' · ');
                return (
                  <button key={f.key} type="button" role="radio" aria-checked={on} onClick={() => { if (form.format === f.key) return; setForm((was) => inFormat(was, f.key)); setError(''); setReach(null); }}
                    disabled={Boolean(saved) && saved?.format !== f.key && Boolean(draft)}
                    className={`rounded-xl border p-3 text-left transition disabled:opacity-40 ${on ? 'border-2 border-violet-600 bg-violet-50/60 dark:bg-violet-950/25' : 'border-app-border bg-app-surface hover:bg-app-hover'}`}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-app-text">{f.title}</span>
                      {tag ? <span className="rounded-full bg-app-surface-sunken px-1.5 py-0.5 text-[10px] font-semibold text-app-text-secondary">{tag}</span> : null}
                    </span>
                    <span className="mt-1 block text-xs text-app-text-secondary">{f.line}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {step === 0 && form.format !== 'coupon' && help?.notices.length ? (
            <div data-testid="composer-notices">
              <span className={label} id="composer-notice">Start from a notice <span className="font-normal">(optional)</span></span>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="composer-notice">
                {help.notices.map((notice) => {
                  const on = form.headline === notice.headline && form.body === notice.body;
                  return <button key={notice.key} type="button" aria-pressed={on} onClick={() => chooseNotice(notice)} className={`min-h-[40px] rounded-full border px-3.5 text-sm font-semibold ${on ? 'border-violet-600 bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-300' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>{notice.label}</button>;
                })}
              </div>
              {help.notices.some((notice) => form.headline === notice.headline && form.body === notice.body) ? (
                <div className="mt-3 rounded-xl border border-app-border bg-app-surface-sunken p-3">
                  <p className="text-sm font-semibold text-app-text">{form.headline}</p>
                  <p className="mt-0.5 text-[13px] text-app-text-secondary">{form.body}</p>
                  {/\[[^\]]+\]/.test(`${form.headline} ${form.body}`) ? <p className="mt-1.5 text-xs text-app-text-secondary">You fill in what is in [brackets] on the next step.</p> : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Step 2: the offer (or the postcard's, or the note's, words) */}
          {step === 1 ? (
            <div className="space-y-4">
              {form.format === 'coupon' ? (
                <>
                  <div>
                    <span className={label}>Discount</span>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Discount">
                      {([['percentage', '% off'], ['fixed', '$ off'], ['free_item', 'Free item'], ['bogo', 'Two for one']] as const).map(([key, text]) => (
                        <button key={key} type="button" role="radio" aria-checked={form.discountType === key}
                          onClick={() => {
                            setForm((f) => ({ ...f, discountType: key, mode: IN_STORE_TYPES.has(key) ? 'instore' : IN_STORE_TYPES.has(f.discountType) ? 'both' : f.mode }));
                            setError('');
                          }}
                          className={`min-h-[40px] rounded-lg border px-2 text-sm font-semibold ${form.discountType === key ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
                          {text}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {form.discountType === 'percentage' ? (
                      <label className="block"><span className={label}>Percent off</span>
                        <input inputMode="numeric" value={form.percent} onChange={(e) => set('percent', e.target.value.replace(/[^\d]/g, '').slice(0, 3))} className={field} aria-label="Percent off" />
                      </label>
                    ) : form.discountType === 'fixed' ? (
                      <label className="block"><span className={label}>Amount off</span>
                        <input inputMode="decimal" value={form.amount} onChange={(e) => set('amount', e.target.value)} placeholder="$5.00" className={field} />
                      </label>
                    ) : (
                      <label className="block"><span className={label}>{form.discountType === 'bogo' ? 'Buy one, get one: which item?' : 'Which item is free?'}</span>
                        <input value={form.itemLabel} maxLength={48} onChange={(e) => set('itemLabel', e.target.value)} placeholder="Drip coffee" className={field} />
                      </label>
                    )}
                    <label className="block"><span className={label}>Minimum purchase <span className="font-normal">(optional)</span></span>
                      <input inputMode="decimal" value={form.minPurchase} onChange={(e) => set('minPurchase', e.target.value)} placeholder="$8.00" className={field} />
                    </label>
                  </div>
                </>
              ) : null}

              <label className="block">
                <span className={`${label} flex justify-between`}><span>Headline</span><span className="tabular-nums">{form.headline.length}/48</span></span>
                <input value={form.headline} maxLength={48} onChange={(e) => set('headline', e.target.value)} className={field}
                  placeholder={form.format === 'coupon' ? 'Your next bakery order or pastry box' : note ? 'Thank you for a great year' : 'Our spring menu is here'} />
              </label>
              <label className="block">
                <span className={`${label} flex justify-between`}><span>Subline <span className="font-normal">(optional)</span></span><span className="tabular-nums">{form.subline.length}/72</span></span>
                <input value={form.subline} maxLength={72} onChange={(e) => set('subline', e.target.value)} className={field} />
              </label>
              {form.format !== 'coupon' ? (
                <label className="block">
                  <span className={`${label} flex justify-between`}><span>{note ? 'Your note' : 'A few lines'}</span><span className="tabular-nums">{form.body.length}/600</span></span>
                  <textarea value={form.body} maxLength={600} rows={5} onChange={(e) => set('body', e.target.value)} className={field} />
                </label>
              ) : null}

              <div>
                <span className={label}>Photo <span className="font-normal">(optional)</span></span>
                <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Campaign photo"
                  onChange={(e) => void pickPhoto(e.target.files?.[0])} data-testid="campaign-photo-input" />
                <div className="flex items-center gap-3">
                  {form.heroUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={form.heroUrl} alt="" className="h-[54px] w-24 flex-shrink-0 rounded-lg border border-app-border object-cover" />
                  ) : null}
                  <button type="button" onClick={() => photoInput.current?.click()} disabled={photoBusy} className={`${quietButton} min-h-[40px]`}>
                    <ImagePlus className="h-4 w-4" aria-hidden="true" />
                    {photoBusy ? 'Uploading…' : form.heroUrl ? 'Change photo' : 'Add a photo'}
                  </button>
                  {form.heroUrl && !photoBusy ? (
                    <button type="button" onClick={() => set('heroUrl', '')} aria-label="Remove the photo" className="rounded-lg p-2 text-app-text-secondary hover:bg-app-hover hover:text-app-text">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                <span className="mt-1 block text-[11px] text-app-text-secondary">
                  {photoError ? <span role="alert" className="text-red-600">{photoError}</span> : 'Shown across the top, cropped wide (16:9). Your business page is not changed.'}
                </span>
              </div>

              {form.format !== 'coupon' ? (
                <div data-testid="postcard-button">
                  <span className={label}>Button <span className="font-normal">(optional)</span></span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className={`${label} flex justify-between`}><span>Its words</span><span className="tabular-nums">{form.ctaLabel.length}/32</span></span>
                      <input value={form.ctaLabel} maxLength={32} onChange={(e) => set('ctaLabel', e.target.value)} placeholder="See the menu" className={field} />
                    </label>
                    <label className="block"><span className={label}>The link it opens</span>
                      <input type="url" inputMode="url" value={form.ctaUrl} maxLength={1000} onChange={(e) => set('ctaUrl', e.target.value)} placeholder="https://"
                        autoCapitalize="none" autoCorrect="off" spellCheck={false} className={field} />
                    </label>
                  </div>
                  <span className="mt-1 block text-[11px] text-app-text-secondary">
                    {form.ctaUrl.trim().length > 8 && !isLink(linkOf(form.ctaUrl))
                      ? <span role="alert" className="text-red-600">A link starts with https:// (for example https://yourshop.com/menu).</span>
                      : 'A button under your message that opens this link. Leave both empty for no button.'}
                  </span>
                  {help?.links.length ? (
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Where the button leads">
                      {help.links.map((link) => (
                        <button key={link.key} type="button" aria-pressed={form.ctaUrl === link.url}
                          onClick={() => { setForm((f) => ({ ...f, ctaUrl: link.url, ctaLabel: f.ctaLabel.trim() && !help.links.some((l) => l.words === f.ctaLabel) ? f.ctaLabel : link.words })); setError(''); }}
                          className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${form.ctaUrl === link.url ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>{link.label}</button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {form.format === 'coupon' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block"><span className={label}>Where it can be used</span>
                    <select value={form.mode} disabled={IN_STORE_TYPES.has(form.discountType)} onChange={(e) => set('mode', e.target.value as Mode)} className={field}>
                      <option value="both">Order on Pantopus and in store (recommended)</option>
                      <option value="online">Order on Pantopus only</option>
                      <option value="instore">In store only (staff scan a QR)</option>
                    </select>
                    {IN_STORE_TYPES.has(form.discountType) ? <span className="mt-1 block text-[11px] text-app-text-secondary">A free item or a two for one is used in store.</span> : null}
                  </label>
                  <label className="block"><span className={label}>Code starts with <span className="font-normal">(optional)</span></span>
                    <input value={form.codePrefix} maxLength={8} onChange={(e) => set('codePrefix', e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())} className={`${field} font-mono`} placeholder="BO" />
                    <span className="mt-1 block text-[11px] text-app-text-secondary">Each household gets its own single-use ending.</span>
                  </label>
                </div>
              ) : null}

              {form.format === 'coupon' && form.mode !== 'instore' ? (
                <label className="block" data-testid="order-target">
                  <span className={label}>&ldquo;Order on Pantopus&rdquo; opens</span>
                  <select value={targetKey(form.orderTarget)} disabled={!targets} className={field}
                    onChange={(e) => { const next = targets?.find((t) => targetKey(t) === e.target.value); if (next) set('orderTarget', { type: next.type, id: next.id }); }}>
                    {!targets ? <option value={targetKey(form.orderTarget)}>Loading your checkouts…</option> : null}
                    {targets && !chosenTarget ? <option value={targetKey(form.orderTarget)}>{form.orderTarget.type === 'business_page' ? 'Counter checkout' : 'Something that is no longer offered'}</option> : null}
                    {(targets ?? []).map((t) => (
                      <option key={targetKey(t)} value={targetKey(t)}>
                        {t.label || (t.type === 'business_page' ? 'Counter checkout' : t.type === 'storefront_order' ? 'Your storefront' : 'Service')}{t.price_cents ? ` · ${formatCents(t.price_cents)}` : ''}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-[11px] text-app-text-secondary">
                    {chosenTarget && !chosenTarget.available
                      ? "Your counter can't take payments yet. Set up payouts before the campaign goes out, or residents can only use it in store."
                      : chosenTarget?.detail || (chosenTarget?.type === 'business_page'
                        ? 'They enter what they owe and pay with the coupon taken off.'
                        : chosenTarget ? 'They pick a time and pay when they book, with the coupon taken off.' : 'The counter, your storefront, or a service people book and pay for online.')}
                  </span>
                </label>
              ) : null}

              <div>
                <span className={label}>{form.format === 'coupon' ? 'Offer ends' : 'Shown for'}</span>
                <div className="flex flex-wrap items-center gap-2">
                  {([['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['date', 'A date']] as const).map(([key, text]) => (
                    <button key={key} type="button" aria-pressed={form.expiry === key} onClick={() => set('expiry', key)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold ${form.expiry === key ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
                      {text}
                    </button>
                  ))}
                  {form.expiry === 'date' ? <input type="date" value={form.expiresOn} onChange={(e) => set('expiresOn', e.target.value)} aria-label="Last day of the offer" className={`${field} w-auto`} /> : null}
                </div>
              </div>

              {form.format === 'coupon' ? (
                <div className="rounded-xl border border-app-border bg-app-surface-sunken p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-app-text">Fine print</span>
                    <label className="flex items-center gap-1.5 text-xs text-app-text-secondary">
                      <input type="checkbox" checked={form.ownFinePrint} onChange={(e) => { set('ownFinePrint', e.target.checked); if (e.target.checked && !form.finePrint) set('finePrint', saved?.creative.fine_print || ''); }} className="accent-violet-600" />
                      Write my own
                    </label>
                  </div>
                  {form.ownFinePrint ? (
                    <textarea value={form.finePrint} rows={3} maxLength={400} onChange={(e) => set('finePrint', e.target.value)} className={`${field} mt-2`} aria-label="Fine print" />
                  ) : (
                    <p className="mt-1.5 text-xs leading-5 text-app-text-secondary" data-testid="fine-print">
                      {saved?.creative.fine_print && !saving ? saved.creative.fine_print : form.headline.trim() ? 'Writing plain, fair terms from your offer…' : 'Written for you in plain words from the offer and its dates, once there is a headline.'}
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Step 3: the audience */}
          {step === 2 && !note ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex gap-1 rounded-lg border border-app-border p-0.5" role="radiogroup" aria-label="Audience">
                  {([['radius', 'A ring around you'], ['zipcodes', 'ZIP codes']] as const).map(([key, text]) => (
                    <button key={key} type="button" role="radio" aria-checked={form.audienceMode === key} onClick={() => set('audienceMode', key)}
                      className={`min-h-[36px] rounded-md px-3 text-xs font-semibold ${form.audienceMode === key ? 'bg-violet-600 text-white' : 'text-app-text-secondary hover:text-app-text'}`}>{text}</button>
                  ))}
                </div>
                <span className="text-right text-[11px] text-app-text-secondary">No address or name is ever shown to you.</span>
              </div>

              {locations.filter((l) => l.location).length > 1 ? (
                <label className="block"><span className={label}>Around which location</span>
                  <select value={form.locationId ?? ''} onChange={(e) => set('locationId', e.target.value)} className={field}>
                    {locations.filter((l) => l.location).map((l) => <option key={l.id} value={l.id}>{l.label || l.address}</option>)}
                  </select>
                </label>
              ) : null}

              {form.audienceMode === 'radius' ? (
                <div>
                  <div className="flex justify-between text-sm">
                    <label htmlFor="campaign-radius" className="font-medium text-app-text">Ring around your storefront</label>
                    <span className="font-bold tabular-nums text-violet-700 dark:text-violet-300">{form.radius} {form.radius === 1 ? 'mile' : 'miles'}</span>
                  </div>
                  <input id="campaign-radius" type="range" min={0} max={RADII.length - 1} step={1} value={RADII.indexOf(form.radius)}
                    onChange={(e) => set('radius', RADII[Number(e.target.value)])} aria-valuetext={`${form.radius} miles, ${RADIUS_WORDS[form.radius]}`}
                    className="mt-1 w-full accent-violet-600" />
                  <div className="flex justify-between text-[11px] text-app-text-secondary">
                    {RADII.map((r) => <span key={r} className={r === form.radius ? 'font-semibold text-app-text' : ''}>{r} mi</span>)}
                  </div>
                </div>
              ) : (
                <label className="block"><span className={label}>ZIP codes (up to 5, next to each other)</span>
                  <input value={form.zipcodes} onChange={(e) => set('zipcodes', e.target.value.replace(/[^\d,\s]/g, ''))} placeholder="98607, 98671" className={`${field} font-mono`} inputMode="numeric" />
                </label>
              )}

              {location?.location ? (
                <CoverageMap center={location.location} radiusMiles={form.audienceMode === 'radius' ? form.radius : null} className="h-52 w-full" />
              ) : (
                <p className="rounded-xl border border-app-border bg-app-surface-sunken p-3 text-sm text-app-text-secondary">Add a location with a street address to send to the homes around it.</p>
              )}

              {/* Kept once a smaller audience is chosen, so it can be undone when the area has too few of them. */}
              {(neighborhood && !neighborhood.below_floor) || form.segment !== 'all' ? (
                <label className="block"><span className={label}>Who in the area</span>
                  <select value={form.segment} onChange={(e) => set('segment', e.target.value as Segment)} className={field}>
                    {SEGMENTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </label>
              ) : null}

              <ReachCards reach={neighborhood} error={reachError} />
            </div>
          ) : null}
          {step === 2 && note ? (
            <div className="rounded-xl border border-app-border bg-app-surface-sunken p-4" data-testid="note-audience">
              <p className="text-sm font-bold text-app-text">A free note to your Pantopus customers and followers</p>
              {own ? (
                <>
                  <p className="mt-1 text-sm text-app-text-secondary">
                    Reaches <strong className="text-app-text">{own.recipients_text}</strong> with the next 7:00 a.m. mail. {own.sends_left} of {own.sends_per_window} free notes left in these {own.window_days} days. Anyone can stop your notes in one tap.
                  </p>
                  {own.message ? <p className="mt-2 text-sm font-medium text-amber-800 dark:text-amber-200">{own.message}</p> : null}
                </>
              ) : <p className="mt-1 text-sm text-app-text-secondary">{reachError || 'Counting your customers and followers…'}</p>}
            </div>
          ) : null}

          {/* Step 4: budget, delivery, checkout */}
          {step === 3 && !sheet ? (
            <fieldset disabled={locked} className="min-w-0 space-y-4 disabled:opacity-70">
              {!note ? (
                <div>
                  <span className={label}>Budget cap · {formatCents(neighborhood && !neighborhood.below_floor ? neighborhood.pantopus.price_per_read_cents : 20)} for each verified read</span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Budget">
                    {budgetChoices.map((cents) => (
                      <button key={cents} type="button" role="radio" aria-checked={form.budgetCents === cents && !form.customBudget}
                        onClick={() => { budgetTouched.current = true; setForm((f) => ({ ...f, budgetCents: cents, customBudget: '' })); setError(''); }}
                        className={`min-h-[48px] rounded-lg border px-2 text-sm font-bold tabular-nums ${form.budgetCents === cents && !form.customBudget ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
                        {formatCents(cents).replace(/\.00$/, '')}
                      </button>
                    ))}
                    <input inputMode="decimal" value={form.customBudget} placeholder="Other amount" aria-label={`Another budget, ${wholeDollars(budgetMin)} to $5,000`}
                      onChange={(e) => {
                        const text = e.target.value;
                        const cents = parseDollars(text);
                        budgetTouched.current = true;
                        setForm((f) => ({ ...f, customBudget: text, budgetCents: cents !== null && cents >= budgetMin && cents <= BUDGET_MAX ? cents : f.budgetCents }));
                        setError('');
                      }}
                      className={`${field} min-h-[48px]`} />
                  </div>
                  <p className="mt-1.5 text-xs text-app-text-secondary">
                    {neighborhood && !neighborhood.below_floor
                      ? <>{formatCents(neighborhood.pantopus.budget_cents)} pays for up to <strong className="text-app-text">{neighborhood.pantopus.budget_reads.toLocaleString()} verified reads</strong>. </>
                      : null}
                    You pay only when a verified home opens it and reads for 8 seconds or more.
                  </p>
                  {neighborhood && !neighborhood.below_floor && neighborhood.pantopus.budget_cents > neighborhood.pantopus.max_budget_cents ? (
                    <p className="mt-1 text-xs text-app-text-secondary">
                      If every home in the area read it, that would be {neighborhood.pantopus.max_budget_text}. Whatever isn&apos;t used comes back to your card.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {!note && form.sellItemId ? (
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-app-border p-3" data-testid="pause-sold-out">
                  <input type="checkbox" checked={form.pauseSoldOut} onChange={(e) => set('pauseSoldOut', e.target.checked)} className="mt-0.5 h-4 w-4 accent-violet-600" />
                  <span>
                    <span className="block text-sm font-semibold text-app-text">Pause when it’s sold out</span>
                    <span className="block text-xs text-app-text-secondary">Within about five minutes, no more reads are charged. You can resume once you have more.</span>
                  </span>
                </label>
              ) : null}

              <div>
                <span className={label}>Delivery</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" aria-pressed={!form.deliverOn} onClick={() => set('deliverOn', '')}
                    className={`min-h-[40px] rounded-full border px-3 text-xs font-semibold ${!form.deliverOn ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border bg-app-surface text-app-text hover:bg-app-hover'}`}>
                    The next 7:00 a.m. mail
                  </button>
                  {!note ? (
                    <label className="flex items-center gap-2 text-xs text-app-text-secondary">
                      or the morning of
                      <input ref={dayInput} type="date" value={form.deliverOn} onChange={(e) => set('deliverOn', e.target.value)} className={`${field} w-auto`} aria-label="Delivery morning" />
                    </label>
                  ) : null}
                </div>
              </div>

              {/* What this very draft is likely to do, and what to know first: the server's words, read again each time it is saved. */}
              {!note && !locked ? (
                <CampaignForecast businessId={businessId} campaignId={saved?.id ?? null} savedKey={saved?.updated_at ?? ''} onOrderingSettings={onOrderingSettings}
                  onChangeDay={(date) => (date ? set('deliverOn', date) : dayInput.current?.focus())} />
              ) : null}

              {!note ? (
                <p className="flex items-start gap-2 rounded-xl border border-app-border bg-app-surface-sunken p-3 text-xs leading-5 text-app-text-secondary" data-testid="lock-notice">
                  <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                  <span>The campaign locks once it is paid for, so residents get exactly what you approved. Pause or stop it anytime. Every unspent dollar goes back to your card by itself when the campaign closes.</span>
                </p>
              ) : null}
            </fieldset>
          ) : null}

          {sheet ? (
            <div className="space-y-3" data-testid="campaign-pay">
              <div className="flex items-baseline justify-between">
                <h3 className="text-sm font-bold text-app-text">Pay {sheet.amount_text} to schedule it</h3>
                <span className="text-xs text-app-text-secondary">Up to {sheet.reads.toLocaleString()} verified reads</span>
              </div>
              <PayWithStripe
                sheet={{ client_secret: sheet.client_secret, payment_intent_id: sheet.payment_intent_id, payment_id: '', amount_cents: sheet.amount_cents,
                  customer_id: sheet.customer_id, ephemeral_key: sheet.ephemeral_key, publishable_key: sheet.publishable_key,
                  quote: { total_text: sheet.amount_text, total_cents: sheet.amount_cents } as businessMoney.Quote }}
                returnUrl={`${window.location.origin}${window.location.pathname}?tab=mail&campaign=${sheet.campaign.id}&paid=1`}
                confirm={() => mailCampaignMoney.confirmMailCampaignFunding(businessId, sheet.campaign.id)}
                onPaid={funded}
                onCancel={() => setSheet(null)}
              />
              <p className="text-[11px] text-app-text-secondary">A payment to Pantopus for advertising. Unused budget is refunded to this card when the campaign closes.</p>
              <button type="button" onClick={() => setSheet(null)} className="text-sm font-semibold text-app-text-secondary hover:text-app-text">Not now</button>
            </div>
          ) : null}

          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}

          {!sheet ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-app-border pt-4">
              <button type="button" onClick={() => (step === 0 || locked ? onClose() : setStep((s) => s - 1))} className={quietButton}>{step === 0 ? 'Cancel' : locked ? 'Close' : 'Back'}</button>
              <span className="order-first w-full text-xs text-app-text-secondary empty:hidden sm:order-none sm:w-auto sm:min-w-0 sm:flex-1 sm:truncate sm:text-right">{saving ? 'Saving…' : locked ? 'Waiting for payment. It can no longer be changed.' : saved && step > 0 ? 'Saved as a draft' : ''}</span>
              {step < 3 ? (
                <button type="button" onClick={() => void next()} disabled={saving || (step === 2 && !canLaunch)} className={primaryButton}>Next</button>
              ) : note ? (
                <button type="button" onClick={() => void sendNote()} disabled={saving || !canLaunch} className={primaryButton}>Send the free note</button>
              ) : (
                <button type="button" onClick={() => void pay()} disabled={saving || !canLaunch || form.budgetCents < budgetMin || (Boolean(form.customBudget) && parseDollars(form.customBudget) !== form.budgetCents)} className={primaryButton}>
                  Pay {formatCents(form.budgetCents)} and schedule
                </button>
              )}
            </div>
          ) : null}
        </div>

        {/* ── Right: what the resident gets ─────────────── */}
        <aside className="space-y-4 rounded-2xl border border-app-border bg-app-surface p-5 lg:sticky lg:top-4 lg:col-span-5" aria-label="Resident preview">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-app-text-secondary">What a resident gets</p>
            <p className="text-xs text-app-text-secondary">{arrives ? `Arrives ${arrives}, with the 7:00 a.m. mail` : 'Arrives with the next 7:00 a.m. mail'}</p>
          </div>

          {form.format === 'coupon' ? (
            <>
              <CouponTicket
                size="preview"
                business={{ name: business.name || 'Your business', logo_url: business.profile_picture_url ?? null, verified }}
                discountLabel={pill}
                subline={form.headline || 'Your headline'}
                meta={form.subline || 'Local offer'}
                daysLeft={days ?? undefined}
                terms={terms}
                heroUrl={form.heroUrl || null}
                stub={form.mode === 'online' ? undefined : (
                  <>
                    <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#92400e]">Single use</div>
                    <QrGlyph size={64} />
                    <div className="font-mono text-[11px] font-bold tracking-wider text-[#78350f]">{(form.codePrefix || 'PT').toUpperCase()}-····</div>
                  </>
                )}
              />
              <div className="flex gap-2" aria-hidden="true">
                {form.mode !== 'instore' ? <div className="flex-1 rounded-xl bg-primary-600 px-3 py-2.5 text-center text-xs font-bold text-white">Order with {offWords}</div> : null}
                {form.mode !== 'online' ? (
                  <div className={form.mode === 'instore' ? 'flex-1 rounded-xl bg-primary-600 px-3 py-2.5 text-center text-xs font-bold text-white' : 'rounded-xl border border-app-border px-3 py-2.5 text-xs font-semibold text-app-text'}>
                    {form.mode === 'instore' ? 'Show QR at checkout' : 'Show QR'}
                  </div>
                ) : null}
              </div>
              {form.mode !== 'instore' && chosenTarget && chosenTarget.type !== 'business_page' ? (
                <p className="-mt-2 text-[11px] text-app-text-secondary">Order opens {chosenTarget.label}{chosenTarget.price_cents ? ` · ${formatCents(chosenTarget.price_cents)}` : ''}</p>
              ) : null}
            </>
          ) : (
            <div className="overflow-hidden rounded-[18px] border border-app-border bg-app">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {form.heroUrl ? <img src={form.heroUrl} alt="" className="aspect-video w-full object-cover" /> : null}
              <div className="p-4">
              <div className="flex items-center gap-2.5">
                <BusinessMark name={business.name || 'Your business'} logoUrl={business.profile_picture_url ?? null} size={34} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-app-text">{business.name}</p>
                  <p className="text-xs text-app-text-secondary">{note ? 'To its customers and followers' : 'To verified homes nearby'}</p>
                </div>
              </div>
              <p className="mt-3 text-lg font-bold leading-snug text-app-text">{form.headline || 'Your headline'}</p>
              {form.subline ? <p className="mt-1 text-sm font-medium text-app-text-strong">{form.subline}</p> : null}
              {form.body ? <p className="mt-2 whitespace-pre-line text-sm leading-6 text-app-text">{form.body}</p> : null}
              {form.ctaLabel.trim() ? <div className="mt-3 rounded-xl bg-primary-600 px-3 py-2.5 text-center text-xs font-bold text-white" aria-hidden="true">{form.ctaLabel.trim()}</div> : null}
              </div>
            </div>
          )}

          {!note ? (
            <div className="flex items-center gap-3.5 rounded-xl border border-app-border bg-app p-3.5" data-testid="reach-card">
              {location?.location ? (
                <CoverageMap thumbnail center={location.location} radiusMiles={form.audienceMode === 'radius' ? form.radius : null} className="h-24 w-24 flex-shrink-0" />
              ) : (
                <div className="flex h-24 w-24 flex-shrink-0 items-center justify-center rounded-xl border border-app-border bg-app-surface-sunken px-2 text-center text-[10px] text-app-text-secondary">Add a location with an address</div>
              )}
              <div className="min-w-0 space-y-1 text-xs">
                {neighborhood && !neighborhood.below_floor ? (
                  <>
                    <p className="font-bold text-app-text"><span className="tabular-nums">{neighborhood.reach_text}</span> {form.audienceMode === 'radius' ? 'in the ring' : 'in these ZIP codes'}</p>
                    <p className="text-app-text-secondary">About <strong className="tabular-nums text-app-text">{neighborhood.estimated_reads.low}–{neighborhood.estimated_reads.high}</strong> verified reads. No address or name is ever shown.</p>
                    <p className="font-medium text-emerald-700 dark:text-emerald-300">✓ Above the {neighborhood.floor}-home privacy floor</p>
                  </>
                ) : neighborhood ? (
                  <p className="font-medium text-amber-800 dark:text-amber-200">{neighborhood.message}</p>
                ) : (
                  <p className="text-app-text-secondary">{step < 2 ? 'Choose who gets it in step 3 to see how many verified homes you reach.' : reachError || 'Counting verified homes…'}</p>
                )}
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/** Paper beside Pantopus, in the server's own figures; a calm line when the area is under the privacy floor. */
function ReachCards({ reach, error, compact = false }: { reach: mailCampaigns.NeighborhoodReach | mailCampaigns.ReachBelowFloor | null; error: string; compact?: boolean }) {
  if (!reach) return error ? <p className="text-sm text-app-text-secondary">{error}</p> : null;
  if (reach.below_floor) {
    return (
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" data-testid="reach-below-floor">
        {reach.message}
      </p>
    );
  }
  return (
    <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${compact ? 'text-xs' : ''}`} data-testid="paper-comparison">
      <div className="rounded-xl border border-app-border bg-app p-3.5">
        <p className="text-xs font-semibold text-app-text-secondary">Paper postcards by mail</p>
        <p className="mt-1 text-lg font-extrabold tabular-nums text-app-text">{reach.usps.total_text}</p>
        <p className="mt-0.5 text-xs text-app-text-secondary">{reach.reach.toLocaleString()} homes × {formatCents(reach.usps.per_home_cents)} print and postage, read or not</p>
      </div>
      <div className="rounded-xl border-2 border-emerald-600 bg-app p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Pantopus digital mail</span>
          {reach.pantopus.savings_pct > 0 ? <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold tabular-nums text-white">Save {reach.pantopus.savings_pct}%</span> : null}
        </div>
        <p className="mt-1 text-lg font-extrabold tabular-nums text-app-text">{formatCents(reach.pantopus.budget_cents)} at most</p>
        <p className="mt-0.5 text-xs text-app-text-secondary">{reach.reach_text} · {formatCents(reach.pantopus.price_per_read_cents)} only when a home reads it</p>
      </div>
    </div>
  );
}
