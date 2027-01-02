'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { businessQuotes } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { useMoneyHub } from '@/components/business/money/useMoneyHub';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { CADENCES, FIRST_VISIT, NEXT_VISIT, nextVisitNote, repeatOffer } from './repeatOffer';
import type { QuoteDialog } from './QuoteContext';
import { quoteProblem, setQuoteCard, useBusinessQuoteDetail } from './useBusinessQuote';
import LineItemRows, { emptyLine, type LineDraft } from '@/components/money/LineItemRows';
import { AddChip, checkLines, dollarsText, FIELD, focusField, isBlank, OptionalField, PayoutsFirst, pricedLines, SenderLines } from './formParts';
import { dateFromToday, shortDate, wallTime, zonedIso } from './zonedTime';
import { putRefusalDispatch } from '@/lib/dispatch';

/** A private request a business answers with this same form ("What do you need?", Track A): no customer yet. */
export interface InviteTarget {
  id: string;
  /** "Gutter cleaning · Camas, WA": the sheet's subhead. */
  subhead: string;
  /** Its Wave C quote, once sent: the form opens filled in with it, and sending replaces it. */
  quoteId?: string | null;
  /** The time they asked for, in words ("This week", "Sat Dec 26, 9 to 11 AM"): shown beside the form, never typed in. */
  wantedText?: string | null;
}

/** A public task shown to the business (Local requests), answered with this same form. Who posted it isn't said. */
export interface LeadTarget {
  id: string;
  title: string;
  subhead: string;
  wantedText?: string | null;
}

// A private request's refusals that end the form: the request is closed (taken, expired, or the person moved on).
const INVITE_OVER = new Set(['INVITE_CLOSED', 'NOT_FOUND']);
// The request's own body keys, under the form's fields.
const INVITE_FIELDS: Record<string, string> = {
  quote_cents: 'line-0-price', line_items: 'line-0-what', deposit_cents: 'deposit', tax_cents: 'tax',
  proposed_window: 'when', expires_at: 'goodUntil', quote_scope_notes: 'note',
};

export type QuoteFormDialog =
  | { kind: 'new'; businessId: string; customer: { id: string; name: string }; after?: string }
  | { kind: 'invite'; businessId: string; invite: InviteTarget }
  | { kind: 'lead'; businessId: string; lead: LeadTarget }
  | Extract<QuoteDialog, { kind: 'change' | 'bill' | 'visit' }>;

interface FormProps {
  onClose: () => void;
  /** The conversation reads its newest messages. */
  onSent?: () => void;
}

/** The business's forms: a new quote, a changed one, and an accepted quote's final bill. */
export default function QuoteForms({ dialog, ...rest }: FormProps & { dialog: QuoteFormDialog }) {
  if (dialog.kind === 'new' && dialog.after) return <NextVisitQuote businessId={dialog.businessId} customer={dialog.customer} after={dialog.after} {...rest} />;
  if (dialog.kind === 'new') return <QuoteForm businessId={dialog.businessId} customer={dialog.customer} {...rest} />;
  if (dialog.kind === 'invite') return <InviteQuote businessId={dialog.businessId} invite={dialog.invite} {...rest} />;
  if (dialog.kind === 'lead') return <QuoteForm businessId={dialog.businessId} customer={{ id: null, name: '' }} lead={dialog.lead} initial={{ ...newDraft(), title: dialog.lead.title.slice(0, 120) }} {...rest} />;
  if (dialog.kind === 'bill') return <FinalBill card={dialog.card} {...rest} />;
  if (dialog.kind === 'visit') return <BookVisit card={dialog.card} {...rest} />;
  return <ChangeQuote card={dialog.card} {...rest} />;
}

// As many lines as the server takes on a quote, and as many more on its final bill.
const MAX_LINES = 20;
const SEND = 'h-11 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50';

// ── The quote ─────────────────────────────────────────────────────────────

/**
 * A line filled in from one of the business's services remembers which, for as long as the line is there. The lines of
 * a quote being changed all remember its service (they don't say which of them it was): it stays while one of them does.
 */
type QuoteLine = LineDraft & { serviceId?: string };

// The quote and its price cover one visit. Future terms travel as part of the same private
// note on every client, never as another line item, booking, or authorization to charge.
interface VisitTerms {
  included: string;
  excluded: string;
  setup: string;
  cadence: string;
  repeatTotal: string;
  team: string;
  changes: string;
}

const newTerms = (): VisitTerms => ({
  included: '', excluded: '', setup: '', cadence: '', repeatTotal: '', team: '', changes: '',
});

function visitNote(terms: VisitTerms, scheduled: boolean) {
  const amount = parseDollars(terms.repeatTotal);
  const price = amount ? formatCents(amount) + ' total per visit'
    : terms.repeatTotal.trim() ? 'check the repeat price' : 'price pending a separate quote';
  return [
    FIRST_VISIT,
    'Work per visit — ' + terms.included.trim(),
    'Excluded — ' + terms.excluded.trim(),
    'First visit only — ' + terms.setup.trim(),
    ...(!scheduled ? ['Time to be agreed.'] : []),
    terms.cadence ? 'Optional repeats — ' + terms.cadence + ', ' + price + '. Each visit needs separate approval and an available time.' : 'No repeats offered.',
    'Team — ' + (terms.team.trim() || 'To be confirmed'),
    'Changes and cancellations — ' + terms.changes.trim(),
  ].join('\n');
}

/**
 * The visit terms a sent note starts with, back in their fields, and the business's own words after them. Null for a
 * note without them, or with words changed by hand: that one stays plain text, exactly as the customer read it.
 */
function readVisitNote(note: string): { terms: VisitTerms; rest: string } | null {
  const [head, ...more] = note.split('\n\n');
  const lines = head.split('\n');
  const after = (start: string) => lines.find((line) => line.startsWith(start))?.slice(start.length) ?? '';
  const repeats = after('Optional repeats — ');
  const cadence = CADENCES.find((choice) => repeats.startsWith(`${choice}, `)) ?? '';
  const team = after('Team — ');
  const terms: VisitTerms = {
    included: after('Work per visit — '), excluded: after('Excluded — '), setup: after('First visit only — '), cadence,
    repeatTotal: /^\$([\d,.]+) total per visit/.exec(repeats.slice(cadence.length + 2))?.[1] ?? '',
    team: team === 'To be confirmed' ? '' : team, changes: after('Changes and cancellations — '),
  };
  const same = [true, false].some((scheduled) => visitNote(terms, scheduled) === head);
  return same ? { terms, rest: more.join('\n\n') } : null;
}

