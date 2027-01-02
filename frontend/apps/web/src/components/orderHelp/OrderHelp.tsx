'use client';

// "Something was wrong" on an order (docs/product/autopilot-v2/14-ordering-contract.md, section 7): the exact words before
// they go, asking for the money back or only telling the shop, and how it stands. The money is the server's to read:
// "Refund requested" until Stripe has confirmed it, and only then "is coming back".

import { useEffect, useRef, useState } from 'react';
import { Clock, CreditCard, Info, Mail, Store } from 'lucide-react';
import { storefrontOrders, support } from '@pantopus/api';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { ActionButton, Facts } from '@/components/decision/Decision';
import type { Opened } from '@/components/decision/WithDecision';
import type { DecisionButton, DecisionView } from '@/components/decision/types';
import { LOOKS } from '@/components/dayHelp/looks';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { clockTime } from '@/components/storefront/storeWords';
import { SOFT_BUTTON, Tile } from '@/components/takenCareOf/parts';
import { useSettling } from '@/components/takenCareOf/useSettling';
import MissingSheet from './MissingSheet';

/** The words the app holds (contract, section 13). */
const DID_NOT_SEND = 'That didn’t send. Try again.';
const UNSURE = 'We couldn’t tell if that went through.';
const OWN_WORDS = 200;
const CHOOSING = new Set(['can_ask', 'support', 'tell_only']);
const MONEY = new Set(['coming_back', 'part_back', 'on_gift_card']);
const HEADING = 'order-help';
const OPEN = 'order-help-open';

const statusOf = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode;
const isRefusal = (error: unknown) => { const status = statusOf(error); return !!status && status >= 400 && status < 500 && status !== 408; };
const wordsIn = (error: unknown) => (isRefusal(error) && (error as { message?: string } | null)?.message) || null;
const codeOf = (error: unknown) => (error as { data?: { code?: string } } | null)?.data?.code;
const orderIn = (error: unknown) => (error as { data?: { order?: BuyerOrder } } | null)?.data?.order;

type Step = { at: 'why' } | { at: 'words'; reason: string } | { at: 'items'; reason: string } | { at: 'team'; back: Step | null; /** What it is about, where that isn't the order as a whole. */ about?: string } | { at: 'done'; title: string; line: string };

/** What was missing can be chosen from its items now. */
export const reportsItems = (order: BuyerOrder) => (order.help && CHOOSING.has(order.help.state) ? order.help.reasons.find((reason) => reason.choose_items) : undefined);

