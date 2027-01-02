'use client';

// "Book Sam again": one new visit, asked of the helper of a finished task alone. Nothing is booked by sending it.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight, CreditCard, Info, MapPin, UserX } from 'lucide-react';
import { gigRequests } from '@pantopus/api';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { fromField, otherClock } from '@/components/deals/times';
import { useGigListSession } from '@/hooks/useGigListSession';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { askBeforeLeaving, useBackAsks } from '@/components/takenCareOf/useSettling';
import { askingAdult } from '@/lib/askingAdult';
import { launchFeatures } from '@/lib/featureFlags';
import { useAskBeforeLeaving } from '@/lib/unsaved';
import { CardFact, CardSheet, SumFacts } from './CardAndSums';
import { CHOOSE_CARD, ENDS_FIRST, ENTER_PRICE, heldWords, isAboutCard, lasts, priceText, typedPrice } from './money';
import { CARD, FIELD, GoodToKnow, Includes, Items, LABEL, Person, Problem, Said, WhenFields } from './parts';
import { publicTaskFrom } from './publicTask';
import { LEAVE, OFFLINE, dayOf, firstName, priceOf, refusalOf, whenOf } from './words';

const TASKS = '/app/my-gigs';

export default function BookAgain({ gigId }: { gigId: string }) {
  const router = useRouter();
  const session = useGigListSession();
  const read = useQuery({
    queryKey: ['book-again', gigId, session.key],
    queryFn: () => gigRequests.getBookAgain(gigId),
    enabled: session.active,
    retry: false,
    gcTime: 0,
    // What they typed stays: the form starts from the first answer alone.
    refetchOnWindowFocus: false,
  });
  const page = read.data;
  const name = firstName(page?.helper);

  if (session.retired) {
    return <PageFrame title="Book again" back={TASKS} testId="book-again"><CouldNotLoad title="Your session changed" body="Reload this page to go on." trying={false} onRetry={() => window.location.reload()} /></PageFrame>;
  }
  if (read.error) {
    const { missing } = refusalOf(read.error);
    return (
      <PageFrame title="Book again" back={TASKS} testId="book-again">
        {missing
          ? <CouldNotLoad title="You can’t book again from here" body="This isn’t a finished task of yours, or asking again isn’t open yet. Your tasks and receipts haven’t changed." trying={false} onRetry={() => void read.refetch()} />
          : <CouldNotLoad title="We couldn’t load this" body="Your past task and its receipt haven’t changed." trying={read.isFetching} onRetry={() => void read.refetch()} />}
      </PageFrame>
    );
  }
  if (!page) return <PageFrame title="Book again" back={TASKS} testId="book-again"><RowsWaiting label="Loading" /></PageFrame>;

  if (!page.request_id && page.can_ask) return <Form page={page} gigId={gigId} name={name} sessionKey={session.key} isCurrent={session.isCurrent} onRefused={() => void read.refetch()} />;
  return (
    <PageFrame title={`Book ${name} again`} back={TASKS} testId="book-again" width="max-w-5xl">
      {page.request_id ? (
        <div className="max-w-2xl space-y-4">
          <Said tone="info" icon={Info} title={`You asked ${name} again`}>Nobody else can see it.</Said>
          <button type="button" onClick={() => router.replace(`/app/gigs/requests/${page.request_id}`)} className={`w-full sm:w-auto ${FILLED_BUTTON}`}>See where it stands</button>
        </div>
      ) : <CantAsk page={page} name={name} />}
    </PageFrame>
  );
}

/** No reason is given, and none is guessed. */
function CantAsk({ page, name }: { page: gigRequests.BookAgain; name: string }) {
  const router = useRouter();
  return (
    <div className="max-w-2xl space-y-4" data-testid="again-refused">
      <Said tone="plain" icon={UserX} title={`You can’t send ${name} a request right now`}>
        Your past job and receipt haven’t changed.{launchFeatures.openGigs ? ' You can post this as a new task, or try again later.' : ' You can try again later.'}
      </Said>
      <div className="flex flex-col gap-2 sm:flex-row">
        {launchFeatures.openGigs && (
          <button type="button" className={FILLED_BUTTON} onClick={() => router.push(publicTaskFrom({ ...page.start_from, start: null }))}>Post it as a new task</button>
        )}
        <button type="button" className={QUIET_BUTTON} onClick={() => router.push(TASKS)}>Back</button>
      </div>
    </div>
  );
}