function VisitFields({ terms, change, remove, invalid }: {
  terms: VisitTerms;
  change: (next: VisitTerms) => void;
  remove: () => void;
  invalid?: string | null;
}) {
  const field = (key: keyof VisitTerms, label: string, placeholder?: string) => (
    <label className="block text-xs text-app-text-secondary">
      {label}
      <input data-field={key} id={`quote-${key}`} value={terms[key]} placeholder={placeholder} autoComplete="off"
        maxLength={key === 'repeatTotal' ? 14 : 250} inputMode={key === 'repeatTotal' ? 'decimal' : 'text'}
        aria-invalid={invalid === key} className={`${FIELD} mt-1`}
        onChange={(e) => change({ ...terms, [key]: e.target.value })} />
    </label>
  );
  return (
    <OptionalField label="Visit terms" htmlFor="quote-included" onRemove={remove}>
      <div className="space-y-3 rounded-lg border border-app-border p-3">
        <p className="text-xs text-app-text-secondary">
          Price the first visit above, including any required setup or deep clean. Leave out addresses and entry instructions.
        </p>
        {field('included', 'What’s included each visit', 'Rooms and work you can offer')}
        {field('excluded', 'What’s excluded', 'Other rooms or tasks')}
        {field('setup', 'First visit setup', 'Describe it or enter “None”')}
        <label className="block text-xs text-app-text-secondary">
          Visits you offer
          <select className={`${FIELD} mt-1`} value={terms.cadence} onChange={(e) => change({
            ...terms, cadence: e.target.value, repeatTotal: e.target.value ? terms.repeatTotal : '',
          })}>
            <option value="">One visit only</option>
            {CADENCES.map((choice) => <option key={choice}>{choice}</option>)}
          </select>
        </label>
        {terms.cadence && field('repeatTotal', 'Total per repeat visit, including tax', 'Leave blank for a separate quote')}
        {field('team', 'Who will come, if known', 'Same team or subject to availability')}
        {field('changes', 'Moving, skipping or canceling a visit')}
      </div>
    </OptionalField>
  );
}

interface Draft {
  visits?: VisitTerms;
  title?: string;
  lines: QuoteLine[];
  // An optional field that isn't open is null.
  deposit: string | null;
  when: { date: string; time: string; minutes: string } | null;
  note: string | null;
  goodUntil: string | null;
  tax: string | null;
}

// Refusals that nothing typed in the form can fix: Send stays off. The team's role can change back; the others can't.
const ROLE_REFUSALS = new Set(['not_allowed', 'not_your_business']);
const FINAL_REFUSALS = new Set(['UNABLE_TO_QUOTE', 'NOT_PUBLISHED', ...ROLE_REFUSALS]);

const newDraft = (): Draft => ({ lines: [emptyLine()], deposit: null, when: null, note: null, goodUntil: null, tax: null });

// What was typed for a customer and not sent yet: closing the form (or a stray tap beside it) loses nothing. It is kept
// in memory with this session's query client, which every sign-out or change of account throws away (QueryProvider).
// The id of a send that got no answer stays with it: sending the same thing after reopening is the same quote.
interface KeptDraft {
  draft: Draft;
  pending: { draft: string; id: string } | null;
}
const keptBySession = new WeakMap<QueryClient, Map<string, KeptDraft>>();
function keptDrafts(queryClient: QueryClient): Map<string, KeptDraft> {
  const drafts = keptBySession.get(queryClient) || new Map<string, KeptDraft>();
  keptBySession.set(queryClient, drafts);
  return drafts;
}

// A line emptied out is a new line: what is typed into it next isn't the service it held.
const withoutServiceWhenBlank = (line: QuoteLine): QuoteLine => (line.serviceId && isBlank(line) ? { ...line, serviceId: undefined } : line);

