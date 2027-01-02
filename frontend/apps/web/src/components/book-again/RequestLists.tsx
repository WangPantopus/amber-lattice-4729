'use client';

// The private requests among a person's tasks: what they asked and whom they can ask again (My tasks), and what they were asked (My bids).

import { useQueries, useQuery } from '@tanstack/react-query';
import { CalendarPlus, Lock } from 'lucide-react';
import { gigRequests, gigs } from '@pantopus/api';
import { QUIET_BUTTON, Row, RowList, Section } from '@/components/takenCareOf/parts';
import OnlineLink from '@/components/takenCareOf/OnlineLink';
import { useGigListSession } from '@/hooks/useGigListSession';
import { launchFeatures } from '@/lib/featureFlags';
import { LISTS_KEY, OVER, dayOf, firstName, momentOf, priceOf, refusalOf, whenOf } from './words';

/** Still going on, as is one in a state this page doesn't know yet. Booked ones are among the ordinary tasks. */
const goesOn = (request: gigRequests.GigRequest) => !OVER.includes(request.state) && request.state !== 'booked';
const LOOK = { icon: Lock, tile: 'bg-primary-50 text-primary-700 dark:bg-primary-950 dark:text-primary-200' };
const pathOf = (id: string) => `/app/gigs/requests/${id}`;

function useRequests() {
  const session = useGigListSession();
  return useQuery({
    queryKey: [LISTS_KEY, session.key], queryFn: gigRequests.getGigRequests, enabled: session.active, gcTime: 0, retry: false,
  });
}

/** An older server has none of these: nothing is said then. */
function CouldNotRead({ error, retry }: { error: unknown; retry: () => void }) {
  if (!error || refusalOf(error).missing) return null;
  return (
    <p role="alert" className="mb-4 text-[14px] text-app-text-secondary">
      We couldn’t load your private requests. <button type="button" onClick={retry} className="inline-flex min-h-[44px] items-center font-semibold text-primary-600 hover:underline">Try again</button>
    </p>
  );
}

function outcome(request: gigRequests.GigRequest, name: string): string {
  const { state, answer_by: until, ended_by: by, role } = request;
  if (state === 'asked') return role === 'helper' ? `Answer by ${until ? momentOf(until) : 'then'}` : `Waiting for ${name}${until ? ` until ${momentOf(until)}` : ''}`;
  if (state === 'suggested') return role === 'helper' ? `Waiting for ${name}` : `${name} suggested a change: answer by ${until ? momentOf(until) : 'then'}`;
  if (state === 'holding') return role === 'helper' ? 'Not booked yet: the money isn’t held' : 'Not booked yet: we’re asking your bank';
  if (state === 'unpaid') return role === 'helper' ? 'Not booked yet: the money isn’t held' : `Not booked yet: the money isn’t held${until ? `. You have until ${momentOf(until)}` : ''}`;
  if (state === 'not_paid') return 'Nobody is booked: the money wasn’t held in time';
  if (state === 'declined') return `${name} can’t make it`;
  if (state === 'passed') return 'You passed on the change';
  if (state === 'no_answer') return by === role ? 'You didn’t answer in time' : `${name} didn’t answer in time`;
  if (state === 'taken_back') return by === role ? 'You took it back' : `${name} took it back`;
  return state === 'ended' ? 'This request has ended' : 'Reload the page to answer this.';
}

/** My tasks: requests that wait, those that lately came to nothing, and the helpers of finished tasks. */
export function YourRequests() {
  const read = useRequests();
  const sent = read.data?.sent ?? [];
  const waiting = sent.filter(goesOn);
  const ended = sent.filter((request) => OVER.includes(request.state)).slice(0, 3);
  return (
    <>
      <CouldNotRead error={read.error} retry={() => void read.refetch()} />
      {waiting.length + ended.length > 0 && (
        <Section title="You asked privately" testId="requests-sent">
          <RowList>
            {[...waiting, ...ended].map((request) => (
              <Row key={request.id} look={LOOK} title={`${request.title} with ${firstName(request.other)}`} href={pathOf(request.id)} testId="request-sent"
                line={`${whenOf(request.change ?? request.asked, request.time_zone)} · ${outcome(request, firstName(request.other))}`} />
            ))}
          </RowList>
        </Section>
      )}
      {launchFeatures.openGigs && <PastHelpers asked={new Set(waiting.map((request) => request.source?.id))} />}
    </>
  );
}

function PastHelpers({ asked }: { asked: Set<string | undefined> }) {
  const session = useGigListSession();
  const past = useQuery({ queryKey: ['past-helpers', session.key], queryFn: gigs.getRebookableGigs, enabled: session.active, gcTime: 0, retry: false });
  // Each helper once, with the newest task.
  const rows = (past.data?.rebookable ?? []).filter((gig, i, all) => gig.worker?.id && all.findIndex((other) => other.worker?.id === gig.worker?.id) === i).slice(0, 3);
  // Shown only for a task the server answers for. The first answer says whether it is open at all.
  const page = (id: string, enabled: boolean) => ({ queryKey: ['book-again', id, session.key], queryFn: () => gigRequests.getBookAgain(id), enabled: session.active && enabled, gcTime: 0, retry: false, staleTime: 60_000 });
  const first = useQuery(page(rows[0]?.id ?? '', rows.length > 0));
  const others = useQueries({ queries: rows.slice(1).map((gig) => page(gig.id, Boolean(first.data))) });
  const open = rows.filter((gig, i) => (i === 0 ? first : others[i - 1])?.data?.can_ask && !asked.has(gig.id));
  if (!open.length) return null;
  return (
    <Section title="Book again" testId="past-helpers">
      <RowList>
        {open.map((gig) => (
          <Row key={gig.id} look={{ ...LOOK, icon: CalendarPlus }} title={gig.worker?.displayName || 'Your helper'} testId="past-helper"
            line={`${gig.title} · ${priceOf(gig.price)} · done ${dayOf(gig.completedAt, null)}`}
            trailing={<OnlineLink href={`/app/gigs/${gig.id}/book-again`} className={QUIET_BUTTON} aria-label={`Book ${gig.worker?.displayName || 'this helper'} again`}>Book again</OnlineLink>} />
        ))}
      </RowList>
      <p className="mt-2 px-1 text-[14px] text-app-text-secondary">Only the person you choose sees the request.</p>
    </Section>
  );
}

/** My bids: what somebody asked of this person alone. */
export function AskedOfYou() {
  const read = useRequests();
  const received = read.data?.received.filter(goesOn) ?? [];
  return (
    <>
      <CouldNotRead error={read.error} retry={() => void read.refetch()} />
      {received.length > 0 && (
        <Section title="Asked you" testId="requests-received">
          <RowList>
            {received.map((request) => (
              <Row key={request.id} look={LOOK} title={`${firstName(request.other)} asks you again`} href={pathOf(request.id)} testId="request-received"
                line={`${request.title} · ${whenOf(request.change ?? request.asked, request.time_zone)} · ${outcome(request, firstName(request.other))}`}
                tag={request.state === 'asked' ? <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-primary-700 dark:bg-primary-950 dark:text-primary-200">New</span> : null} />
            ))}
          </RowList>
        </Section>
      )}
    </>
  );
}