export default function OrderHelp({ order, onOrder, onAgain, reporting = 0, asking = 0, writing = null }: { order: BuyerOrder; onOrder: (order: BuyerOrder) => void; onAgain: () => Promise<BuyerOrder | undefined>; /** Counts the taps on "Report something missing" elsewhere on the page. */ reporting?: number; /** Counts the taps on "It didn’t arrive". */ asking?: number; /** A letter to Pantopus from elsewhere on the page: each tap is a new one. */ writing?: { about?: string } | null }) {
  const { isOnline } = useOnlineStatus();
  const { help } = order;
  const shop = order.business.name;
  const [step, setStep] = useState<Step | null>(null);
  /** Their own words for each choice that has a field, kept while they look at another. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [letter, setLetter] = useState('');
  /** Its answer was lost: another try can reach Pantopus twice, and says so. */
  const [maybeSent, setMaybeSent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const acted = useRef(false);
  const mine = useRef(false);
  const state = help?.state ?? '';
  const settling = useSettling(state, acted);
  const before = useRef(state);
  useEffect(() => {
    if (before.current === state) return;
    before.current = state;
    // Answered, or on its way back, while the choices were open: they don't come back by themselves.
    if (!CHOOSING.has(state)) setStep((now) => (now?.at === 'why' || now?.at === 'words' || now?.at === 'items' ? null : now));
    if (mine.current) setTimeout(() => (document.getElementById(HEADING) ?? document.getElementById(OPEN))?.focus({ preventScroll: true }), 60);
    mine.current = false;
  }, [state]);
  useEffect(() => {
    const reason = reporting ? reportsItems(order) : undefined;
    if (reason) { setProblem(null); setStep({ at: 'items', reason: reason.key }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reporting]);
  useEffect(() => {
    if (asking && order.help && CHOOSING.has(order.help.state) && order.help.reasons.length) { setProblem(null); setStep({ at: 'why' }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking]);
  useEffect(() => { if (writing) { setProblem(null); setStep({ at: 'team', back: null, about: writing.about }); } }, [writing]);
  if (!help) return null;

  const can = (kind: string) => help.actions.find((action) => action.kind === kind);
  const letterTo = can('write_to_pantopus');
  // The thing itself, then the question once.
  const [one, ...more] = order.items;
  const thing = !one ? `Order ${order.order_number}` : `${one.name}${more.length ? ` and ${more.length} more` : ''}`;
  const pickedUp = order.status === 'completed' && order.pickup_proof !== 'unconfirmed' ? clockTime(order.completed_at) : null;
  const about = (step?.at === 'team' && step.about) || letterTo?.about || `Order ${order.order_number}`;
  const close = () => { setStep(null); setProblem(null); };
  /** One tap on the order. A lost answer isn't a no: the order as it is now says whether it went through. */
  const run = async (name: string, act: () => Promise<{ order: BuyerOrder }>, went: (order: BuyerOrder) => boolean): Promise<BuyerOrder | null> => {
    if (busy || !isOnline) return null;
    acted.current = true;
    mine.current = true;
    setBusy(name);
    setProblem(null);
    try {
      const { order: now } = await act();
      onOrder(now);
      return now;
    } catch (error) {
      const clear = isRefusal(error) && statusOf(error) !== 409;
      const now = orderIn(error) ?? (clear ? undefined : await onAgain().catch(() => undefined));
      if (now) onOrder(now);
      // Another one is there already: this one, with other words or items, wasn't taken. The very same is answered as the first was.
      if (now && codeOf(error) !== 'ALREADY_ASKED' && went(now)) return now;
      mine.current = false;
      setProblem(wordsIn(error) ?? (now ? DID_NOT_SEND : UNSURE));
      return null;
    } finally {
      setBusy(null);
    }
  };
  const send = async (reason: string, words: string, ask: boolean, items?: { id: string; quantity: number }[]) => {
    const now = await run(ask ? 'ask' : 'tell', () => storefrontOrders.askOrderHelp(order.id, { reason, words: words || null, ...(items ? { items } : {}), ask }), (after) => (ask ? !CHOOSING.has(after.help?.state ?? 'can_ask') : !!after.help?.told_line));
    if (!now) {
      // The day is over in which it could be chosen: what they chose goes on in words, for them to send.
      const later = items && (await onAgain().catch(() => undefined));
      if (later && CHOOSING.has(later.help?.state ?? '') && !reportsItems(later)) {
        const chosen = items.map(({ id, quantity }) => `${quantity} × ${order.items.find((line) => line.id === id)?.name}`).join(', ');
        setTyped((was) => ({ ...was, [reason]: [`${chosen}.`, words].filter(Boolean).join(' ').slice(0, OWN_WORDS) }));
        setStep((now) => (now?.at === 'items' ? { at: 'words', reason } : now));
      }
      return;
    }
    // Asked: the page itself says how it stands. Told: that is all there is to it.
    if (ask) { close(); setTyped({}); } else setStep({ at: 'done', title: now.help?.told_line ?? `${shop} has your note`, line: 'Nothing else was asked.' });
  };
  const write = async () => {
    if (busy || !isOnline || !letter.trim()) return;
    setBusy('team');
    setProblem(null);
    try {
      await support.sendFeedback(`${about}, ${shop}: ${letter.trim()}`, 'problem');
      setLetter('');
      setMaybeSent(false);
      setStep({ at: 'done', title: 'Sent to Pantopus', line: 'The answer comes by email.' });
    } catch (error) {
      if (!isRefusal(error)) setMaybeSent(true);
      setProblem(wordsIn(error) ?? `${UNSURE} Sending it again may send it twice.`);
    } finally {
      setBusy(null);
    }
  };
  const toTeam = (back: Step | null) => { setProblem(null); setStep({ at: 'team', back }); };

  const offline = 'You’re offline. Nothing is sent, now or later, until you press the button again.';
  const back = (to: Step | null): DecisionButton => ({ label: to ? 'Back' : 'Close', disabled: busy !== null, onPress: () => { setProblem(null); setStep(to); } });
  const opened = (): Opened => {
    if (!step) return null;
    if (step.at === 'done') return { kind: 'sent', view: { title: step.title, line: step.line, close: { label: 'Close', onPress: close } } };
    if (step.at === 'team') return { kind: 'decision', view: {
      look: { icon: Mail, tile: LOOKS.money.tile }, title: 'Write to Pantopus', line: `${about}, ${shop}`,
      words: letter, wordsLabel: 'What happened?', onWords: (next) => { setLetter(next); if (!maybeSent) setProblem(null); }, wordsMax: 3800,
      facts: [{ icon: Mail, title: 'Goes to the Pantopus team, with the order number', line: 'They answer by email.' }],
      warning: isOnline ? problem ?? undefined : offline,
      yes: { label: maybeSent ? 'Send again' : 'Send', disabled: !isOnline || !letter.trim(), working: busy === 'team' ? 'Sending…' : undefined, onPress: () => { void write(); } }, others: [back(step.back)],
    } };
    // It was answered, or the money is on its way, while the sheet was open.
    if (!CHOOSING.has(help.state)) return null;
    // It has a sheet of its own.
    if (step.at === 'items') return null;
    if (step.at === 'why') return { kind: 'decision', view: {
      look: LOOKS.money, title: thing, line: [pickedUp ? `${((order.delivery || order.shipping) && order.status_text) || 'Picked up'} at ${pickedUp}` : `${shop}, order ${order.order_number}`, order.total_text].join(' · '),
      steps: { title: 'Was something wrong?', list: help.reasons.map(({ key, label, choose_items: byItem }) => ({ label, onPress: () => setStep({ at: byItem ? 'items' : 'words', reason: key }) })) },
      others: [...(letterTo ? [{ label: letterTo.label, disabled: busy !== null, onPress: () => toTeam(step) }] : []), back(null)],
    } };
    const reason = help.reasons.find(({ key }) => key === step.reason);
    if (!reason) return null;
    const theirs = reason.words === null || reason.key === 'other';
    const field = theirs ? { label: 'What was wrong?', required: true } : reason.question ? { label: reason.question, required: false } : null;
    const own = typed[reason.key] ?? '';
    // A field beside a sentence sends only what was typed: the server puts the two together, and both are on the screen.
    const words = field ? own : reason.words ?? '';
    const empty = field ? !!field.required && !own.trim() : !words.trim();
    const whole = theirs || !field ? null : own.trim() ? [reason.words, reason.answer_starts, own.trim()].filter(Boolean).join(' ') : reason.words;
    const [asking, telling] = [can('ask_refund'), can('tell_shop')];
    const asks = asking && help.ask;
    const tell: DecisionButton | null = telling ? { label: telling.label, disabled: !isOnline || empty || busy === 'ask', working: busy === 'tell' ? 'Sending…' : undefined, onPress: () => { void send(reason.key, words.trim(), false); } } : null;
    if (!asks && !tell) return null;
    const view: DecisionView = {
      look: LOOKS.money, title: asks ? asks.title : reason.label, line: (asks ? asks.line : help.line) ?? undefined,
      words, wordsLabel: field?.label, onWords: field ? (next) => { setTyped((was) => ({ ...was, [reason.key]: next })); setProblem(null); } : undefined, wordsMax: OWN_WORDS,
      facts: [...(whole ? [{ icon: Mail, title: `They read: “${whole}”` }] : []), ...(asks ? [{ icon: Store, title: asks.seen_by, line: asks.after }] : [{ icon: Store, title: `Only ${shop} sees this` }]), ...(help.told_line ? [{ icon: Info, title: help.told_line }] : [])],
      warning: isOnline ? problem ?? undefined : offline,
      yes: asks ? { label: asking.label, disabled: !isOnline || empty || busy === 'tell', working: busy === 'ask' ? 'Sending…' : undefined, onPress: () => { void send(reason.key, words.trim(), true); } } : tell!,
      others: [...(asks && tell ? [tell] : []), back({ at: 'why' })],
      nothing: asks ? 'If you do nothing, nothing is asked.' : undefined,
    };
    return { kind: 'decision', view };
  };

  const buttons: DecisionButton[] = help.actions.flatMap((action): DecisionButton[] => {
    if (action.kind === 'take_back_refund') return [{ label: action.label, disabled: !isOnline || busy !== null, working: busy === 'back' ? 'Saving…' : undefined, onPress: () => { void run('back', () => storefrontOrders.takeBackOrderHelp(order.id), (after) => after.help?.state !== 'asked'); } }];
    if (action.kind === 'write_to_pantopus') return [{ label: action.label, disabled: busy !== null, onPress: () => toTeam(null) }];
    return [];
  });
  return (
    <div {...settling} data-testid={`orderHelp.${help.state}`}>
      {CHOOSING.has(help.state) ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* Nothing left to send to the shop: what is left is shown as it is. */}
          {help.reasons.length ? <button type="button" id={OPEN} onClick={() => setStep({ at: 'why' })} className={SOFT_BUTTON} data-testid="orderHelp.open">Something was wrong</button>
            : buttons.map((button) => <ActionButton key={button.label} button={button} look={SOFT_BUTTON} />)}
          {/* Beside "Send something back" it says which of the two is meant. */}
          {help.told_line || (help.reasons.length && order.returns?.actions.some(({ kind }) => kind === 'start_return')) ? <p className="text-sm text-app-text-secondary">{help.told_line || 'Broken, missing or not what you ordered.'}</p> : null}
        </div>
      ) : (
        <section aria-labelledby={HEADING} className="rounded-2xl border border-app-border bg-app-surface p-5">
          <div className="flex items-start gap-3.5" role="status">
            <Tile look={MONEY.has(help.state) ? LOOKS.money : LOOKS.moneyTrouble} large />
            <div className="min-w-0"><h2 id={HEADING} tabIndex={-1} className="break-words text-[19px] font-bold leading-6 text-app-text outline-none">{help.title}</h2>
              {help.line ? <p className="mt-0.5 break-words text-[15px] leading-6 text-app-text-secondary">{help.line}</p> : null}</div>
          </div>
          {help.facts.length ? <div className="mt-4"><Facts facts={help.facts.map((title, i) => ({ icon: MONEY.has(help.state) && i === 0 ? CreditCard : help.state === 'asked' ? Clock : Info, title, quiet: true }))} /></div> : null}
          {problem && !step ? <p role="alert" className="mt-3 text-[15px] font-semibold text-app-text">{problem}</p> : null}
          {buttons.length ? <div className="mt-4 flex flex-wrap gap-2.5">{buttons.map((button) => <ActionButton key={button.label} button={button} look={SOFT_BUTTON} className="flex-1 basis-40" />)}</div> : null}
        </section>
      )}
      {step?.at === 'items' && CHOOSING.has(help.state) && (
        <MissingSheet order={order} busy={busy} problem={problem} offline={isOnline ? null : offline} words={typed[step.reason] ?? ''}
          onWords={(next) => { setTyped((was) => ({ ...was, [step.reason]: next })); setProblem(null); }} onSend={(items, ask) => { void send(step.reason, (typed[step.reason] ?? '').trim(), ask, items); }} onClose={close} />
      )}
      <DecisionSheet opened={opened()} onClose={() => { if (!busy) close(); }} />
    </div>
  );
}
