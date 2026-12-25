'use client';

// "Tell your walking group?" (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4): the exact words, who
// finds them in the plan's chat, who doesn't, and what happens if the host does nothing. Nothing goes out before the tap;
// the tap sends an ordinary chat message.

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Sun, UserX } from 'lucide-react';
import { chat, planMessages } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import type { Opened } from '@/components/decision/WithDecision';
import type { DecisionButton, DecisionView, Fact } from '@/components/decision/types';
import { LOOKS } from '@/components/dayHelp/looks';
import { toast } from '@/components/ui/toast-store';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { NEEDS_YOU_KEY, TAKEN_CARE_OF_KEY } from '@/components/takenCareOf/keys';
import { planChangePath } from './planChange';

/** The words the app holds (contract, section 10). */
const DID_NOT_SEND = 'That didn’t send. Try again.';
const MAYBE_SENT = 'We don’t know yet if that was sent. Try again: it can’t arrive twice.';
const MOST_LETTERS = 2000;

/** `requestId`: which table fell through. */
export interface Tell { planId: string; about: planMessages.TellAbout; requestId?: string }
export const tellAbout = (about: string | null | undefined): planMessages.TellAbout => (about === 'table' ? 'table' : 'weather');

const statusOf = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode;
const messageOf = (error: unknown) => (error as { message?: string } | null)?.message;

/** What a closed sheet still knows: the host's own words, and a message that may or may not have arrived. */
interface Draft { words: string | null; unsure: Message | null }
interface Message { text: string; roomId: string; id: string }

/** The sheet for `tell`; null: closed. `onSent`: the group has been told. */
export default function TellGroup({ tell, onClose, onSent }: { tell: Tell | null; onClose: () => void; onSent?: () => void }) {
  // By plan and subject, so one plan's words, or its unsettled message, never end up with another's.
  const [drafts] = useState(() => new Map<string, Draft>());
  // Every opening reads the sheet afresh: a message's id is good for one message only.
  const [opening, setOpening] = useState<{ tell: Tell | null; number: number }>({ tell: null, number: 0 });
  if (opening.tell !== tell) setOpening({ tell, number: opening.number + 1 });
  if (!tell || opening.tell !== tell) return null;
  return <OneTell key={opening.number} opening={opening.number} tell={tell} drafts={drafts} name={`${tell.planId}:${tell.about}:${tell.requestId ?? ''}`} onClose={onClose} onSent={onSent} />;
}

