'use client';

// What a private thing says about itself, and what it doesn't (drawings 43 and 44B; contract 08, section 6), on the page it has today. Its owner
// reads "Someone wants to know", never how many; whoever asks is told that nobody learns who asked. A correction says what it ends before it is saved.

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { dispatchKeys } from '@/lib/dispatch';
import { factValue, factsOf, itemDraft, type ItemDraft } from '../items/draft';
import FactFields from '../items/FactFields';
import { useFactList } from '../items/useItems';
import { Choice, InfoCard, Note, SheetButtons } from '../parts';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import OwnerQuestions from './OwnerQuestions';
import { PRIVATE_KEY, usePrivateItem } from './usePrivate';

const CARD = 'rounded-xl border border-app-border bg-app-surface p-4';
const TITLE = 'text-[15px] font-bold text-app-text outline-none';
const ASKED = 'Asked. You’ll hear when the owner answers.';
const MOST = 6;

/** Everything about this thing is read again: its facts, its questions, and its page, whose offers may have ended. */
export function usePrivateChanged(id: string) {
  const client = useQueryClient();
  return async () => {
    needsYouChanged(client);
    await Promise.all([client.invalidateQueries({ queryKey: PRIVATE_KEY }), client.invalidateQueries({ queryKey: dispatchKeys.one(id) })]);
  };
}

function Facts({ block, own }: { block: privateItems.PrivateBlock; own: boolean }) {
  if (!block.facts.length) return null;
  return (
    <section aria-labelledby="private-facts" className={CARD} data-testid="private.facts">
      <h3 id="private-facts" className={TITLE}>{own ? 'What you confirmed' : 'About this item'}</h3>
      <ul className="mt-2 space-y-1.5">{block.facts.map((fact) => <li key={fact.key} className="flex items-start gap-2 text-[15px] leading-6 text-app-text"><Check aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-app-success" strokeWidth={2.5} /><span className="min-w-0 break-words">{fact.text}</span></li>)}</ul>
      {block.facts_note ? <p className="mt-2 text-[14px] leading-5 text-app-text-secondary">{block.facts_note}</p> : null}
    </section>
  );
}

function AskOwner({ id, block, onChanged }: { id: string; block: privateItems.PrivateBlock; onChanged: () => Promise<unknown> }) {
  const offline = !useOnlineStatus().isOnline;
  const [ticked, setTicked] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { setTicked((now) => now.filter((key) => block.missing.some((one) => one.key === key && !one.asked))); }, [block.missing]);
  if (!block.missing.length || !(block.can_ask || block.missing.some((one) => one.asked))) return null;
  const ask = async () => {
    if (!ticked.length || working) return;
    setWorking(true); setProblem(null);
    try {
      const { answers } = await privateItems.askOwner(id, ticked);
      toast.success(answers.length === 1 ? answers[0].line : ASKED);
      setTicked([]);
    } catch (error) {
      setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally {
      await onChanged();
      setWorking(false);
      requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) title.current?.focus({ preventScroll: true }); });
    }
  };
  return (
    <section aria-labelledby="private-ask" className={CARD} data-testid="private.ask">
      <h3 id="private-ask" ref={title} tabIndex={-1} className={TITLE}>What it doesn’t say</h3>
      <ul className="mt-2 space-y-2">
        {block.missing.map((one) => (!one.asked
          ? <li key={one.key}><Choice on={ticked.includes(one.key)} disabled={!block.can_ask || (!ticked.includes(one.key) && ticked.length >= MOST)} title={one.question} onChange={(on) => setTicked(on ? [...ticked, one.key] : ticked.filter((key) => key !== one.key))} testId={`private.ask.${one.key}`} /></li>
          : (
            <li key={one.key} className="rounded-xl border border-app-border px-3.5 py-2.5" data-testid={`private.asked.${one.key}`} data-state={one.asked}>
              <p className="break-words text-[15px] leading-5 text-app-text">{one.question}</p>
              <p className={`mt-0.5 break-words text-[15px] leading-5 ${one.asked === 'answered' ? 'font-semibold text-app-text' : 'text-app-text-secondary'}`}>{one.asked === 'asked' ? ASKED : one.heard}</p>
              {one.asked === 'answered' ? <p className="text-[14px] leading-5 text-app-text-secondary">The owner told only you this.</p> : null}
            </li>
          )))}
      </ul>
      <div className="mt-3 space-y-2.5">
        {problem ? <InfoCard tone="warn" title={problem} status testId="private.ask.problem" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {block.can_ask && block.missing.some((one) => !one.asked) ? <><button type="button" onClick={() => { void ask(); }} disabled={!ticked.length || working || offline} className={`w-full ${FILLED_BUTTON}`} data-testid="private.ask.send">{working ? 'Sending…' : 'Ask the owner'}</button><Note>They read the question, never who asked.</Note></> : null}
      </div>
    </section>
  );
}

