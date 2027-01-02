'use client';

// "Book Sam again": one new visit, asked of the helper of a finished task alone. Nothing is booked by sending it.

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Info, MapPin, UserX } from 'lucide-react';
import { gigRequests } from '@pantopus/api';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { fromField, otherClock } from '@/components/deals/times';
import { useGigListSession } from '@/hooks/useGigListSession';
import { askingAdult } from '@/lib/askingAdult';
import { launchFeatures } from '@/lib/featureFlags';
import { CARD, FIELD, Includes, LABEL, Person, Problem, Said, WhenFields } from './parts';
import { publicTaskFrom } from './publicTask';
import { dayOf, firstName, priceOf, refusalOf, whenOf } from './words';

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

  return (
    <PageFrame title={`Book ${name} again`} back={TASKS} testId="book-again" width="max-w-5xl">
      {page.request_id ? (
        <div className="max-w-2xl space-y-4">
          <Said tone="info" icon={Info} title={`You already asked ${name}`}>One request from this task is still waiting.</Said>
          <button type="button" onClick={() => router.replace(`/app/gigs/requests/${page.request_id}`)} className={`w-full sm:w-auto ${FILLED_BUTTON}`}>Open your request</button>
        </div>
      ) : page.can_ask
        ? <Form page={page} gigId={gigId} name={name} isCurrent={session.isCurrent} onRefused={() => void read.refetch()} />
        : <CantAsk page={page} name={name} />}
    </PageFrame>
  );
}

/** No reason is given, and none is guessed. */
function CantAsk({ page, name }: { page: gigRequests.BookAgain; name: string }) {
  const router = useRouter();
  return (
    <div className="max-w-2xl space-y-4" data-testid="again-refused">
      <Said tone="plain" icon={UserX} title={`You can’t send ${name} a request right now`}>
        Your past task and its receipt haven’t changed.{launchFeatures.openGigs ? ' You can post this as a new task, or try again later.' : ' You can try again later.'}
      </Said>
      <div className="flex flex-col gap-2 sm:flex-row">
        {launchFeatures.openGigs && (
          <button type="button" className={FILLED_BUTTON} onClick={() => router.push(publicTaskFrom({ ...page.start_from, start: null }))}>Post it as a new task</button>
        )}
        <button type="button" className={QUIET_BUTTON} onClick={() => router.push(TASKS)}>Back to My tasks</button>
      </div>
    </div>
  );
}

function Form({ page, gigId, name, isCurrent, onRefused }: { page: gigRequests.BookAgain; gigId: string; name: string; isCurrent: () => boolean; onRefused: () => void }) {
  const router = useRouter();
  const { start_from: first, source, rules, time_zone: zone } = page;
  const [title, setTitle] = useState(first.title);
  const [description, setDescription] = useState(first.description);
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState(first.minutes ?? 0);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  // The same form keeps its id, so that a lost answer never makes a second request.
  const sent = useRef({ form: '', id: '' });
  const pressed = useRef(false);

  const from = fromField(start, zone);
  const when = from && minutes ? whenOf({ start: from.toISOString(), minutes }, zone) : null;

  const wrong = (): string | null => {
    if (title.trim().length < 5) return 'Give the task a title of at least 5 letters.';
    if (description.trim().length < 10) return 'Say a little more about the task: at least 10 letters.';
    if (!from) return 'Choose when it starts.';
    if (from.getTime() <= Date.now()) return 'Choose a time that’s still ahead.';
    if (from.getTime() > Date.now() + rules.furthest_days * 86_400_000) return `Choose a day within the next ${rules.furthest_days} days.`;
    if (!minutes) return 'Choose about how long it takes.';
    return null;
  };

  const send = async () => {
    if (pressed.current) return;
    const message = wrong();
    if (message || !from) { setProblem(message ?? ''); return; }
    const body = {
      start: from.toISOString(), minutes, price: 0, note: note.trim() || null,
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
      if (isCurrent()) router.replace(`/app/gigs/requests/${request.id}`);
      return;
    } catch (error) {
      if (!isCurrent()) return;
      const refused = refusalOf(error);
      if (refused.code === 'ALREADY_ASKED' && refused.requestId) { router.replace(`/app/gigs/requests/${refused.requestId}`); return; }
      if (refused.code === 'UNAVAILABLE' || refused.missing) { onRefused(); return; }
      setProblem(refused.line);
    } finally {
      pressed.current = false;
      setSending(false);
    }
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="min-w-0 space-y-5">
        <Person person={page.helper} line={[source.title, source.price > 0 ? priceOf(source.price) : null, `done ${dayOf(source.done_at, zone)}`].filter(Boolean).join(', ')} />
        <Said tone="info" icon={Info} title={`${name} isn’t paid for this visit here`} testId="again-free">
          {page.paid.line ?? 'A visit with a price can’t be asked for here yet.'} Send it only if the two of you are fine with a free visit.
        </Said>

        <section className={CARD} aria-label="The task">
          {editing ? (
            <div className="space-y-4">
              <label className={LABEL}>Title<input value={title} maxLength={255} onChange={(e) => setTitle(e.target.value)} disabled={sending} data-testid="again-title" className={FIELD} /></label>
              <label className={LABEL}>What to do<textarea value={description} maxLength={5000} rows={4} onChange={(e) => setDescription(e.target.value)} disabled={sending} data-testid="again-description" className={FIELD} /></label>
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
          <Includes rows={first.includes} mine={false} />
        </section>

        <section className={CARD} aria-label="When">
          <h2 className="mb-3 text-[16px] font-bold text-app-text">When</h2>
          <WhenFields start={start} minutes={minutes} zoneName={otherClock(zone, from ?? new Date())} onStart={setStart} onMinutes={setMinutes} disabled={sending} />
        </section>

        <section className={CARD}>
          <label className={LABEL}>
            Anything {name} should know (optional)
            <textarea value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} disabled={sending} data-testid="again-note" className={FIELD} />
          </label>
          <p className="mt-1.5 text-[13px] leading-5 text-app-text-secondary">{name} reads this before saying yes, so leave out door codes and how to get in.</p>
        </section>
      </div>

      <div className="min-w-0 space-y-4 lg:sticky lg:top-20">
        <section className="rounded-2xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-900 dark:bg-blue-950 sm:p-5" aria-label={`What ${name} will see`}>
          <h2 className="text-[15px] font-bold text-app-text">What {name} will see</h2>
          <p className="mt-2 break-words text-[16px] font-semibold text-app-text">{title}</p>
          <p className="text-[14px] text-app-text-strong">{when ?? 'The time you choose'}</p>
          <p className="mt-2 flex items-start gap-1.5 text-[14px] leading-5 text-app-text-secondary"><MapPin aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />Same place as last time. Your address comes once {name} says yes.</p>
          {page.left_out.length > 0 && <p className="mt-2 break-words text-[14px] leading-5 text-app-text-secondary">Not taken along from last time: {page.left_out.map((part) => part.label).join(', ')}.</p>}
        </section>
        {problem && <Problem>{problem}</Problem>}
        <button type="button" onClick={() => void send()} disabled={sending} data-testid="again-send" className={`w-full ${FILLED_BUTTON}`}>{sending ? 'Sending…' : `Send to ${name}`}</button>
        <p className="text-center text-[14px] leading-5 text-app-text-secondary">Only {name} sees this request, and has {rules.answer_hours} hours to answer. Nothing is booked until then.</p>
      </div>
    </div>
  );
}
