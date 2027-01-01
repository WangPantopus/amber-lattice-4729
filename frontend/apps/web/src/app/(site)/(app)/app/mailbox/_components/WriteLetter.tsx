'use client';

// "Write a letter": who to (a person, by name), what it says, send. The way the phones' letters and the cards go: to the
// person, with no address to choose. Mail for one of your own homes keeps its form (ComposeMailModal), one link away.

import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RecipientSearchResult } from '@pantopus/api';
import { mailbox, mailCompose } from '@pantopus/api';
import Link from 'next/link';
import type { LetterChatDraft } from '@pantopus/types';
import { chosenUsername } from '@pantopus/utils';
import ModalShell from '@/components/ui/ModalShell';
import { confirmStore } from '@/components/ui/confirm-store';
import { searchCardRecipients } from '@/lib/mailbox-api';
import { extractApiError } from '@/lib/auth-utils';

type Person = Pick<RecipientSearchResult, 'userId' | 'name' | 'username' | 'homeAddress'>;
const FIELD = 'w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary-400/40';

export default function WriteLetter({ letter, hasHome, onClose, onSent, onForHome }: {
  letter: LetterChatDraft | null;
  /** They added a home, verified or not. */
  hasHome: boolean;
  onClose: () => void;
  onSent: (name: string) => void;
  /** Opens the form for mail to one of your own homes; null for somebody without one. */
  onForHome: (() => void) | null;
}) {
  const id = useId();
  const [to, setTo] = useState<Person | null>(letter ? { userId: letter.recipient.userId, name: letter.recipient.name, username: letter.recipient.username } : null);
  const [words, setWords] = useState('');
  const [asked, setAsked] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState(letter?.body ?? '');
  const [problem, setProblem] = useState<{ field: 'to' | 'body' | null; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const asking = useRef(false);
  useEffect(() => { const timer = setTimeout(() => setAsked(words.trim()), 250); return () => clearTimeout(timer); }, [words]);
  const found = useQuery({ queryKey: ['letter-people', asked], queryFn: () => searchCardRecipients(asked), enabled: !to && asked.length >= 2, staleTime: 30_000 });
  // The send refuses somebody without a verified home: said here, before a letter is written.
  const sender = useQuery({ queryKey: ['letter-sender'], queryFn: () => mailCompose.getLetterSender(), retry: false, staleTime: 60_000 });
  const refused = sender.data?.can_send === false;
  const first = to?.name.trim().split(/\s+/)[0];

  const close = async () => {
    if (sending || asking.current) return;
    if (body.trim() || subject.trim()) {
      asking.current = true;
      const yes = await confirmStore.open({ title: 'Discard this letter?', description: 'What you wrote won’t be saved.', confirmLabel: 'Discard', cancelLabel: 'Keep writing', variant: 'destructive' });
      asking.current = false;
      if (!yes) return;
    }
    onClose();
  };

  const send = async () => {
    if (sending || refused) return;
    if (!to) { setProblem({ field: 'to', text: 'Choose who it’s for.' }); document.getElementById(`${id}-to`)?.focus(); return; }
    const content = body.trim();
    if (!content) { setProblem({ field: 'body', text: 'Write something first.' }); document.getElementById(`${id}-body`)?.focus(); return; }
    const title = subject.trim() || undefined;
    setProblem(null); setSending(true);
    try {
      await mailbox.sendMail({
        recipient: { mode: 'user', userId: to.userId },
        envelope: { type: 'letter', subject: title },
        object: { format: 'mailjson_v1', mimeType: 'application/json', title, content, payload: {} },
        tracking: { source: letter ? 'mailbox_compose_assistant_letter_web' : 'mailbox_write_letter_web' },
      } as Parameters<typeof mailbox.sendMail>[0]);
      onSent(to.name);
      onClose();
    } catch (error) {
      setProblem({ field: null, text: extractApiError(error, 'Your letter wasn’t sent. Try again.') });
      setSending(false);
    }
  };

  return (
    <ModalShell open title="Write a letter" onClose={() => void close()} onCancel={() => void close()} cancelLabel="Cancel"
      submitLabel={first ? `Send to ${first}` : 'Send'} submitting={sending} submitDisabled={refused} onSubmit={() => void send()}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {refused && (
          <div role="status" className="rounded-xl border border-app-border bg-app-surface-sunken px-4 py-3 text-sm text-app-text" data-testid="letter-needs-home">
            <p>A letter goes out from a verified home, and {hasHome ? 'yours isn’t verified yet' : 'you haven’t added yours yet'}.</p>
            <Link href={hasHome ? '/app/place?verify=1' : '/app/homes/new'} onClick={onClose} className="mt-1 inline-block font-semibold underline">{hasHome ? 'Verify your home' : 'Add your home'}</Link>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-to`} className="mb-1 block text-sm font-medium text-app-text">To</label>
          {to ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-app-border px-3 py-2">
              <span className="min-w-0"><span className="block truncate text-sm font-semibold text-app-text">{to.name}</span>
                {chosenUsername(to.username) && <span className="block truncate text-xs text-app-text-secondary">@{chosenUsername(to.username)}</span>}</span>
              <button type="button" disabled={sending} onClick={() => { setTo(null); setWords(''); }} className="shrink-0 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">Change</button>
            </div>
          ) : (
            <>
              <input id={`${id}-to`} type="text" autoFocus autoComplete="off" autoCorrect="off" value={words} placeholder="Name or username" className={FIELD}
                aria-invalid={problem?.field === 'to'} onChange={(event) => { setWords(event.target.value); setProblem(null); }} />
              {asked.length >= 2 && (
                <ul aria-label="People" className="mt-1 max-h-56 divide-y divide-app-border-subtle overflow-auto rounded-lg border border-app-border">
                  {found.isPending ? <li role="status" className="px-3 py-2 text-sm text-app-text-secondary">Searching…</li>
                    : found.isError ? <li className="px-3 py-2 text-sm text-app-text-secondary">We couldn’t search. <button type="button" onClick={() => void found.refetch()} className="font-semibold underline">Try again</button></li>
                      : found.data.length === 0 ? <li className="px-3 py-2 text-sm text-app-text-secondary">No one by that name. Check the spelling, or try their username.</li>
                        : found.data.map((person) => (
                          <li key={person.userId}><button type="button" onClick={() => { setTo(person); setProblem(null); }} className="block w-full px-3 py-2 text-left hover:bg-app-hover">
                            <span className="block text-sm font-medium text-app-text">{person.name}</span>
                            <span className="block text-xs text-app-text-secondary">{[chosenUsername(person.username) && `@${chosenUsername(person.username)}`, person.homeAddress].filter(Boolean).join(' · ')}</span>
                          </button></li>))}
                </ul>
              )}
            </>
          )}
          {problem?.field === 'to' && <p role="alert" className="mt-1 text-sm text-red-600">{problem.text}</p>}
        </div>
        <div>
          <label htmlFor={`${id}-subject`} className="mb-1 block text-sm font-medium text-app-text">What it’s about <span className="font-normal text-app-text-secondary">(optional)</span></label>
          <input id={`${id}-subject`} type="text" maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} className={FIELD} />
        </div>
        <div>
          <label htmlFor={`${id}-body`} className="mb-1 block text-sm font-medium text-app-text">Your letter</label>
          <textarea id={`${id}-body`} rows={9} value={body} aria-invalid={problem?.field === 'body'} onChange={(event) => { setBody(event.target.value); setProblem(null); }} className={`${FIELD} resize-y leading-6`} />
          {problem?.field === 'body' && <p role="alert" className="mt-1 text-sm text-red-600">{problem.text}</p>}
          <p className="mt-1 text-xs text-app-text-secondary">It comes to {first ? `${first}’s` : 'their'} Mail with the next morning’s delivery, sealed. Nobody else can open it.</p>
        </div>
        {problem && problem.field === null && <p role="alert" className="text-sm text-red-600">{problem.text}</p>}
        {onForHome && !letter && <button type="button" disabled={sending} onClick={onForHome} className="text-sm text-app-text-secondary underline">Send something to one of my homes instead</button>}
      </form>
    </ModalShell>
  );
}