/** The owner's facts to change, as on the form. */
function ChangeFacts({ id, headingId, block, category, onDone, onClose }: { id: string; headingId: string; block: privateItems.PrivateBlock; category: string; onDone: () => Promise<unknown>; onClose: () => void }) {
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState<ItemDraft>(() => ({ ...itemDraft(null), kind: block.kind, answers: itemDraft({ facts: block.facts } as unknown as Parameters<typeof itemDraft>[0]).answers }));
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const read = useFactList({ category, kind: draft.kind, text: '', enabled: true });
  const list = read.data ?? null;
  const facts = factsOf(draft, list, { facts: block.facts } as unknown as Parameters<typeof factsOf>[2]);
  const wrong = (list?.facts ?? []).some((fact) => factValue(fact, draft.answers[fact.key]) === null);
  const same = (key: string, value: unknown) => JSON.stringify(block.facts.find((one) => one.key === key)?.value ?? null) === JSON.stringify(value ?? null);
  const changed = Object.fromEntries(Object.entries(facts?.facts ?? {}).filter(([key, value]) => !same(key, value)));
  /** Something that was confirmed is said differently now, or taken back. */
  const corrects = (!!block.kind && facts?.kind !== block.kind) || Object.keys(changed).some((key) => block.facts.some((one) => one.key === key));
  const save = async () => {
    if (!facts?.kind || working || wrong) return;
    // Which new answer is a drawback only the server knows, so with an offer on it every change asks.
    if (block.ends_line && !(await askFirst({ title: corrects ? 'Save the correction?' : 'Save what you added?', description: block.ends_line, confirmLabel: 'Save', cancelLabel: 'Not now', variant: 'destructive' }))) return;
    setWorking(true); setProblem(null);
    try {
      await privateItems.savePrivateItem(id, { kind: facts.kind, facts: changed });
      toast.success('Saved.');
      await onDone();
      onClose();
    } catch (error) {
      setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
      if (['ITEM_CHANGED', 'PICKUP_BOOKED'].includes(codeOf(error) ?? '')) await onDone();
      setWorking(false);
    }
  };
  return (
    <div className="space-y-4" data-testid="private.change">
      <h2 id={headingId} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Change facts</h2>
      {read.isError && !list ? <InfoCard tone="warn" title={NOT_LOADED} status><button type="button" onClick={() => { void read.refetch(); }} className={TEXT_BUTTON}>Try again</button></InfoCard>
        : <FactFields list={list} draft={draft} onChange={(part) => { setProblem(null); setDraft((now) => ({ ...now, ...part })); }} sees="Only people it fits will see your answer. It stays a private match." />}
      <SheetButtons>
        {block.ends_line ? <InfoCard tone="warn" title={block.ends_line} testId="private.change.ends" /> : null}
        {problem ? <InfoCard tone="warn" title={problem} status testId="private.change.problem" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        <button type="button" onClick={() => { void save(); }} disabled={working || offline || wrong || !facts?.kind || (!Object.keys(changed).length && facts.kind === block.kind)} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="private.change.save">{working ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onClose} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`}>Cancel</button>
      </SheetButtons>
    </div>
  );
}

/** On the thing's page, under its description. Draws nothing without the switch, or while it can't be read. */
export default function PrivateFacts({ id, own, category, changeable }: { id: string; own: boolean; category: string | null; /** Nothing is booked yet. */ changeable: boolean }) {
  const read = usePrivateItem(id);
  const changed = usePrivateChanged(id);
  const [changing, setChanging] = useState(false);
  const block = read.data;
  if (!block) return null;
  const missing = own ? block.missing : [];
  return (
    <>
      {own && changeable ? <OwnerQuestions id={id} onChanged={changed} /> : null}
      <Facts block={block} own={own} />
      {own ? (changeable && category ? (
        <section aria-label="Facts" className={CARD} data-testid="private.own">
          {missing.length ? <><h3 className={TITLE}>What it doesn’t say</h3><ul className="mt-1 list-inside list-disc text-[15px] leading-6 text-app-text-secondary">{missing.map((one) => <li key={one.key}>{one.question}</li>)}</ul></> : null}
          <button type="button" onClick={() => setChanging(true)} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="private.own.change">{block.facts.length ? 'Change facts' : 'Say what you know about it'}</button>
        </section>
      ) : null) : <AskOwner id={id} block={block} onChanged={changed} />}
      <DecisionSheet onClose={() => setChanging(false)} opened={changing && category ? { kind: 'other', name: 'private-facts', body: (headingId) => <ChangeFacts id={id} headingId={headingId} block={block} category={category} onDone={changed} onClose={() => setChanging(false)} /> } : null} />
    </>
  );
}