const DURATIONS = [30, 60, 90, 120, 180, 240, 300, 360, 480];
function durationText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} hr` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/** The form filled in with a quote that was sent: what "Change quote" opens with. */
function draftFromDetail(data: businessQuotes.BusinessQuoteDetail): Draft {
    const startAt = data.change ? data.change.start_at : data.card.start_at;
    const start = startAt ? wallTime(new Date(startAt), data.card.time_zone) : null;
    // A quote never outlasts its time, so the last day of one with a time may be only that time's own day, which
    // nobody chose: it isn't carried over, or a job moved later would keep the old day as its quote's last.
    const endsWithItsTime = Boolean(data.card.start_at) && Date.parse(data.card.expires_at) >= Date.parse(data.card.start_at as string);
    const serviceId = data.change?.catalog_item_id || undefined;
    // Visit terms go back into their fields, so a new price, time or repeat can't leave the old words standing.
    const visits = readVisitNote(data.note || '');
    return {
      // The title is the first line's words (the server keeps the first 120 characters) unless someone gave it others.
      title: data.card.title && data.card.title !== data.lines[0]?.description.slice(0, 120) ? data.card.title : undefined,
      lines: data.lines.map((line) => ({ description: line.description, amount: dollarsText(line.amount_cents), quantity: String(line.quantity), serviceId })),
      deposit: data.card.deposit_cents > 0 ? dollarsText(data.card.deposit_cents) : null,
      when: start ? { ...start, minutes: data.card.duration_min ? String(data.card.duration_min) : '' } : null,
      visits: visits?.terms,
      note: (visits ? visits.rest : data.note) || null,
      goodUntil: endsWithItsTime ? null : data.change?.expires_at ?? null,
      tax: data.tax_cents > 0 ? dollarsText(data.tax_cents) : null,
    };
}

/** Reads the quote being changed, then opens the form filled in with it. */
function ChangeQuote({ card, ...rest }: FormProps & { card: businessQuotes.BusinessQuoteCard }) {
  const detail = useBusinessQuoteDetail(card.id);
  const initial = useMemo<Draft | null>(() => (detail.data ? draftFromDetail(detail.data) : null), [detail.data]);
  // Read once: a refetch behind the form must not undo what is being typed.
  const first = useRef<Draft | null>(null);
  if (!first.current && initial && !detail.isFetching) first.current = initial;

  if (!first.current) {
    return (
      <BottomSheet open onClose={rest.onClose} title="Change quote" subhead={`For ${card.customer.name}`}>
        {detail.isError ? (
          <div role="alert" className="py-6 text-center">
            <p className="text-sm text-app-text-secondary">We couldn&apos;t load this quote. Check your connection.</p>
            <button type="button" onClick={() => void detail.refetch()} className="mt-2 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
          </div>
        ) : <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading quote" />}
      </BottomSheet>
    );
  }
  return <QuoteForm businessId={card.business.id} customer={card.customer} replacing={card} initial={first.current} {...rest} />;
}

/** A new quote for the next visit, filled in from what a finished quote offered. Everything in it can be changed. */
function NextVisitQuote({ businessId, customer, after, ...rest }: FormProps & { businessId: string; customer: { id: string; name: string }; after: string }) {
  const { data } = useBusinessQuoteDetail(after);
  const offer = repeatOffer(data?.note);
  // Opened from that quote's own view, which has just read it. Without it the form opens blank.
  const first = useRef<Draft | undefined>(data?.note && offer ? {
    ...newDraft(),
    lines: [{ description: data.card.title, amount: offer.price?.slice(1) ?? '', quantity: '1' }],
    note: nextVisitNote(data.note),
  } : undefined);
  return (
    <QuoteForm businessId={businessId} customer={customer} initial={first.current} after={after}
      offered={offer ? `Your earlier quote offered: ${offer.cadence}, ${offer.price ? `${offer.price} total per visit, tax included` : 'price to be quoted'}. Check the price, tax and terms before you send.` : undefined} {...rest} />
  );
}

/**
 * A private request answered with this same form: a new quote, or the one already sent filled in (sending replaces
 * it). The quote goes through the request (`respond`), which sends the real Wave C quote to the person who asked.
 */
function InviteQuote({ businessId, invite, ...rest }: FormProps & { businessId: string; invite: InviteTarget }) {
  const detail = useQuery({
    queryKey: ['business-quote-detail-for-invite', invite.quoteId || ''],
    queryFn: () => api.businessQuotes.getQuote(invite.quoteId as string),
    enabled: Boolean(invite.quoteId),
    staleTime: 0,
    retry: false,
  });
  // Read once: a refetch behind the form must not undo what is being typed.
  const first = useRef<Draft | null>(null);
  if (!first.current && detail.data && !detail.isFetching) first.current = draftFromDetail(detail.data);
  // The quote already sent is changed from what it says, never from a blank form: until it is read, say so.
  if (invite.quoteId && !first.current) {
    return (
      <BottomSheet open onClose={rest.onClose} title="Change quote" subhead={invite.subhead}>
        {detail.isError ? (
          <div role="alert" className="py-6 text-center" data-testid="invite-quote-load-error">
            <p className="text-sm text-app-text-secondary">We couldn&apos;t load this quote. Check your connection.</p>
            <button type="button" onClick={() => void detail.refetch()} className="mt-2 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
          </div>
        ) : <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading quote" />}
      </BottomSheet>
    );
  }
  return <QuoteForm businessId={businessId} customer={{ id: null, name: '' }} invite={invite} initial={first.current || undefined} {...rest} />;
}

function QuoteForm({ businessId, customer, replacing, initial, invite, lead, after, offered, onClose, onSent }: FormProps & {
  businessId: string;
  /** No customer (`id` null) while answering a private request: the person who asked stays unnamed until it is sent. */
  customer: { id: string | null; name: string };
  replacing?: businessQuotes.BusinessQuoteCard;
  initial?: Draft;
  invite?: InviteTarget;
  lead?: LeadTarget;
  /** The finished quote this one follows: its draft is kept apart from a blank one's. */
  after?: string;
  /** What that quote offered, in words. */
  offered?: string;
}) {
  const queryClient = useQueryClient();
  const kept = keptDrafts(queryClient);
  const hub = useMoneyHub(businessId).data;
  // A request's draft belongs to the quote it changes: one changed in the chat since starts again from that one.
  const keepKey = lead ? `${businessId}:lead:${lead.id}` : invite ? `${businessId}:invite:${invite.id}:${invite.quoteId || ''}` : `${businessId}:${customer.id}:${replacing?.id || (after ? `after:${after}` : '')}`;
  const [draft, setDraft] = useState<Draft>(() => kept.get(keepKey)?.draft || initial || newDraft());
  // One id per draft: a retry of the same draft is the same quote, never a second one.
  const pending = useRef(kept.get(keepKey)?.pending || null);
  // Set once it is sent (or can't be), so nothing that happens on the way out keeps it again.
  const finished = useRef(false);
  useEffect(() => { if (!finished.current) kept.set(keepKey, { draft, pending: pending.current }); }, [kept, keepKey, draft]);
  // A refusal that typing can't fix stays up whatever is typed next.
  const patch = (change: Partial<Draft>) => {
    setProblem((now) => (now?.code && FINAL_REFUSALS.has(now.code) ? now : null));
    setDraft((now) => ({ ...now, ...change }));
  };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field?: string | null; code?: string } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Which optional field was just opened: the cursor goes there.
  const [justOpened, setJustOpened] = useState<string | null>(null);
  useEffect(() => { focusField(bodyRef.current, justOpened); }, [justOpened]);
  const openField = (field: string, change: Partial<Draft>) => { patch(change); setJustOpened(field); };

  // The business's services, for a blank line: one tap fills it in.
  const services = useQuery({
    queryKey: ['business-quote-services', businessId],
    queryFn: async () => (await api.businesses.getCatalogItems(businessId, { status: 'active', limit: 50 })).items
      .filter((item) => ['service', 'class', 'rental', 'event'].includes(item.kind)).slice(0, 8),
    enabled: !replacing && !invite?.quoteId,
    staleTime: 5 * 60_000,
    retry: false,
  }).data;
  const blankIndex = draft.lines.findIndex(isBlank);
  const pickService = (item: { id: string; name: string; price_cents?: number | null }) => {
    // The service goes with its line: a line cleared, removed or filled in again takes its service with it.
    const filled: QuoteLine = { description: item.name, amount: item.price_cents ? dollarsText(item.price_cents) : '', quantity: '1', serviceId: item.id };
    patch({ lines: draft.lines.map((line, i) => (i === blankIndex ? filled : line)) });
    setJustOpened(null);
    if (!item.price_cents) window.setTimeout(() => focusField(bodyRef.current, `line-${blankIndex}-price`), 0);
  };

  // What the customer pays and what the business gets, from the server, asked again as the form changes.
  const [preview, setPreview] = useState<businessQuotes.BusinessQuotePreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  // Where the business is, once any answer has said: a later preview that fails doesn't take it away again.
  const [zone, setZone] = useState<string | null>(replacing?.time_zone || null);
  // The send itself was refused for payouts (said in the deposit's own block), whatever the last preview held.
  const [payoutsRefused, setPayoutsRefused] = useState(false);
  const previewKey = JSON.stringify([draft.lines, draft.deposit, draft.tax]);
  const inviteId = invite?.id ?? null;
  const leadId = lead?.id ?? null;
  // The fee was shown for this: it goes back with the quote, and the server sends nothing at another.
  const shownBasis = useRef<api.localRequests.FeeBasis | null>(null);
  const [pricedAgain, setPricedAgain] = useState(0);
  useEffect(() => {
    const [lines, deposit, tax] = JSON.parse(previewKey) as [LineDraft[], string | null, string | null];
    let live = true;
    const priced = pricedLines(lines);
    // A private request is priced by its own preview (addendum 2A.Q), for the real requester; with no price yet there
    // is nothing to ask.
    if (inviteId && priced.length === 0) {
      setPreview(null);
      setPreviewing(false);
      return () => { live = false; };
    }
    setPreviewing(true);
    const timer = window.setTimeout(() => {
      const depositCents = deposit ? parseDollars(deposit) : 0;
      const taxCents = tax ? parseDollars(tax) : 0;
      const extra = { ...(depositCents ? { deposit_cents: depositCents } : {}), ...(taxCents ? { tax_cents: taxCents } : {}) };
      const asked = leadId
        ? api.localRequests.previewQuote(businessId, leadId, { line_items: priced, ...extra })
        : inviteId
        ? api.dispatch.previewInvite(inviteId, {
          quote_cents: priced.reduce((sum, line) => sum + line.amount_cents * (line.quantity ?? 1), 0) + (taxCents || 0),
          line_items: priced,
          ...extra,
        }, businessId)
        : api.businessQuotes.previewQuote(businessId, { customer_user_id: customer.id, line_items: priced, ...extra });
      asked.then((result) => {
        if (!live) return;
        setPreview(result);
        shownBasis.current = ('fee_basis' in result && result.fee_basis) || null;
        if (result.time_zone) setZone(result.time_zone);
        setPayoutsRefused(false);
        // Allowed again: the role's refusal goes.
        setProblem((now) => (now?.code && ROLE_REFUSALS.has(now.code) ? null : now));
      })
        .catch((error: unknown) => {
          if (!live) return;
          setPreview(null);
          // Refused for good (this person, this role): said now, not after the form is filled in.
          const refusal = apiError(error);
          if (refusal.status === 403 || refusal.code === 'UNABLE_TO_QUOTE' || (inviteId && refusal.code && INVITE_OVER.has(refusal.code)) || (leadId && refusal.code === 'REQUEST_CLOSED')) {
            setProblem({ message: refusal.message, code: refusal.code });
          }
        })
        .finally(() => { if (live) setPreviewing(false); });
    }, 300);
    return () => { live = false; window.clearTimeout(timer); };
  }, [businessId, customer.id, previewKey, inviteId, leadId, pricedAgain]);

  const terms = draft.visits;
  const note = [terms && visitNote(terms, Boolean(draft.when)), draft.note?.trim()].filter(Boolean).join('\n\n');
  const hasPrice = pricedLines(draft.lines).length > 0;
  const hasDeposit = draft.deposit !== null && Boolean(parseDollars(draft.deposit));
  const payoutsMissing = hasDeposit && (payoutsRefused || (preview !== null && !preview.payouts_ready));
  const depositError = problem?.field === 'deposit' ? problem.message : hasDeposit && !previewing ? preview?.deposit_error : null;

  const fail = (field: string, message: string) => { setProblem({ field, message }); focusField(bodyRef.current, field); };

  const send = async () => {
    setProblem(null);
    const checked = checkLines(draft.lines);
    if ('field' in checked) return fail(checked.field, checked.message);
    if (checked.lines.length === 0) return fail('line-0-what', 'Say what it’s for and the price.');
    const deposit = draft.deposit?.trim() ? parseDollars(draft.deposit) : 0;
    if (deposit === null) return fail('deposit', 'Enter the deposit as a dollar amount, or remove it.');
    const tax = draft.tax?.trim() ? parseDollars(draft.tax) : 0;
    if (tax === null) return fail('tax', 'Enter the sales tax as a dollar amount, or remove it.');
    if (terms) {
      if (!terms.included.trim()) return fail('included', 'Describe the work covered by this quote.');
      if (!terms.excluded.trim()) return fail('excluded', 'Say what is excluded or enter “None”.');
      if (!terms.setup.trim()) return fail('setup', 'Describe the first visit setup or enter “None”.');
      if (terms.cadence && terms.repeatTotal.trim() && !parseDollars(terms.repeatTotal)) {
        return fail('repeatTotal', 'Enter a positive total or leave it blank for a separate quote.');
      }
      if (!terms.changes.trim()) return fail('changes', 'Explain how to move, skip or cancel a visit.');
      if (note.length > 1000) return fail('included', `Shorten the visit terms and note by ${note.length - 1000} characters.`);
    }
    let startAt: string | null = null;
    let where = zone;
    if (draft.when) {
      if (!where) {
        // No answer has said where the business is yet (the first preview is on its way, or failed): it is asked now,
        // so a time is never sent as the browser's own. A server that doesn't say leaves it the browser's, as before.
        setBusy(true);
        const read = await (lead ? api.localRequests.previewQuote(businessId, lead.id, { line_items: [] })
          : api.businessQuotes.previewQuote(businessId, { customer_user_id: customer.id, line_items: [] })).catch(() => null);
        setBusy(false);
        if (!read) return fail('when', 'We couldn’t check the time where the business is. Check your connection and try again.');
        where = read.time_zone || null;
        if (where) setZone(where);
      }
      startAt = zonedIso(draft.when.date, draft.when.time, where);
      if (!startAt) return fail('when', 'Pick a day and a time, or remove it.');
    }
    // A day: the quote lasts to the end of it where the business is.
    if (draft.goodUntil !== null && draft.goodUntil < dateFromToday(0, where)) return fail('goodUntil', 'Pick a day from today on, or remove it.');
    // The service of the first line that still has one.
    const serviceId = draft.lines.find((line) => !isBlank(line) && line.serviceId)?.serviceId;
    if (lead) {
      if (!shownBasis.current || !preview) return fail('line-0-price', 'We’re still working out what you get. Try again in a moment.');
      setBusy(true);
      try {
        const sent = await api.localRequests.sendQuote(businessId, lead.id, {
          fee_basis: shownBasis.current, line_items: checked.lines,
          ...(draft.title ? { title: draft.title } : {}), ...(tax ? { tax_cents: tax } : {}), ...(deposit ? { deposit_cents: deposit } : {}),
          ...(startAt ? { start_at: startAt, ...(draft.when?.minutes ? { duration_min: Number(draft.when.minutes) } : {}) } : {}),
          ...(note ? { note } : {}), ...(draft.goodUntil ? { expires_at: draft.goodUntil } : {}),
        });
        finished.current = true;
        kept.delete(keepKey);
        setQuoteCard(queryClient, sent.card);
        onSent?.();
        toast.success('Quote sent.');
        onClose();
      } catch (error) {
        const refused = quoteProblem(queryClient, error);
        if (refused.code === 'REQUEST_CLOSED' || refused.code === 'QUOTE_REQUEST_REUSED') {
          // Closed meanwhile, or somebody on the team answered first: the list shows how it is now.
          finished.current = true;
          kept.delete(keepKey);
          toast.error(refused.message);
          onSent?.();
          onClose();
          return undefined;
        }
        if (refused.code === 'QUOTE_TERMS_CHANGED') setPricedAgain((count) => count + 1);
        if (refused.code === 'PAYOUTS_NOT_READY') setPayoutsRefused(true);
        else setProblem({ message: refused.message, code: refused.code, field: refused.field === 'deposit_cents' ? 'deposit' : refused.field });
      } finally {
        setBusy(false);
      }
      return undefined;
    }
    if (invite) {
      // A private request: the same quote, sent through the request so it reaches the person who asked.
      const minutesTaken = draft.when?.minutes ? Number(draft.when.minutes) : 60;
      const inviteBody = {
        quote_cents: checked.lines.reduce((sum, line) => sum + line.amount_cents * (line.quantity ?? 1), 0) + tax,
        line_items: checked.lines,
        ...(draft.title ? { title: draft.title } : {}),
        ...(tax ? { tax_cents: tax } : {}),
        ...(deposit ? { deposit_cents: deposit } : {}),
        ...(startAt ? { proposed_window: { start_at: startAt, end_at: new Date(Date.parse(startAt) + minutesTaken * 60_000).toISOString() } } : {}),
        ...(note ? { quote_scope_notes: note } : {}),
        ...(draft.goodUntil ? { expires_at: draft.goodUntil } : {}),
      };
      const inviteSignature = JSON.stringify(inviteBody);
      if (pending.current?.draft !== inviteSignature) pending.current = { draft: inviteSignature, id: requestId() };
      kept.set(keepKey, { draft, pending: pending.current });
      setBusy(true);
      try {
        const sent = await api.dispatch.quoteInvite(invite.id, { ...inviteBody, client_request_id: pending.current.id }, businessId);
        finished.current = true;
        kept.delete(keepKey);
        if (sent.quote_card) setQuoteCard(queryClient, sent.quote_card);
        onSent?.();
        toast.success('Quote sent.');
        onClose();
      } catch (error) {
        const refused = quoteProblem(queryClient, error);
        if (refused.code && INVITE_OVER.has(refused.code)) {
          // The request closed meanwhile: draw it as it is now, drop what was typed for it, and say so.
          putRefusalDispatch(queryClient, error, businessId);
          void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
          finished.current = true;
          kept.delete(keepKey);
          toast.error(refused.message);
          onClose();
          return undefined;
        }
        if (refused.code === 'PAYOUTS_NOT_READY') setPayoutsRefused(true);
        else setProblem({ message: refused.message, code: refused.code, field: (refused.field && INVITE_FIELDS[refused.field]) || refused.field });
      } finally {
        setBusy(false);
      }
      return undefined;
    }
    const body = {
      customer_user_id: customer.id as string,
      line_items: checked.lines,
      ...(draft.title ? { title: draft.title } : {}),
      ...(tax ? { tax_cents: tax } : {}),
      ...(deposit ? { deposit_cents: deposit } : {}),
      ...(startAt ? { start_at: startAt, ...(draft.when?.minutes ? { duration_min: Number(draft.when.minutes) } : {}) } : {}),
      ...(note ? { note } : {}),
      ...(draft.goodUntil ? { expires_at: draft.goodUntil } : {}),
      ...(serviceId ? { catalog_item_id: serviceId } : {}),
      ...(replacing ? { replaces_quote_id: replacing.id } : {}),
    };
    const signature = JSON.stringify(body);
    if (pending.current?.draft !== signature) pending.current = { draft: signature, id: requestId() };
    kept.set(keepKey, { draft, pending: pending.current });
    setBusy(true);
    try {
      const sent = await api.businessQuotes.sendQuote(businessId, {
        ...body, ...(replacing && shownBasis.current ? { fee_basis: shownBasis.current } : {}), client_request_id: pending.current.id,
      });
      finished.current = true;
      kept.delete(keepKey);
      setQuoteCard(queryClient, sent.card);
      onSent?.();
      toast.success('Quote sent.');
      onClose();
    } catch (error) {
      const refused = quoteProblem(queryClient, error);
      // The quote being changed was accepted, declined or replaced meanwhile: its card already says so.
      if (refused.card && replacing && !refused.card.actions.revise) {
        finished.current = true;
        kept.delete(keepKey);
        toast.error(refused.message);
        onClose();
        return;
      }
      // A service since deleted has no field to take it out of: the next send goes without it.
      if (refused.field === 'catalog_item_id') {
        setDraft((now) => ({ ...now, lines: now.lines.map((line) => ({ ...line, serviceId: undefined })) }));
      }
      if (refused.code === 'QUOTE_TERMS_CHANGED') setPricedAgain((count) => count + 1);
      // Set up payouts is said in its own block, under the deposit (with or without a preview to hand).
      if (refused.code === 'PAYOUTS_NOT_READY') setPayoutsRefused(true);
      else setProblem({ message: refused.message, code: refused.code, field: refused.field === 'deposit_cents' ? 'deposit' : refused.field });
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  // A refusal that typing can't fix.
  const refused = Boolean(problem?.code && FINAL_REFUSALS.has(problem.code));
  const minutes = Number(draft.when?.minutes || 0);

  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title={replacing || invite?.quoteId ? 'Change quote' : 'New quote'} subhead={lead?.subhead ?? (invite ? invite.subhead : `For ${customer.name}`)}
      footer={(
        <div className="space-y-2">
          {problem && problem.field !== 'deposit' && <p role="alert" className="text-sm text-red-600" data-testid="quote-error">{problem.message}</p>}
          <button type="button" onClick={() => void send()} disabled={busy || payoutsMissing || refused} data-testid="quote-send" className={SEND}>
            {busy ? 'Sending…' : replacing || invite?.quoteId ? 'Send new quote' : 'Send quote'}
          </button>
        </div>
      )}>
      <div ref={bodyRef} className="space-y-4" data-testid="quote-sheet">
        {offered && <p className="text-sm text-app-text-secondary" data-testid="quote-offered">{offered}</p>}
        {blankIndex >= 0 && services && services.length > 0 && (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Your services">
            {services.map((item) => (
              <button key={item.id} type="button" onClick={() => pickService(item)}
                className="h-9 shrink-0 whitespace-nowrap rounded-full border border-violet-200 bg-violet-50 px-3 text-sm font-medium text-violet-700 hover:bg-violet-100">
                {item.name}{item.price_cents ? ` · ${formatCents(item.price_cents).replace(/\.00$/, '')}` : ''}
              </button>
            ))}
          </div>
        )}

        <div className="[&>*:last-child]:mb-0">
          <LineItemRows lines={draft.lines} onChange={(lines) => patch({ lines: lines.map(withoutServiceWhenBlank) })} idPrefix="quote" inputClassName={FIELD} quantity="several"
            labels={{ what: 'What’s it for?', price: 'Price', quantity: 'Qty' }} placeholder={draft.lines.length > 1 ? 'What' : 'Deep clean'} badField={problem?.field} />
        </div>

        {draft.deposit !== null && (
          <OptionalField label="Deposit" htmlFor="quote-deposit" onRemove={() => patch({ deposit: null })} error={depositError} hint={invite || lead ? 'They pay this to accept.' : `${customer.name} pays this to accept.`}>
            <div className="flex flex-wrap items-center gap-2">
              <input id="quote-deposit" data-field="deposit" type="text" inputMode="decimal" autoComplete="off" value={draft.deposit} placeholder="$0.00"
                onChange={(e) => patch({ deposit: e.target.value })} aria-invalid={Boolean(depositError)} className={`${FIELD} sm:max-w-40`} />
              {(preview?.deposit_choices || []).map((choice) => (
                <button key={choice.label} type="button" onClick={() => patch({ deposit: dollarsText(choice.cents) })}
                  className="h-9 rounded-full border border-app-border px-3 text-sm font-medium text-app-text hover:bg-app-hover">{choice.label} · {choice.text}</button>
              ))}
            </div>
          </OptionalField>
        )}
        {draft.when !== null && (
          <OptionalField label="When" htmlFor="quote-when" onRemove={() => patch({ when: null })} error={problem?.field === 'when' ? problem.message : null}>
            <div className="flex flex-wrap gap-2">
              <input id="quote-when" data-field="when" type="date" value={draft.when.date} min={dateFromToday(0, zone)} aria-invalid={problem?.field === 'when'}
                onChange={(e) => patch({ when: { ...draft.when!, date: e.target.value } })} className={`${FIELD} flex-1 basis-36`} />
              <input type="time" aria-label="Time" value={draft.when.time} aria-invalid={problem?.field === 'when'}
                onChange={(e) => patch({ when: { ...draft.when!, time: e.target.value } })} className={`${FIELD} flex-1 basis-28`} />
              <select aria-label="How long" value={draft.when.minutes} onChange={(e) => patch({ when: { ...draft.when!, minutes: e.target.value } })} className={`${FIELD} flex-1 basis-28`}>
                <option value="">How long?</option>
                {[...new Set([...DURATIONS, ...(minutes ? [minutes] : [])])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{durationText(m)}</option>)}
              </select>
            </div>
          </OptionalField>
        )}
        {terms && <VisitFields terms={terms} change={(visits) => patch({ visits })} remove={() => patch({ visits: undefined })} invalid={problem?.field} />}
        {draft.note !== null && (
          <OptionalField label="Note" htmlFor="quote-note" onRemove={() => patch({ note: null })}>
            <textarea id="quote-note" data-field="note" rows={3} maxLength={1000} value={draft.note} onChange={(e) => patch({ note: e.target.value })} className={`${FIELD} resize-none`} />
          </OptionalField>
        )}
        {draft.goodUntil !== null && (
          <OptionalField label="Good until" htmlFor="quote-until" onRemove={() => patch({ goodUntil: null })} error={problem?.field === 'goodUntil' ? problem.message : null}>
            <input id="quote-until" data-field="goodUntil" type="date" value={draft.goodUntil} min={dateFromToday(0, zone)} max={dateFromToday(90, zone)} aria-invalid={problem?.field === 'goodUntil'}
              onChange={(e) => patch({ goodUntil: e.target.value })} className={`${FIELD} sm:max-w-52`} />
          </OptionalField>
        )}
        {draft.tax !== null && (
          <OptionalField label="Sales tax" htmlFor="quote-tax" onRemove={() => patch({ tax: null })} error={problem?.field === 'tax' ? problem.message : null}
            hint="You collect it as the seller; Pantopus takes no fee on it.">
            <input id="quote-tax" data-field="tax" type="text" inputMode="decimal" autoComplete="off" value={draft.tax} placeholder="$0.00"
              onChange={(e) => patch({ tax: e.target.value })} aria-invalid={problem?.field === 'tax'} className={`${FIELD} sm:max-w-40`} />
          </OptionalField>
        )}

        <div className="flex flex-wrap gap-2">
          {draft.lines.length < MAX_LINES && <AddChip label="Add a line" testId="quote-add-line" onClick={() => openField(`line-${draft.lines.length}-what`, { lines: [...draft.lines, emptyLine()] })} />}
          {draft.deposit === null && <AddChip label="Deposit" testId="quote-add-deposit" onClick={() => openField('deposit', { deposit: '' })} />}
          {draft.when === null && <AddChip label="When" testId="quote-add-when" onClick={() => openField('when', { when: { date: '', time: '09:00', minutes: '' } })} />}
          {!terms && ![FIRST_VISIT, NEXT_VISIT].some((words) => draft.note?.includes(words)) && (
            <AddChip label="Visit terms" onClick={() => openField('included', { visits: newTerms() })} />
          )}
          {draft.note === null && <AddChip label="Note" testId="quote-add-note" onClick={() => openField('note', { note: '' })} />}
          {draft.goodUntil === null && <AddChip label={`Good until ${shortDate(dateFromToday(14, zone))}`} testId="quote-add-until" onClick={() => openField('goodUntil', { goodUntil: dateFromToday(14, zone) })} />}
          {draft.tax === null && hub?.switches.invoice_tips && <AddChip label="Sales tax" testId="quote-add-tax" onClick={() => openField('tax', { tax: '' })} />}
        </div>

        {terms && (
          <div className="rounded-lg bg-app-surface-sunken p-3 text-sm text-app-text">
            <p className="font-semibold">What the customer will see</p>
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</p>
            <p className="mt-1 text-xs text-app-text-secondary">{note.length} of 1,000 characters</p>
          </div>
        )}
        {(invite ?? lead)?.wantedText ? <p className="text-xs text-app-text-muted" data-testid="invite-quote-wanted">{`They asked for: ${(invite ?? lead)?.wantedText}`}</p> : null}
        {payoutsMissing && <PayoutsFirst businessId={businessId} text="A deposit is paid by card, and Stripe pays the business. You can also send this quote without one." />}
        {hasPrice && preview?.quote && !payoutsMissing && (
          <SenderLines quote={preview.quote} stale={previewing}
            extra={hasDeposit && !preview.deposit_error && preview.quote.deposit_text && preview.quote.balance_text
              ? [{ label: 'Deposit, when they accept', text: preview.quote.deposit_text }, { label: 'Balance, later', text: preview.quote.balance_text }] : undefined} />
        )}
      </div>
    </BottomSheet>
  );
}

// ── The final bill ────────────────────────────────────────────────────────

function FinalBill({ card, onClose, onSent }: FormProps & { card: businessQuotes.BusinessQuoteCard }) {
  const queryClient = useQueryClient();
  const businessId = card.business.id;
  const [extra, setExtra] = useState<LineDraft[]>([]);
  const [tax, setTax] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  // Undefined until the person changes it: the server's default (on when the business takes tips) stands.
  const [tips, setTips] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field?: string | null } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [justOpened, setJustOpened] = useState<string | null>(null);
  useEffect(() => { focusField(bodyRef.current, justOpened); }, [justOpened]);

  // `extras`: how many of the bill's lines are the ones typed below (drawn once, as fields).
  const [preview, setPreview] = useState<{ result: businessQuotes.BusinessQuoteBillPreview; extras: number } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const previewKey = JSON.stringify([extra, tax, tips]);
  const load = useCallback(async () => {
    const [lines, taxText, tipsOn] = JSON.parse(previewKey) as [LineDraft[], string | null, boolean | null];
    const extraLines = pricedLines(lines);
    const taxCents = taxText?.trim() ? parseDollars(taxText) : null;
    const result = await api.businessQuotes.previewFinalBill(businessId, card.id, {
      ...(extraLines.length ? { extra_lines: extraLines } : {}),
      ...(taxCents !== null ? { tax_cents: taxCents } : {}),
      ...(typeof tipsOn === 'boolean' ? { tips_on: tipsOn } : {}),
    });
    return { result, extras: extraLines.length };
  }, [businessId, card.id, previewKey]);
  const firstLoad = useRef(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setPreviewing(true);
    const timer = window.setTimeout(() => {
      load().then((next) => { if (live) { setPreview(next); setLoadError(''); } })
        .catch((error: unknown) => {
          if (!live) return;
          const refused = quoteProblem(queryClient, error);
          if (refused.card && !refused.card.actions.bill) { toast.error(refused.message); onClose(); return; }
          // The server's own sentence when it refused; otherwise it didn't answer.
          setLoadError(refused.status && refused.status < 500 ? refused.message : 'We couldn’t work out the total. Check your connection.');
        })
        .finally(() => { if (live) setPreviewing(false); });
    }, firstLoad.current ? 0 : 300);
    firstLoad.current = false;
    return () => { live = false; window.clearTimeout(timer); };
  }, [load, queryClient, onClose, attempt]);

  const bill = preview?.result.bill;
  const tipsOn = tips ?? bill?.tips_on ?? false;
  const payoutsMissing = Boolean(preview && !preview.result.payouts_ready);
  const pending = useRef<{ draft: string; id: string } | null>(null);

  const send = async () => {
    setProblem(null);
    const checked = checkLines(extra);
    if ('field' in checked) { setProblem(checked); focusField(bodyRef.current, checked.field); return; }
    const taxCents = tax?.trim() ? parseDollars(tax) : null;
    if (tax?.trim() && taxCents === null) { setProblem({ field: 'tax', message: 'Enter the sales tax as a dollar amount, or remove it.' }); focusField(bodyRef.current, 'tax'); return; }
    const body = {
      ...(checked.lines.length ? { extra_lines: checked.lines } : {}),
      ...(taxCents !== null ? { tax_cents: taxCents } : {}),
      ...(tips !== undefined ? { tips_on: tips } : {}),
      ...(dueDate ? { due_date: dueDate } : {}),
    };
    const signature = JSON.stringify(body);
    if (pending.current?.draft !== signature) pending.current = { draft: signature, id: requestId() };
    setBusy(true);
    try {
      const sent = await api.businessQuotes.sendFinalBill(businessId, card.id, { ...body, client_request_id: pending.current.id });
      setQuoteCard(queryClient, sent.card);
      onSent?.();
      toast.success('Bill sent.');
      onClose();
    } catch (error) {
      const refused = quoteProblem(queryClient, error);
      if (refused.card && !refused.card.actions.bill) { toast.error(refused.message); onClose(); return; }
      setProblem({ message: refused.message, field: refused.field });
    } finally {
      setBusy(false);
    }
  };

  const fixed = bill ? bill.lines.slice(0, Math.max(0, bill.lines.length - (preview?.extras || 0))) : [];
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Final bill" subhead={`For ${card.customer.name}`}
      footer={(
        <div className="space-y-2">
          {problem && <p role="alert" className="text-sm text-red-600">{problem.message}</p>}
          <button type="button" onClick={() => void send()} disabled={busy || !bill || payoutsMissing || Boolean(loadError)} data-testid="quote-bill-send" className={SEND}>{busy ? 'Sending…' : 'Send final bill'}</button>
        </div>
      )}>
      <div ref={bodyRef} className="space-y-4" data-testid="quote-bill-sheet">
        {!bill ? (
          loadError ? (
            <div role="alert" className="py-6 text-center">
              <p className="text-sm text-app-text-secondary">{loadError}</p>
              <button type="button" onClick={() => { setLoadError(''); setAttempt((n) => n + 1); }} className="mt-2 text-sm font-semibold text-violet-700 hover:underline">Try again</button>
            </div>
          ) : <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading the bill" />
        ) : (
          <>
            <ul className="divide-y divide-app-border-subtle rounded-lg border border-app-border px-3">
              {fixed.map((line, index) => (
                <li key={index} className="flex items-baseline justify-between gap-4 py-2 text-sm text-app-text">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{line.description}{line.quantity > 1 ? ` × ${line.quantity}` : ''}</span>
                  <span className="whitespace-nowrap tabular-nums">{line.total_text}</span>
                </li>
              ))}
              {/* The quote's own tax, until it is opened to be changed below: then the box holds the whole bill's. */}
              {tax === null && bill.tax_cents > 0 && (
                <li className="flex items-baseline justify-between gap-4 py-2 text-sm text-app-text" data-testid="quote-bill-tax">
                  <span>Sales tax</span><span className="whitespace-nowrap tabular-nums">${dollarsText(bill.tax_cents)}</span>
                </li>
              )}
            </ul>
            {bill.deposit_paid_cents > 0 && bill.deposit_paid_text && (
              <p className="-mt-2 text-xs text-app-text-secondary">{bill.deposit_paid_text} deposit paid, already taken off.</p>
            )}

            {extra.length > 0 && (
              <div className="[&>*:last-child]:mb-0">
                <LineItemRows lines={extra} onChange={(lines) => { setProblem(null); setExtra(lines); }} idPrefix="bill" inputClassName={FIELD} quantity="several"
                  placeholder="What" canRemoveAll badField={problem?.field} />
              </div>
            )}
            {tax !== null && (
              <OptionalField label="Sales tax" htmlFor="bill-tax" onRemove={() => setTax(null)} hint="You collect it as the seller; Pantopus takes no fee on it.">
                <input id="bill-tax" data-field="tax" type="text" inputMode="decimal" autoComplete="off" value={tax} placeholder="$0.00"
                  onChange={(e) => { setProblem(null); setTax(e.target.value); }} aria-invalid={problem?.field === 'tax'} className={`${FIELD} sm:max-w-40`} />
              </OptionalField>
            )}
            {dueDate !== null && (
              <OptionalField label="Due date" htmlFor="bill-due" onRemove={() => setDueDate(null)}>
                <input id="bill-due" data-field="due" type="date" value={dueDate} min={dateFromToday(0, card.time_zone)} onChange={(e) => setDueDate(e.target.value)} className={`${FIELD} sm:max-w-52`} />
              </OptionalField>
            )}
            <div className="flex flex-wrap gap-2">
              {extra.length < MAX_LINES && <AddChip label="Add a line" onClick={() => { setExtra([...extra, emptyLine()]); setJustOpened(`line-${extra.length}-what`); }} />}
              {tax === null && bill.tips_available && <AddChip label="Sales tax" onClick={() => { setTax(bill.tax_cents > 0 ? dollarsText(bill.tax_cents) : ''); setJustOpened('tax'); }} />}
              {dueDate === null && <AddChip label="Due date" onClick={() => { setDueDate(''); setJustOpened('due'); }} />}
            </div>
            {bill.tips_available && (
              <label className="flex items-start gap-2 rounded-lg border border-app-border px-3 py-2 text-sm">
                <input type="checkbox" checked={tipsOn} onChange={(e) => setTips(e.target.checked)} className="mt-0.5 h-4 w-4" />
                <span><span className="block font-medium text-app-text">Accept tips</span><span className="text-xs text-app-text-secondary">18%, 20%, 25% or custom. Pantopus takes none of a tip.</span></span>
              </label>
            )}
            {payoutsMissing
              ? <PayoutsFirst businessId={businessId} text="Customers pay by card, and Stripe pays the business." />
              : loadError ? (
                // The total on hand is for the bill as it was: it isn't shown as this one's, and nothing is sent until it is known.
                <div role="alert" className="rounded-lg border border-app-border bg-app-surface-sunken px-3 py-3" data-testid="quote-bill-reprice">
                  <p className="text-sm text-app-text-secondary">{loadError}</p>
                  <button type="button" onClick={() => setAttempt((n) => n + 1)} disabled={previewing}
                    className="mt-1 text-sm font-semibold text-violet-700 hover:underline disabled:opacity-50">{previewing ? 'Checking…' : 'Try again'}</button>
                </div>
              ) : preview?.result.quote && <SenderLines quote={preview.result.quote} stale={previewing} />}
          </>
        )}
      </div>
    </BottomSheet>
  );
}

// ── The job's visit ───────────────────────────────────────────────────────

/**
 * Book a visit for an accepted job that has none on the calendar (never booked, or unscheduled). The time is the
 * business's, where it is (`card.time_zone`); its opening hours don't apply, only whether someone who does the service is
 * free then. One request id for each time picked, so a second press is the same visit and another time is never answered
 * with the first one.
 */
function BookVisit({ card, onClose }: FormProps & { card: businessQuotes.BusinessQuoteCard }) {
  const queryClient = useQueryClient();
  const zone = card.time_zone;
  const [when, setWhen] = useState({ date: '', time: '09:00', minutes: card.duration_min ? String(card.duration_min) : '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useRef({ visit: '', id: '' });
  const minutes = card.duration_min || 0;

  const send = async () => {
    const startAt = zonedIso(when.date, when.time, zone);
    if (!startAt) { setProblem('Pick a day and a time.'); return; }
    const visit = `${startAt}|${when.minutes}`;
    if (asked.current.visit !== visit) asked.current = { visit, id: requestId() };
    setBusy(true);
    setProblem(null);
    try {
      const result = await api.businessQuotes.bookQuoteVisit(card.business.id, card.id, {
        start_at: startAt, ...(when.minutes ? { duration_min: Number(when.minutes) } : {}), client_request_id: asked.current.id,
      });
      setQuoteCard(queryClient, result.card);
      toast.success('Visit booked.');
      onClose();
    } catch (error) {
      // The server's sentence: the time is taken or has passed, the job has a visit already, or it is closed.
      setProblem(quoteProblem(queryClient, error).message);
      setBusy(false);
    }
  };

  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Book a visit" subhead={`For ${card.customer.name}`}
      footer={(
        <div className="space-y-2">
          {problem && <p role="alert" className="text-sm text-red-600" data-testid="quote-visit-error">{problem}</p>}
          <button type="button" onClick={() => void send()} disabled={busy || !when.date} data-testid="quote-visit-send" className={SEND}>
            {busy ? 'Booking…' : 'Book a visit'}
          </button>
        </div>
      )}>
      <div className="space-y-2">
        <label htmlFor="quote-visit-date" className="block text-sm font-medium text-app-text">When</label>
        <div className="flex flex-wrap gap-2">
          <input id="quote-visit-date" type="date" value={when.date} min={dateFromToday(0, zone)} max={dateFromToday(365, zone)} aria-invalid={Boolean(problem)}
            onChange={(e) => setWhen({ ...when, date: e.target.value })} className={`${FIELD} flex-1 basis-36`} />
          <input type="time" aria-label="Time" value={when.time} aria-invalid={Boolean(problem)}
            onChange={(e) => setWhen({ ...when, time: e.target.value })} className={`${FIELD} flex-1 basis-28`} />
          <select aria-label="How long" value={when.minutes} onChange={(e) => setWhen({ ...when, minutes: e.target.value })} className={`${FIELD} flex-1 basis-28`}>
            <option value="">How long?</option>
            {[...new Set([...DURATIONS, ...(minutes ? [minutes] : [])])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{durationText(m)}</option>)}
          </select>
        </div>
      </div>
    </BottomSheet>
  );
}