function OneTell({ tell, opening, drafts, name, onClose, onSent }: { tell: Tell; opening: number; drafts: Map<string, Draft>; name: string; onClose: () => void; onSent?: () => void }) {
  const client = useQueryClient();
  const { isOnline } = useOnlineStatus();
  const read = useQuery({
    queryKey: ['plans', 'tell', tell.planId, tell.about, tell.requestId ?? null, opening],
    queryFn: () => planMessages.getPlanTell(tell.planId, tell.about, tell.requestId),
    staleTime: Infinity,
    // Never read again under the host's fingers: the words and the message's id belong together.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    retry: 1,
  });
  const kept = drafts.get(name);
  /** The host's own words, once they have changed them. */
  const [words, setWords] = useState<string | null>(kept?.words ?? null);
  const [edits, setEditing] = useState(!!kept && kept.words !== null && !kept.unsure);
  const [sending, setSending] = useState(false);
  /** Not known whether it arrived: the same words with the same id again, so it can never arrive twice or as two. */
  const [unsure, setUnsure] = useState<Message | null>(kept?.unsure ?? null);
  const [problem, setProblem] = useState<string | null>(kept?.unsure ? MAYBE_SENT : null);
  const [sent, setSent] = useState<{ title: string; line: string } | null>(null);
  const isOpen = useRef(true);
  useEffect(() => { isOpen.current = true; return () => { isOpen.current = false; }; }, []);
  const keep = (draft: Draft) => { if (draft.words === null && !draft.unsure) drafts.delete(name); else drafts.set(name, draft); };

  const page = read.data;
  const send = page?.actions.find((action) => action.kind === 'plan_tell' && action.room_id && action.client_message_id);
  // The one nobody could tell about has arrived: they were told, and the next message has a number of its own.
  const arrived = !!unsure && !sending && !!page?.told && !!send && send.client_message_id !== unsure.id;
  useEffect(() => { if (!arrived) return; setUnsure(null); setWords(null); setProblem(null); drafts.delete(name); }, [arrived, drafts, name]);
  const change = page?.actions.find((action) => action.kind === 'plan_change');
  const text = unsure?.text ?? words ?? page?.text ?? '';
  // With no forecast to speak of there are no words to start from: they are the host's from the first letter.
  const editing = edits || (!!page && !page.text && !unsure);

  const go = async () => {
    if (!page || !send || sending) return;
    const message = unsure ?? { text: text.trim(), roomId: send.room_id as string, id: send.client_message_id as string };
    setSending(true);
    setProblem(null);
    // From here on it may have arrived, also for a sheet that is closed and opened again meanwhile.
    keep({ words, unsure: message });
    try {
      await chat.sendMessage({ roomId: message.roomId, messageText: message.text, messageType: 'text', clientMessageId: message.id });
      keep({ words: null, unsure: null });
      const people = page.goes_to?.count ?? 0;
      const title = `Sent to ${people} ${people === 1 ? 'person' : 'people'}`;
      setUnsure(null);
      setSent({ title, line: [page.goes_to?.names, page.not_reached?.line].filter(Boolean).join('. ').replace(/\.\. /, '. ') });
      if (!isOpen.current) toast.success(title);
      void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY });
      void client.invalidateQueries({ queryKey: TAKEN_CARE_OF_KEY });
      onSent?.();
    } catch (error) {
      const status = statusOf(error);
      const refused = !!status && status >= 400 && status < 500 && status !== 408;
      const why = refused ? messageOf(error) || DID_NOT_SEND : MAYBE_SENT;
      setUnsure(refused ? null : message);
      keep({ words, unsure: refused ? null : message });
      setProblem(why);
      if (!refused) setEditing(false);
      if (!isOpen.current) toast.error(why);
    } finally {
      setSending(false);
    }
  };

  const view = (): Opened => {
    if (sent) return { kind: 'sent', view: { ...sent, close: { label: 'Close', onPress: onClose } } };
    if (!page) {
      if (read.isError) {
        // Over, canceled, or not theirs any more: said, with nothing to try.
        const over = statusOf(read.error) === 409 || statusOf(read.error) === 404;
        return { kind: 'decision', view: over
          ? { look: LOOKS.people, title: 'There is no one to tell now', line: messageOf(read.error), yes: { label: 'Close', plain: true, onPress: onClose } }
          : { look: LOOKS.people, title: 'Couldn’t load the message', line: 'It may be your connection, or it may be us. No one has been told.', yes: { label: 'Try again', working: read.isFetching ? 'Trying…' : undefined, onPress: () => { void read.refetch(); } }, others: [{ label: 'Not now', onPress: onClose }] } };
      }
      return { kind: 'other', name: 'loading', body: (heading) => <Loading headingId={heading} /> };
    }
    const facts: Fact[] = [];
    if (page.goes_to && send) facts.push({ icon: MessageCircle, title: page.goes_to.line, line: page.goes_to.names ?? undefined });
    if (page.not_reached) facts.push({ icon: UserX, title: page.not_reached.line, quiet: true });
    if (page.better_time) facts.push({ icon: Sun, title: page.better_time.line });
    const others: DecisionButton[] = [];
    if (send && !editing && !unsure) others.push({ label: 'Edit the message', disabled: sending, onPress: () => { setWords(text); setEditing(true); keep({ words: text, unsure: null }); } });
    // Not while they are writing: leaving would lose their words.
    if (change && !editing) others.push({ label: change.label, href: planChangePath(change, tell.planId), disabled: sending });
    const decision: DecisionView = {
      look: tell.about === 'table' ? LOOKS.peopleWaiting : LOOKS.people,
      before: page.told?.line,
      title: page.title,
      line: page.line ?? undefined,
      facts,
      others: others.length ? others : [{ label: 'Close', onPress: onClose }],
      // Once it may have arrived, "no one is told" may not be true any more.
      nothing: unsure || sending ? undefined : page.nothing_line ?? undefined,
    };
    // Nobody is in yet: there is nothing to send, and the server says so.
    if (!send) return { kind: 'decision', view: { ...decision, facts: [{ icon: UserX, title: page.goes_to?.line ?? 'Nobody is in yet, so there is no one to tell.' }, ...facts], nothing: undefined } };
    return { kind: 'decision', view: {
      ...decision,
      words: text,
      onWords: editing ? (next) => { setWords(next); setProblem(null); keep({ words: next, unsure: null }); } : undefined,
      wordsMax: MOST_LETTERS,
      warning: !isOnline ? 'You’re offline. Nothing is sent, now or later, until you press the button again.' : problem ?? undefined,
      yes: { label: send.label, disabled: !isOnline || !text.trim(), working: sending ? 'Sending…' : undefined, onPress: () => { void go(); } },
    } };
  };
  return <DecisionSheet opened={view()} onClose={onClose} />;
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