/** What the server says of another price than last time's, a moment after the last key, and of the cards once one was added. */
function usePriced(page: gigRequests.BookAgain, gigId: string, sessionKey: string, amount: number | null) {
  const first = page.start_from.price;
  const [asked, setAsked] = useState(first);
  useEffect(() => {
    if (amount === null) return undefined;
    const soon = setTimeout(() => setAsked(amount), 500);
    return () => clearTimeout(soon);
  }, [amount]);
  const read = useQuery({
    queryKey: ['book-again', gigId, sessionKey, asked],
    queryFn: () => gigRequests.getBookAgain(gigId, asked),
    enabled: page.paid.allowed,
    initialData: asked === first ? page : undefined,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: 1,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const now = read.data ?? page;
  return {
    cards: now.paid.cards ?? [],
    line: now.paid.line,
    // Of this very price, or none.
    sums: amount && now.sums?.total === amount ? now.sums : null,
    again: read.refetch,
  };
}

function Form({ page, gigId, name, sessionKey, isCurrent, onRefused }: { page: gigRequests.BookAgain; gigId: string; name: string; sessionKey: string; isCurrent: () => boolean; onRefused: () => void }) {
  const router = useRouter();
  const { start_from: first, source, rules, time_zone: zone } = page;
  const [title, setTitle] = useState(first.title);
  const [description, setDescription] = useState(first.description);
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState(first.minutes ?? 0);
  const [note, setNote] = useState('');
  const firstPrice = priceText(first.price);
  const [price, setPrice] = useState(firstPrice);
  /** Null: their default one. */
  const [cardId, setCardId] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  // The same form keeps its id, so that a lost answer never makes a second request.
  const sent = useRef({ form: '', id: '' });
  const pressed = useRef(false);

  const { isOnline: online } = useOnlineStatus();
  const from = fromField(start, zone);
  const when = from && minutes ? whenOf({ start: from.toISOString(), minutes }, zone) : null;
  /** 0: a free visit, and the only kind where the server allows no other. Null: no price. */
  const amount = page.paid.allowed ? typedPrice(price) : 0;
  const { cards, line, sums, again } = usePriced(page, gigId, sessionKey, amount);
  const usable = cards.filter((one) => !one.expired);
  const card = (cardId ? usable.find((one) => one.id === cardId) : usable[0]) ?? null;
  const terms = from && minutes && amount ? { start: from.toISOString(), minutes, price: amount } : null;
  const expired = !usable.length && cards[0] ? `${cards[0].name} has expired` : null;

  const changed = Boolean(start || note.trim()) || title !== first.title || description !== first.description || minutes !== (first.minutes ?? 0) || (page.paid.allowed && price !== firstPrice);
  useAskBeforeLeaving(changed, LEAVE);
  const close = async () => {
    if (sending || (changed && !(await askBeforeLeaving({ ...LEAVE, variant: 'destructive' })))) return;
    await leave();
    if (window.history.length > 1) router.back(); else router.push(TASKS);
  };
  const leave = useBackAsks(changed, () => { void close(); });
  /** The list can't be changed here: a new task starts without it, and with the rest of what was written. */
  const postNew = async () => {
    if (sending || ((note.trim() || price !== firstPrice) && !(await askBeforeLeaving({
      title: 'Post a new task instead?', description: `Your title, description and time go along. The price and your note to ${name} don’t.`, confirmLabel: 'Go on', cancelLabel: 'Stay here', variant: 'primary',
    })))) return;
    await leave();
    router.push(publicTaskFrom({ title, description, category: first.category, includes: first.includes, start: from?.toISOString() ?? null, minutes: minutes || null }));
  };

  const missing = (): string | null => {
    if (title.trim().length < 5) return 'Say what the work is, in 5 letters or more.';
    if (description.trim().length < 10) return 'Describe the work in a few more words.';
    if (!from) return 'Choose a day and time.';
    if (from.getTime() <= Date.now()) return 'Choose a time that is still ahead.';
    if (from.getTime() > Date.now() + rules.furthest_days * 86_400_000) return `Choose a day within the next ${rules.furthest_days} days.`;
    if (!minutes) return 'Choose about how long it takes.';
    if (amount === null) return ENTER_PRICE;
    if (amount > 0 && !card) return CHOOSE_CARD;
    return card && terms && !lasts(card, terms) ? ENDS_FIRST : null;
  };
  const why = online ? missing() : OFFLINE;
  const choose = () => { setProblem(''); setChoosing(true); };

  const send = async () => {
    if (pressed.current || why || !from || amount === null) return;
    const body = {
      start: from.toISOString(), minutes, price: amount, note: note.trim() || null,
      ...(amount > 0 && card ? { card_id: card.id } : {}),
      // Left out: as the finished task had them.
      ...(title.trim() !== first.title ? { title: title.trim() } : {}),
      ...(description.trim() !== first.description ? { description: description.trim() } : {}),
    };
    const form = JSON.stringify(body);
    if (sent.current.form !== form) sent.current = { form, id: crypto.randomUUID() };
    pressed.current = true;
    setSending(true);
    setProblem('');
    try {
      const { request } = await askingAdult(() => gigRequests.sendGigRequest(gigId, { request_id: sent.current.id, ...body }));
      if (!isCurrent()) return;
      await leave();
      router.replace(`/app/gigs/requests/${request.id}`);
      return;
    } catch (error) {
      if (!isCurrent()) return;
      const refused = refusalOf(error);
      if (refused.code === 'ALREADY_ASKED' && refused.requestId) { await leave(); router.replace(`/app/gigs/requests/${refused.requestId}`); return; }
      if (refused.code === 'UNAVAILABLE' || refused.missing) { onRefused(); return; }
      setProblem(refused.line);
      if (isAboutCard(refused.code)) { setChoosing(true); void again(); }
    } finally {
      pressed.current = false;
      setSending(false);
    }
  };

  return (
    <PageFrame title={`Book ${name} again`} back={TASKS} onBack={() => void close()} testId="book-again" width="max-w-5xl">
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="min-w-0 space-y-5">
        <Person person={page.helper} line={[source.title, source.price > 0 ? priceOf(source.price) : null, `done ${dayOf(source.done_at, zone)}`].filter(Boolean).join(', ')} />
        {page.paid.allowed ? line && <Said tone="info" icon={Info} title={line} testId="again-money" /> : (
          <Said tone="info" icon={Info} title={page.paid.line || 'A visit with a price can’t be asked for here yet.'} testId="again-free">
            You can ask for a visit that is free.
          </Said>
        )}
        {page.paid.allowed && !usable.length && (
          <button type="button" onClick={() => choose()} disabled={sending} data-testid="again-add-card" className={`flex w-full items-center gap-3 text-left transition hover:bg-app-hover ${CARD}`}>
            <CreditCard aria-hidden className="h-5 w-5 shrink-0 text-app-text-secondary" />
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold text-app-text">Add a card</span>
              {expired && <span className="block break-words text-[14px] text-app-text-secondary">{expired}</span>}
            </span>
            <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-app-text-muted" />
          </button>
        )}

        <section className={CARD} aria-label="The work">
          {editing ? (
            <div className="space-y-4">
              <label className={LABEL}>What needs doing<input value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} disabled={sending} data-testid="again-title" className={FIELD} /></label>
              <label className={LABEL}>Describe the work<textarea value={description} maxLength={5000} rows={4} onChange={(e) => setDescription(e.target.value)} disabled={sending} data-testid="again-description" className={FIELD} /></label>
            </div>
          ) : (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-words text-[16px] font-bold text-app-text">{title}</h2>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-[14px] leading-5 text-app-text-secondary">{description}</p>
              </div>
              <button type="button" onClick={() => setEditing(true)} className={`-mr-2 -mt-2 shrink-0 ${TEXT_BUTTON}`} aria-label="Change the title and what to do">Change</button>
            </div>
          )}
          <Items items={first.items}>
            <p className="mt-1.5 text-[13px] leading-5 text-app-text-secondary">This list goes along as it was last time.{launchFeatures.openGigs ? ' If it doesn’t fit, post a new task instead.' : ''}</p>
            {launchFeatures.openGigs && <button type="button" onClick={() => void postNew()} disabled={sending} data-testid="again-post-new" className={`-ml-2 ${TEXT_BUTTON}`}>Post a new task</button>}
          </Items>
          <Includes rows={first.includes} mine={false} />
        </section>

        <GoodToKnow answers={first.answers} />

        <section className={CARD} aria-label="When">
          <h2 className="mb-3 text-[16px] font-bold text-app-text">When</h2>
          <WhenFields start={start} minutes={minutes} zoneName={otherClock(zone, from ?? new Date())} onStart={setStart} onMinutes={setMinutes} disabled={sending} />
        </section>

        {page.paid.allowed && (
          <section className={CARD} aria-label="Price">
            <label className={LABEL}>
              Price
              <span className="relative block">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base text-app-text-secondary">$</span>
                <input value={price} inputMode="decimal" autoComplete="off" maxLength={12} onChange={(e) => setPrice(e.target.value)} disabled={sending} data-testid="again-price" className={`${FIELD} pl-7`} />
              </span>
            </label>
            {amount === 0 && <p className="mt-2 text-[14px] text-app-text-secondary">This visit is free.</p>}
            {amount ? (
              <dl className="mt-3 divide-y divide-app-border-subtle border-t border-app-border-subtle" data-testid="again-sums">
                {sums && <SumFacts sums={sums} name={name} helper={false} />}
                <CardFact card={card} onChoose={choose} disabled={sending} />
              </dl>
            ) : null}
            {terms && <p className="mt-2 text-[14px] leading-5 text-app-text-strong" data-testid="again-held">{heldWords(terms, card, `${name} says yes`)}</p>}
          </section>
        )}

        <section className={CARD}>
          <label className={LABEL}>
            A note to {name} (optional)
            <textarea value={note} placeholder="Anything that is different this time" maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} disabled={sending} data-testid="again-note" className={FIELD} />
          </label>
          <p className="mt-1.5 text-[13px] leading-5 text-app-text-secondary">{name} reads this before saying yes, so leave out door codes and how to get in.</p>
        </section>
      </div>

      <div className="min-w-0 space-y-4 lg:sticky lg:top-20">
        <section className="rounded-2xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950 sm:p-5" aria-label={`What ${name} will see`}>
          <h2 className="text-[15px] font-bold text-app-text">What {name} will see</h2>
          <p className="mt-2 break-words text-[16px] font-semibold text-app-text">{title}</p>
          <p className="text-[14px] text-app-text-strong">{when ?? 'The time you choose'}</p>
          <p className="text-[14px] text-app-text-strong">{amount === null ? 'The price you enter' : priceOf(amount)}</p>
          <p className="mt-2 flex items-start gap-1.5 text-[14px] leading-5 text-app-text-secondary"><MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />Same place as last time. Your address comes once {name} {amount ? 'is booked' : 'says yes'}.</p>
          {page.left_out.length > 0 && <p className="mt-2 break-words text-[14px] leading-5 text-app-text-secondary">Not taken along from last time: {page.left_out.map((part) => part.label).join(', ')}.</p>}
        </section>
        {problem && online && !choosing && <Problem>{problem}</Problem>}
        <button type="button" onClick={() => void send()} disabled={sending || Boolean(why)} aria-describedby={why ? 'again-why' : undefined} data-testid="again-send" className={`w-full ${FILLED_BUTTON}`}>{sending ? 'Sending…' : `Send to ${name}`}</button>
        {why && !sending && <p id="again-why" role="status" className="text-center text-[14px] font-semibold leading-5 text-app-text-strong" data-testid="again-why">{why}</p>}
        <p className="text-center text-[14px] leading-5 text-app-text-secondary">{name} has up to {rules.answer_hours} hours to answer. Nothing is booked until {name} says yes. Only {name} sees this request.</p>
      </div>
    </div>
    {choosing && (
      <CardSheet reason={expired} problem={problem} chosen={card?.id ?? null} known={cards} button={() => 'Use this card'} busy={false} online={online}
        onUse={(one) => { setCardId(one.id); setProblem(''); setChoosing(false); if (!cards.some((known) => known.id === one.id)) void again(); }}
        onClose={() => setChoosing(false)} />
    )}
    </PageFrame>
  );
}
