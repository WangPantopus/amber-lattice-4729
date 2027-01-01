'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, FileText, Lock, MessageCircle, Package, Receipt, Repeat, Search, Send, X } from 'lucide-react';
import { businessMoney } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import SidePanel from './SidePanel';

const WAY_WORDS: Record<string, string> = {
  map_list: 'the map', plans_you_like: 'Plans you like', today: 'Today', new_here: 'New here', friend: 'a friend', assistant: 'the assistant',
  own_invite: 'your invite', own_link: 'your link', follower: 'a follower', come_back: 'came back', business_page: 'your page',
  invoice: 'your invoice', pay_link: 'your pay link', counter_qr: 'your counter', booking_link: 'your booking link', directory: 'the directory',
  package_link: 'your package link',
  // Wave F (§4.2.1): the server's words for these too; kept here for a row an older server sends without way_text.
  business_map: 'the Business Map', pulse_reply: 'a Pulse reply', business_moment: 'a Business Moment', mail_coupon: 'a Digital Mail offer',
  search: 'a search', global_search: 'a search',
};
const FILTERS: { key: businessMoney.CustomerFilter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'repeat', label: 'Repeat' }, { key: 'new', label: 'New this month' },
  { key: 'pantopus', label: 'From Pantopus' }, { key: 'own', label: 'Your own' },
];
const AVATAR = ['bg-blue-100 text-blue-700', 'bg-green-100 text-green-700', 'bg-pink-100 text-pink-700', 'bg-amber-100 text-amber-700', 'bg-indigo-100 text-indigo-700'];
const PRIVACY_HELPER = 'Visible only to your team. Do not enter personal contact info or addresses.';
/** People per page, and how many pages a short search reads on its own before Load more. */
const PAGE = 50;
const AUTO_PAGES = 5;

