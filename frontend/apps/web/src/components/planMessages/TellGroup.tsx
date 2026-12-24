'use client';

// "Tell your walking group?" (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4): the exact words, who
// finds them in the plan's chat, who doesn't, and what happens if the host does nothing. Nothing goes out before the tap;
// the tap sends an ordinary chat message.

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Sun, UserX } from 'lucide-react';
import { chat, planMessages } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import type { Opened } from '@/components/decision/WithDecision';
import type { DecisionButton, DecisionView, Fact } from '@/components/decision/types';
import { LOOKS } from '@/components/dayHelp/looks';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { NEEDS_YOU_KEY, TAKEN_CARE_OF_KEY } from '@/components/takenCareOf/keys';
import { planChangePath } from './planChange';

/** The words the app holds (contract, section 10). */
const DID_NOT_SEND = 'That didn’t send. Try again.';
const MOST_LETTERS = 2000;

export interface Tell { planId: string; about: planMessages.TellAbout }
export const tellAbout = (about: string | null | undefined): planMessages.TellAbout => (about === 'table' ? 'table' : 'weather');

const statusOf = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode;
const messageOf = (error: unknown) => (error as { message?: string } | null)?.message;

/** The sheet for `tell`; null: closed. What the host typed is kept until it is sent, also when the sheet is closed. */
export default function TellGroup({ tell, onClose }: { tell: Tell | null; onClose: () => void }) {
  // A plan of its own: its words, its message's id and how far it got never mix with another's.
  const [last, setLast] = useState(tell);
  if (tell && (tell.planId !== last?.planId || tell.about !== last?.about)) setLast(tell);
  return last ? <OneTell key={`${last.planId}:${last.about}`} tell={last} open={!!tell} onClose={onClose} /> : null;
}

function OneTell({ tell, open, onClose }: { tell: Tell; open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const { isOnline } = useOnlineStatus();
  const read = useQuery({
    queryKey: ['plans', 'tell', tell.planId, tell.about],
    queryFn: () => planMessages.getPlanTell(tell.planId, tell.about),
    enabled: open,
    staleTime: 0,
    // Never read again under the host's fingers: the words and the message's id belong together.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    retry: 1,
  });
  /** The host's own words, once they have changed them. */
  const [words, setWords] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  /** Not known whether it arrived: the same words with the same id again, so it can never arrive twice or as two. */
  const [unsure, setUnsure] = useState<{ text: string; roomId: string; id: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<{ title: string; line: string } | null>(null);

  const page = read.data;
  const send = page?.actions.find((action) => action.kind === 'plan_tell' && action.room_id && action.client_message_id);
  const change = page?.actions.find((action) => action.kind === 'plan_change');
  const text = unsure?.text ?? words ?? page?.text ?? '';

  const close = () => {
    onClose();
    // What was sent, or refused, is over: opened again, it starts from what is so then.
    if (sent) { setSent(null); setWords(null); setEditing(false); }
    if (!unsure) setProblem(null);
  };

  const go = async () => {
    if (!page || !send || sending) return;
    const message = unsure ?? { text: text.trim(), roomId: send.room_id as string, id: send.client_message_id as string };
    setSending(true);
    setProblem(null);
    try {
      await chat.sendMessage({ roomId: message.roomId, messageText: message.text, messageType: 'text', clientMessageId: message.id });
      setUnsure(null);
      const people = page.goes_to?.count ?? 0;
      setSent({ title: `Sent to ${people} ${people === 1 ? 'person' : 'people'}`, line: [page.goes_to?.names, page.not_reached?.line].filter(Boolean).join('. ').replace(/\.\. /, '. ') });
      void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
      void client.invalidateQueries({ queryKey: TAKEN_CARE_OF_KEY });
    } catch (error) {
      const status = statusOf(error);
      const refused = !!status && status >= 400 && status < 500 && status !== 408 && status !== 429;
      setUnsure(refused ? null : message);
      setProblem((refused && messageOf(error)) || DID_NOT_SEND);
      if (!refused) setEditing(false);
    } finally {
      setSending(false);
    }
  };

  const view = (): Opened => {
    if (!open) return null;
    if (sent) return { kind: 'sent', view: { ...sent, close: { label: 'Close', onPress: close } } };
    if (!page) {
      if (read.isError) {
        // Over, canceled, or not theirs any more: said, with nothing to try.
        const over = statusOf(read.error) === 409 || statusOf(read.error) === 404;
        return { kind: 'decision', view: over
          ? { look: LOOKS.people, title: 'There is no one to tell now', line: messageOf(read.error), yes: { label: 'Close', plain: true, onPress: close } }
          : { look: LOOKS.people, title: 'Couldn’t load the message', line: 'It may be your connection, or it may be us. No one has been told.', yes: { label: 'Try again', working: read.isFetching ? 'Trying…' : undefined, onPress: () => { void read.refetch(); } }, others: [{ label: 'Not now', onPress: close }] } };
      }
      return { kind: 'other', name: 'loading', body: (heading) => <Loading headingId={heading} /> };
    }
    const facts: Fact[] = [];
    if (page.goes_to && send) facts.push({ icon: MessageCircle, title: page.goes_to.line, line: page.goes_to.names ?? undefined });
    if (page.not_reached) facts.push({ icon: UserX, title: page.not_reached.line });
    if (page.better_time) facts.push({ icon: Sun, title: page.better_time.line });
    const others: DecisionButton[] = [];
    if (send && !editing && !unsure) others.push({ label: 'Edit the message', disabled: sending, onPress: () => { setWords(text); setEditing(true); } });
    if (change) others.push({ label: change.label, href: planChangePath(change, tell.planId), disabled: sending });
    const decision: DecisionView = {
      look: tell.about === 'table' ? LOOKS.peopleWaiting : LOOKS.people,
      title: page.title,
      line: page.line ?? undefined,
      facts,
      others: others.length ? others : [{ label: 'Close', onPress: close }],
      nothing: page.nothing_line ?? undefined,
    };
    // Nobody is in yet: there is nothing to send, and the server says so.
    if (!send) return { kind: 'decision', view: { ...decision, facts: [{ icon: UserX, title: page.goes_to?.line ?? 'Nobody is in yet, so there is no one to tell.' }, ...facts], nothing: undefined } };
    return { kind: 'decision', view: {
      ...decision,
      words: text,
      onWords: editing ? (next) => { setWords(next); setProblem(null); } : undefined,
      wordsMax: MOST_LETTERS,
      warning: !isOnline ? 'You’re offline. Nothing is sent, now or later, until you press the button again.' : problem ?? undefined,
      yes: { label: send.label, disabled: !isOnline || !text.trim(), working: sending ? 'Sending…' : undefined, onPress: () => { void go(); } },
    } };
  };
  return <DecisionSheet opened={view()} onClose={close} />;
}

function Loading({ headingId }: { headingId: string }) {
  return (
    <div role="status" className="space-y-5">
      <h2 id={headingId} tabIndex={-1} className="sr-only outline-none">Loading the message</h2>
      <div aria-hidden className="animate-pulse space-y-5 motion-reduce:animate-none">
        <div className="flex gap-4"><div className="h-12 w-12 rounded-xl bg-app-border" /><div className="flex-1 space-y-2 pt-1"><div className="h-6 w-3/5 rounded bg-app-border" /><div className="h-4 w-4/5 rounded bg-app-border" /></div></div>
        <div className="h-24 rounded-2xl bg-app-border" />
        <div className="h-[52px] rounded-xl bg-app-border" />
      </div>
    </div>
  );
}