function since(month: string | null) {
  if (!month) return '';
  const [y, m] = month.split('-').map(Number);
  return `since ${new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
}

function wayOf(c: businessMoney.Customer): string | null {
  return c.way_text ?? (c.way_in ? WAY_WORDS[c.way_in] ?? null : null);
}

/** A tag as the server keeps it: trimmed, single-spaced, 1–24 letters, numbers, spaces or hyphens; null if not one. */
function cleanTag(raw: string): string | null {
  const tag = raw.trim().replace(/\s+/g, ' ');
  if (!tag || tag.length > businessMoney.CUSTOMER_TAG_MAX_LENGTH || !businessMoney.CUSTOMER_TAG_PATTERN.test(tag)) return null;
  return tag;
}

const KIND_ICON: Record<string, typeof Receipt> = {
  invoice: Receipt, pay_link: Receipt, counter: Receipt, booking: CalendarCheck, package: Package, plan: Repeat, quote: FileText,
};

export interface CustomerActions {
  /** Open (or start) the business's conversation with this person. */
  onMessage?: (customer: businessMoney.Customer) => void;
  /** Open that conversation at the quote form. */
  onQuote?: (customer: businessMoney.Customer) => void;
  /** Open a quote's conversation from the timeline. */
  onOpenChat?: (roomId: string) => void;
}

/**
 * People you know (board M3, Wave F §5.3): everyone who paid, booked, accepted a quote or joined something with the
 * business, by first name, how they first came, what they did. Never a last name, address, phone or email; someone who
 * hides leaves the list. Dollar figures show only when the server sends them (finance.view); tags and the private note
 * are the team's own, wiped when the person hides or blocks.
 */
export default function CustomersView({ businessId, onOpenPayment, onInvoice, actions = {}, notesOn = false, canEditMeta: canEditByRole = false, showMoney: moneyByRole = true }: {
  businessId: string;
  onOpenPayment?: (paymentId: string) => void;
  onInvoice?: (customer: businessMoney.Customer) => void;
  actions?: CustomerActions;
  /** Wave F (business_insights_v2) is on: the team's tags and private note are shown (and the tag chips). */
  notesOn?: boolean;
  /** insights.view with inbox.reply (or owner/admin): may change tags and the note. The server checks again. */
  canEditMeta?: boolean;
  /** finance.view. The server leaves money out without it; this keeps any older answer's amounts off screen too. */
  showMoney?: boolean;
}) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<businessMoney.CustomerFilter>('all');
  const [tag, setTag] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<businessMoney.Customer | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);

  const list = useInfiniteQuery({
    queryKey: ['business-customers', businessId, filter, q, tag || ''],
    queryFn: ({ pageParam }) => businessMoney.listCustomers(businessId, {
      filter, q: q || undefined, tag: tag || undefined, cursor: pageParam || undefined, limit: PAGE,
    }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next_cursor || undefined,
    retry: false,
  });
  const history = useQuery({
    queryKey: ['business-customer-history', businessId, open?.user_id],
    queryFn: () => businessMoney.getCustomerHistory(businessId, open!.user_id),
    enabled: Boolean(open),
    retry: false,
  });
  const counts = list.data?.pages[0]?.counts;
  const rows = list.data?.pages.flatMap((p) => p.customers) || [];
  // A name or tag search can come back short (even empty) with more to read: the server stopped scanning. Keep reading
  // on its own until a page's worth is shown or the list ends (a few pages at most, then Load more takes over).
  const pagesRead = list.data?.pages.length ?? 0;
  const lastShort = (list.data?.pages[pagesRead - 1]?.customers.length ?? PAGE) < PAGE;
  // A page that failed waits for Load more, never a retry on its own.
  const filling = list.hasNextPage && lastShort && rows.length < PAGE && pagesRead < AUTO_PAGES && !list.isFetchNextPageError;
  useEffect(() => {
    if (filling && !list.isFetchingNextPage) void list.fetchNextPage();
  }, [filling, list.isFetchingNextPage]); // eslint-disable-line react-hooks/exhaustive-deps
  // The server's word on what this member may do here (Wave F), else the workspace's role rule.
  const first = list.data?.pages[0];
  const showMoney = moneyByRole && first?.can_view_finance !== false;
  // Only when the server says so (an older one doesn't: its rows stay read-only), and the role allows it.
  const canEditMeta = notesOn && canEditByRole && first?.can_edit_notes === true;
  // The tags this business has used (Wave F; over everyone it may see, whatever the filter). A chosen tag nobody has
  // any more (its last person hid, say) is let go.
  const tagsUsed = useMemo(() => (notesOn ? list.data?.pages[0]?.tags_used || [] : []), [list.data, notesOn]);
  useEffect(() => {
    if (tag && list.data && !tagsUsed.some((t) => t.toLowerCase() === tag.toLowerCase())) setTag(null);
  }, [tag, tagsUsed, list.data]);
  // The server's own words for the person, once their history is read (fresher than the row).
  const person = history.data?.customer ? { ...open, ...history.data.customer } as businessMoney.Customer : open;
  // What they paid, only with finance.view and once they have paid (no "$0.00" for someone who only asked).
  const money = (c: businessMoney.Customer | null) => (showMoney && c?.paid_text && c.paid_count > 0 ? c.paid_text : null);
  // A person who hid from the business (or a block either way) is gone: the history answers 404.
  useEffect(() => {
    if (!open || !history.error) return;
    if (apiError(history.error).status === 404) {
      setOpen(null);
      toast.info('This person is no longer on your list.');
      void queryClient.invalidateQueries({ queryKey: ['business-customers', businessId] });
    }
  }, [history.error, open, businessId, queryClient]);

  const timeline = useMemo(() => [...(history.data?.history || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [history.data]);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-app-text">People you know</h2>
        {counts && (
          <p className="text-sm text-app-text-secondary">
            Everyone who has {notesOn ? 'paid, booked, accepted a quote' : 'paid, booked'} or joined something with your business. {counts.all} {counts.all === 1 ? 'person' : 'people'} in all, {counts.new} new this month.
          </p>
        )}
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
        <input autoCorrect="off" aria-label="Search by first name" placeholder="Search by first name" value={typed} onChange={(e) => setTyped(e.target.value)}
          className="h-10 w-full rounded-lg border border-app-border bg-app-surface pl-9 pr-3 text-sm text-app-text" />
      </div>
      <div className="flex gap-2 overflow-x-auto" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
            className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium ${filter === f.key ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text'}`}>
            {f.label}{counts && typeof counts[f.key] === 'number' ? ` · ${counts[f.key]}` : ''}
          </button>
        ))}
      </div>
      {tagsUsed.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tags">
          <span className="text-xs font-medium text-app-text-secondary">Tags:</span>
          {tagsUsed.map((t) => (
            <button key={t} type="button" onClick={() => setTag(tag === t ? null : t)} aria-pressed={tag === t}
              className={`rounded-full border px-2.5 py-1 text-xs font-medium ${tag === t ? 'border-violet-600 bg-violet-600 text-white' : 'border-app-border text-app-text-secondary hover:bg-app-hover'}`}>
              {t}
            </button>
          ))}
          {tag && <button type="button" onClick={() => setTag(null)} className="text-xs font-medium text-violet-700 hover:underline">Clear</button>}
        </div>
      )}
      {list.error && <p role="alert" className="text-sm text-red-600">{apiError(list.error).message}</p>}
      <ul className="divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface">
        {rows.map((c, i) => {
          const way = wayOf(c);
          const tags = notesOn ? c.tags || [] : [];
          const paid = money(c);
          return (
            <li key={c.user_id}>
              <button type="button" onClick={() => setOpen(c)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-app-hover">
                <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-base font-semibold ${AVATAR[i % AVATAR.length]}`} aria-hidden>
                  {c.first_name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-app-text">{c.first_name}</span>
                    {c.paid_count >= 2 && (
                      <span className="rounded-full bg-app-business-bg px-2 py-0.5 text-[11px] font-semibold text-app-business">Repeat · {c.paid_count} paid</span>
                    )}
                  </span>
                  <span className="block text-sm text-app-text-secondary">{c.paid_count < 2 ? `${c.paid_count} paid · ` : ''}{c.last_text}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.brought_by === 'pantopus' ? 'bg-blue-50 text-blue-700' : 'bg-app-surface-sunken text-app-text-secondary'}`}>
                      {c.brought_by === 'pantopus' ? 'Pantopus' : 'You brought them'}{way ? ` · via ${way}` : ''}
                    </span>
                    {tags.slice(0, 3).map((t) => (
                      <span key={t} className="rounded-full border border-violet-200 px-2 py-0.5 text-xs font-medium text-violet-700">{t}</span>
                    ))}
                    {tags.length > 3 && <span className="text-xs text-app-text-secondary">+{tags.length - 3}</span>}
                    <span className="text-xs text-app-text-secondary">{since(c.first_met)}</span>
                  </span>
                </span>
                {paid && <span className="whitespace-nowrap text-sm font-semibold tabular-nums text-app-text">{paid}</span>}
              </button>
            </li>
          );
        })}
        {!list.isLoading && !filling && !list.isFetchingNextPage && rows.length === 0 && (
          <li className="px-4 py-6 text-center text-sm text-app-text-secondary">
            {list.hasNextPage ? 'No one found so far.' : q || tag || filter !== 'all' ? 'No one matches.' : 'No one here yet.'}
          </li>
        )}
        {(list.isLoading || (filling && rows.length === 0)) && <li className="px-4 py-6 text-center text-sm text-app-text-secondary">Loading…</li>}
      </ul>
      {list.hasNextPage && (
        <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className="w-full py-2 text-sm font-medium text-violet-600 hover:underline">
          {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
      <p className="flex gap-2 text-sm text-app-text-secondary">
        <Lock className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
        You see a first name, how each person first found you and what they did with you. Never a last name, address, phone or email. Someone who hides from you leaves this list{notesOn ? ', and your team’s tags and notes about them are erased' : ''}.
      </p>

      <SidePanel open={Boolean(open)} title={person ? person.first_name : ''} onClose={() => setOpen(null)}>
        {person && (
          <div className="space-y-5">
            <p className="text-sm text-app-text-secondary">
              {[
                `${person.paid_count} paid`,
                money(person),
                person.brought_by === 'pantopus' ? 'Brought by Pantopus' : 'Your customer',
                wayOf(person) ? `first came via ${wayOf(person)}` : null,
                since(person.first_met),
              ].filter(Boolean).join(' · ')}
            </p>
            {(actions.onMessage || actions.onQuote || (onInvoice && person.can_invoice)) && (
              <div className="flex flex-wrap gap-2">
                {actions.onMessage && (
                  <button type="button" onClick={() => actions.onMessage!(person)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-app-border px-3.5 text-sm font-semibold text-app-text hover:bg-app-hover">
                    <MessageCircle className="h-4 w-4" aria-hidden /> Message
                  </button>
                )}
                {actions.onQuote && (
                  <button type="button" onClick={() => actions.onQuote!(person)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-app-border px-3.5 text-sm font-semibold text-app-text hover:bg-app-hover">
                    <FileText className="h-4 w-4" aria-hidden /> Send Quote
                  </button>
                )}
                {onInvoice && person.can_invoice && (
                  <button type="button" onClick={() => { onInvoice(person); setOpen(null); }}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-sm font-semibold text-white hover:bg-violet-700">
                    <Send className="h-4 w-4" aria-hidden /> Send Invoice
                  </button>
                )}
              </div>
            )}

            {notesOn && <TeamNotes key={person.user_id} businessId={businessId} customer={person} canEdit={canEditMeta}
              onSaved={(meta) => {
                setOpen((cur) => (cur && cur.user_id === person.user_id ? { ...cur, ...meta } : cur));
                queryClient.setQueryData(['business-customer-history', businessId, person.user_id],
                  (old: { customer: businessMoney.Customer; history: businessMoney.CustomerHistoryItem[] } | undefined) =>
                    old ? { ...old, customer: { ...old.customer, ...meta } } : old);
                void queryClient.invalidateQueries({ queryKey: ['business-customers', businessId] });
              }}
              onGone={() => {
                setOpen(null);
                toast.info('This person is no longer on your list.');
                void queryClient.invalidateQueries({ queryKey: ['business-customers', businessId] });
              }}
            />}

            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">What you’ve done together</h4>
              {history.isLoading && <p className="text-sm text-app-text-secondary">Loading…</p>}
              {history.error && apiError(history.error).status !== 404 && <p role="alert" className="text-sm text-red-600">{apiError(history.error).message}</p>}
              {!history.isLoading && !history.error && timeline.length === 0 && <p className="text-sm text-app-text-secondary">Nothing yet.</p>}
              <ul className="divide-y divide-app-border-subtle">
                {timeline.map((h, i) => {
                  const Icon = KIND_ICON[h.kind] || Receipt;
                  const openIt = h.payment_id && onOpenPayment ? () => onOpenPayment(h.payment_id!)
                    : h.kind === 'quote' && h.chat_room_id && actions.onOpenChat ? () => actions.onOpenChat!(h.chat_room_id!)
                      : null;
                  const amount = showMoney && h.amount_text ? h.amount_text : null;
                  return (
                    <li key={`${h.kind}-${h.payment_id || h.invoice_id || h.booking_id || h.quote_id || ''}-${i}`}>
                      <button type="button" disabled={!openIt} onClick={() => openIt?.()}
                        className="flex w-full items-center gap-3 py-2.5 text-left disabled:cursor-default">
                        <Icon className="h-4 w-4 flex-shrink-0 text-app-text-muted" aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-app-text">{h.what}</span>
                          <span className="block text-xs text-app-text-secondary">
                            {new Date(h.at).toLocaleDateString()} · {h.status.replace(/_/g, ' ')}{showMoney && h.refunded_cents ? ' · part refunded' : ''}
                          </span>
                        </span>
                        {amount && <span className="text-sm tabular-nums text-app-text">{amount}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </SidePanel>
    </div>
  );
}

/** The team's tags and private note on one person (Wave F, decision F2): at most five tags and 500 characters. */
function TeamNotes({ businessId, customer, canEdit, onSaved, onGone }: {
  businessId: string;
  customer: businessMoney.Customer;
  canEdit: boolean;
  onSaved: (meta: businessMoney.CustomerMeta) => void;
  onGone: () => void;
}) {
  // By value: the person's history answers with the same tags in a new list, which must not undo tags being added.
  const savedKey = (customer.tags || []).join('\u0000');
  const savedTags = useMemo(() => (savedKey ? savedKey.split('\u0000') : []), [savedKey]);
  const savedNote = customer.private_note || '';
  const [tags, setTags] = useState<string[]>(savedTags);
  const [note, setNote] = useState(savedNote);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  // Errors on the field they're about (the server's 422 names it), and one for anything else.
  const [error, setError] = useState('');
  const [noteError, setNoteError] = useState('');
  const [saveError, setSaveError] = useState('');
  const dirty = note.trim() !== savedNote.trim() || tags.join('\u0000') !== savedTags.join('\u0000');
  const localRef = useRef({ tags, note });
  localRef.current = { tags, note };
  const prevSavedRef = useRef({ userId: customer.user_id, tagsKey: savedKey, note: savedNote });
  // Compare current local state against the PREVIOUSLY synced server snapshot (not the newly arrived props) so
  // untouched forms always accept fresher server data from history/refetches, while in-progress edits are preserved.
  useEffect(() => {
    const prev = prevSavedRef.current;
    const switched = prev.userId !== customer.user_id;
    const wasDirty =
      localRef.current.note.trim() !== prev.note.trim() ||
      localRef.current.tags.join('\u0000') !== prev.tagsKey;
    prevSavedRef.current = { userId: customer.user_id, tagsKey: savedKey, note: savedNote };
    if (switched || !wasDirty) {
      setTags(savedTags);
      setNote(savedNote);
      if (switched) {
        setDraft('');
        setError('');
        setNoteError('');
        setSaveError('');
      }
    }
  }, [customer.user_id, savedKey, savedTags, savedNote]);
  const full = tags.length >= businessMoney.CUSTOMER_TAG_LIMIT;
  const presets = businessMoney.CUSTOMER_TAG_PRESETS.filter((p) => !tags.some((t) => t.toLowerCase() === p.toLowerCase()));

  const add = (raw: string) => {
    const tag = cleanTag(raw);
    if (!tag) { setError(`A tag is 1–${businessMoney.CUSTOMER_TAG_MAX_LENGTH} letters, numbers, spaces or hyphens.`); return; }
    if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) { setDraft(''); return; }
    if (full) { setError(`Up to ${businessMoney.CUSTOMER_TAG_LIMIT} tags.`); return; }
    setError('');
    setTags([...tags, tag]);
    setDraft('');
  };
  const save = async () => {
    setSaving(true);
    setError('');
    setNoteError('');
    setSaveError('');
    try {
      const trimmed = note.trim();
      const meta = await businessMoney.updateCustomerMeta(businessId, customer.user_id, { tags, private_note: trimmed ? trimmed : null });
      const nextTags = meta.tags ?? tags;
      const nextNote = meta.private_note ?? (trimmed || null);
      setTags(nextTags);
      setNote(nextNote || '');
      prevSavedRef.current = { userId: customer.user_id, tagsKey: nextTags.join('\u0000'), note: nextNote || '' };
      onSaved({ tags: nextTags, private_note: nextNote, note_updated_at: meta.note_updated_at ?? null });
      toast.success('Saved for your team');
    } catch (e) {
      const err = apiError(e);
      if (err.status === 404) { onGone(); return; }
      const field = (e as { data?: { field?: string } } | null)?.data?.field;
      const message = err.message || 'Couldn’t save. Please try again.';
      if (err.status === 422 && field === 'private_note') setNoteError(message);
      else if (err.status === 422 && field === 'tags') setError(message);
      else setSaveError(err.status === 403 ? 'Your role on this team can’t change notes.' : message);
    } finally {
      setSaving(false);
    }
  };

  if (!canEdit) {
    if (!savedTags.length && !savedNote) return null;
    return (
      <div className="rounded-lg bg-app-surface-sunken p-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Team notes</h4>
        {savedTags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {savedTags.map((t) => <span key={t} className="rounded-full border border-violet-200 px-2 py-0.5 text-xs font-medium text-violet-700">{t}</span>)}
          </div>
        )}
        {savedNote && <p className="mt-2 whitespace-pre-wrap text-sm text-app-text">{savedNote}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-app-border p-3">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Tags & private note</h4>
      <p className="mt-0.5 text-xs text-app-text-secondary">{PRIVACY_HELPER}</p>
      <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Tags">
        {tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-violet-600 py-0.5 pl-2.5 pr-1 text-xs font-medium text-white">
            {t}
            <button type="button" onClick={() => setTags(tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`}
              className="rounded-full p-0.5 hover:bg-white/20">
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ))}
        {tags.length === 0 && <span className="text-xs text-app-text-muted">No tags yet.</span>}
      </div>
      {!full && (
        <>
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); add(draft); }}>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={businessMoney.CUSTOMER_TAG_MAX_LENGTH}
              aria-label="Add a tag" placeholder="Add a tag"
              className="h-9 min-w-0 flex-1 rounded-lg border border-app-border bg-app-surface px-3 text-sm text-app-text" />
            <button type="submit" disabled={!draft.trim()}
              className="h-9 rounded-lg border border-app-border px-3 text-sm font-medium text-app-text hover:bg-app-hover disabled:opacity-50">
              Add
            </button>
          </form>
          {presets.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button key={p} type="button" onClick={() => add(p)}
                  className="rounded-full border border-dashed border-app-border px-2.5 py-0.5 text-xs text-app-text-secondary hover:border-violet-300 hover:text-violet-700">
                  + {p}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
      <label className="mt-3 block">
        <span className="text-xs font-medium text-app-text-secondary">Private note</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, businessMoney.CUSTOMER_NOTE_MAX_LENGTH))}
          maxLength={businessMoney.CUSTOMER_NOTE_MAX_LENGTH} rows={3} placeholder="e.g. Prefers morning visits"
          aria-describedby="customer-note-count"
          className="mt-1 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text" />
        {noteError && <span role="alert" className="block text-xs text-red-600">{noteError}</span>}
        <span id="customer-note-count" className="block text-right text-[11px] tabular-nums text-app-text-muted">
          {note.length}/{businessMoney.CUSTOMER_NOTE_MAX_LENGTH}
        </span>
      </label>
      {saveError && <p role="alert" className="text-xs text-red-600">{saveError}</p>}
      <div className="mt-2 flex justify-end gap-2">
        {dirty && (
          <button type="button" onClick={() => { setTags(savedTags); setNote(savedNote); setError(''); setNoteError(''); setSaveError(''); }}
            className="h-9 rounded-lg px-3 text-sm font-medium text-app-text-secondary hover:bg-app-hover">
            Undo
          </button>
        )}
        <button type="button" onClick={() => void save()} disabled={!dirty || saving}
          className="h-9 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
