'use client';

// A seller's offers on one item, in the server's order (drawings 31, 32B and 36; contract 07, section 8), and one of them whole
// (05B). From 1,024 px the two stand side by side; below that the offer opens on its own page. No list has a yes in it. The
// order, the reasons and what they are left with are the seller's own: none of it is ever kept or sent anywhere.

import { Lock } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { dealItems, listings, type deals } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, FOCUS, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { useDealItems } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import { DEAL_KEY } from '../keys';
import { TalkCard } from '../CompareBids';
import Badge from '../Badge';
import { Caption, FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, centsOf, dollarsOf } from '../parts';
import { Face } from '../TalkView';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import { HandoverCard } from './HandoverPage';
import ItemTermsSheet, { type TermsStart } from './ItemTermsSheet';
import { itemTalkPath, listingPath, offerPath, offersPath } from './paths';
import { SellCard } from './SellSheet';
import { useHandover } from './useHandover';
import YouReceive, { Receives } from './YouReceive';
import { INBOX_KEY, useInbox } from './useItems';
import { useItemTalkStep } from './useItemTalk';
import { rowsOf, TradeRows, TradeWhole } from '@/components/trades/TradeWhole';
import { firstOf as firstOfTrade } from '@/components/trades/words';
import { useListingTrades } from '@/components/trades/useTrades';

const LIVE = ['pending', 'countered'];
const talkName = (state: string) => (['open', 'agreed'].includes(state) ? 'For discussion' : 'Discussion ended');
export const nameOf = (buyer: dealItems.Buyer | null) => buyer?.displayName || 'Someone';
const firstOf = (buyer: dealItems.Buyer | null) => nameOf(buyer).split(' ')[0];
const personOf = (buyer: dealItems.Buyer | null) => ({ photo_url: buyer?.avatarUrl ?? null, initials: nameOf(buyer).split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() });
const priceOf = (offer: dealItems.InboxOffer) => (offer.total_cents ? dollarsOf(offer.total_cents) : 'Free');
/** Where one stands that isn't waiting for an answer. */
/** `unclear`: nobody knows yet whether the card was charged, so it isn't called sold. */
const standing = (offer: dealItems.InboxOffer, unclear = false) => (offer.status === 'countered' ? `You asked for ${dollarsOf(offer.counter_cents ?? 0)}. Waiting for ${firstOf(offer.buyer)}.` : offer.status === 'accepted' ? (offer.accepted_by === 'pantopus' ? 'I accepted this one, as you set it up.' : 'You accepted this one.') : offer.status === 'completed' ? (unclear ? 'Checking payment' : 'Sold to them.') : null);

/** One offer in the list. The one Pantopus would accept has a frame; nothing is chosen for anyone. */
function OfferRow({ listingId, offer, unclear, open, pick, wide, inPlace }: { unclear: boolean; listingId: string; offer: dealItems.InboxOffer; open: boolean; pick: boolean; wide: boolean; inPlace: boolean }) {
  const said = standing(offer, unclear);
  return (
    <Link href={offerPath(listingId, offer.id)} replace={inPlace} aria-current={open ? 'page' : undefined} data-offer={offer.id} data-testid="inbox.offer"
      className={`flex items-start gap-3 rounded-xl border-2 p-3 transition ${open ? 'border-primary-600 bg-primary-50' : pick ? 'border-primary-600 bg-app-surface hover:bg-app-hover' : 'border-app-border bg-app-surface hover:bg-app-hover'} ${FOCUS}`}>
      <Face person={personOf(offer.buyer)} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-5 text-app-text-secondary [overflow-wrap:anywhere]">{nameOf(offer.buyer)}</span>
        <span className="block break-words text-[17px] font-bold leading-6 text-app-text">{offer.title}</span>
        {offer.status === 'countered' && said ? <span className="block text-[15px] font-semibold leading-6 text-app-text">{said}</span> : null}
        <Receives money={offer.money} />
        <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{[offer.line, offer.lead].filter(Boolean).join(' · ').replace('. · ', ' · ')}</span>
        {offer.message ? <span className="mt-0.5 line-clamp-1 text-[14px] leading-5 text-app-text">“{offer.message}”</span> : null}
        {offer.note_line ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-warning" data-testid="inbox.note">{offer.note_line}</span> : null}
        {offer.outdated ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-warning">They have to look at what you corrected first.</span> : null}
        <Badge badge={offer.badge} className="mt-1" />
        {said && !offer.badge && offer.status !== 'countered' ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-text-secondary">{said}</span> : null}
        {offer.talk && wide ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-primary-700">{talkName(offer.talk.state)}: {offer.talk.status_line}</span> : null}
      </span>
    </Link>
  );
}

/** Another price for the whole, as it is today: for an offer that isn't discussed. */
function Counter({ listingId, offer, onDone, onCancel }: { listingId: string; offer: dealItems.InboxOffer; onDone: (words: string | null, asked: number) => Promise<void>; onCancel: () => void }) {
  const [amount, setAmount] = useState('');
  const [working, setWorking] = useState(false);
  const cents = centsOf(amount);
  const delivery = offer.terms?.delivery_cents ?? 0;
  const send = async () => {
    if (!cents || working) return;
    // It goes out at once and can't be taken back: less than they offered is hardly what is meant.
    if (offer.total_cents && cents <= offer.total_cents && !(await askFirst({ title: cents < offer.total_cents ? 'Ask for less than they offered?' : 'Ask for the same price?', description: `${firstOf(offer.buyer)} offered ${dollarsOf(offer.total_cents)}. You would ask for ${dollarsOf(cents)}.`, confirmLabel: `Ask for ${dollarsOf(cents)}`, cancelLabel: 'Change it' }))) return;
    setWorking(true);
    let words: string | null = null;
    try { await listings.counterOffer(listingId, offer.id, { counterAmount: cents / 100 }); toast.success(`Sent. You asked for ${dollarsOf(cents)}.`); } catch (error) { words = isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED; }
    await onDone(words, cents);
    setWorking(false);
  };
  return (
    <form className="space-y-2.5" data-testid="inbox.counter" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <div className={FIELDS}>
        <FieldRow label="Ask for, all in" note={delivery ? `The delivery in it stays ${dollarsOf(delivery)}.` : undefined}>
          {(id) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} autoFocus inputMode="decimal" autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, '').slice(0, 9))} className={`w-28 min-w-0 text-right ${FIELD}`} data-testid="inbox.counterAmount" /></span>}
        </FieldRow>
        <div className="px-3.5 pb-2 empty:hidden"><YouReceive cents={cents} /></div>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button type="submit" disabled={!cents || working} className={`flex-1 basis-40 ${FILLED_BUTTON}`} data-testid="inbox.counterSend">{working ? 'Sending…' : cents ? `Ask for ${dollarsOf(cents)}` : 'Ask for a price'}</button>
        <button type="button" onClick={onCancel} disabled={working} className={`flex-1 basis-32 ${QUIET_BUTTON}`}>Not now</button>
      </div>
    </form>
  );
}

/** One offer with everything it says, what it leaves the seller, and the way on (05B). */
function OfferDetail({ listingId, offer, kept, others, onChanged, onPropose }: { listingId: string; offer: dealItems.InboxOffer; /** The same one as it is kept for its buyer (`deal_reserve`), and how it changes hands. */ kept: dealItems.SeenOffer | null; /** Somebody else is waiting for an answer too. */ others: boolean; onChanged: () => Promise<dealItems.Inbox | null>; /** An offer for discussion, in place of another price. */ onPropose: () => void }) {
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [countering, setCountering] = useState(false);
  const held = useHeld(`${offer.status}:${offer.updated_at}`);
  const name = firstOf(offer.buyer);
  const price = priceOf(offer);
  const accept = offer.controls.find((control) => control.kind === 'offer_accept') ?? null;
  const decline = offer.controls.find((control) => control.kind === 'offer_decline') ?? null;
  const taken = offer.status === 'accepted';
  const { payment } = offer;
  const off = busy !== null || offline || held;

  const act = async (what: string, send: () => Promise<unknown>, said: string, went: (now: dealItems.InboxOffer | null) => boolean) => {
    if (off) return;
    setBusy(what); setProblem(null);
    try {
      await send();
      toast.success(said);
      await onChanged();
    } catch (error) {
      const now = await onChanged();
      if (isRefusal(error)) setProblem(reasonOf(error));
      // Only the answer may have got lost: the list as it is now says what happened.
      else if (now && went(now.offers.find((one) => one.id === offer.id) ?? null)) toast.success(said);
      else setProblem(NOT_CONFIRMED);
    } finally {
      setBusy(null);
    }
  };
  const yes = async () => {
    if (!(await askFirst({ title: offer.total_cents ? `Accept ${name}’s ${price} offer?` : `Give it to ${name}?`, description: [others ? 'Everyone else is told.' : null, offer.total_cents ? `${name} still has to pay.` : `${name} is told that it’s theirs.`].filter(Boolean).join(' '), confirmLabel: offer.total_cents ? `Accept ${price}` : 'Give it to them', cancelLabel: 'Not yet' }))) return;
    await act('accept', () => listings.acceptOffer(listingId, offer.id, { termsKey: offer.terms_key }), others ? 'Accepted. Everyone else is told.' : `Accepted. ${name} is told.`, (now) => ['accepted', 'completed'].includes(now?.status ?? ''));
  };
  const no = async () => {
    if (!(await askFirst({ title: `Pass on ${name}’s offer?`, description: `${name} is told that you passed, not why.`, confirmLabel: 'Pass', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    await act('decline', () => listings.declineOffer(listingId, offer.id), 'Passed.', (now) => !now || !LIVE.includes(now.status));
  };
  /** While their card is held, only the buyer's own yes charges it: they are asked, and nothing else happens. */
  const ask = async () => {
    if (off) return;
    setBusy('finish'); setProblem(null);
    try {
      await listings.completeTransaction(listingId, offer.id);
      toast.success('Done. It’s sold.');
    } catch (error) {
      if (codeOf(error) === 'BUYER_CONFIRMS') toast.info(reasonOf(error)); else setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally { await onChanged(); setBusy(null); }
  };
  /** With nothing paid here it takes their word that they were paid. The hold on a card is released, and nobody is charged. */
  const finish = async (another: boolean) => {
    const sure = await askFirst(another ? { title: 'Were you paid another way?', description: `${payment?.state === 'authorized' ? 'The hold on their card is released, and nobody is charged.' : 'Nothing was paid in Pantopus.'} Mark it done only if ${name} has it and you have your ${price}.`, confirmLabel: 'Yes, mark it done', cancelLabel: 'Not yet' }
      : { title: `Did ${name} get it?`, description: 'This ends the sale.', confirmLabel: 'Mark it done', cancelLabel: 'Not yet' });
    if (sure) await act('finish', () => listings.completeTransaction(listingId, offer.id, { paidAnotherWay: another }), 'Done. It’s sold.', (now) => now?.status === 'completed');
  };
  const cardHeld = payment?.state === 'authorized';
  const unpaid = ['ready', 'retry', 'pending'].includes(payment?.state ?? '');
  const chat = offer.buyer?.id ? `/app/chat/conversation/${encodeURIComponent(offer.buyer.id)}` : null;
  // A correction stops only a card: what is paid by hand is between the two of them.
  const wait = taken && offer.outdated && cardHeld ? 'They have to look at what you corrected first.' : taken && ['processing', 'unavailable'].includes(payment?.state ?? '') ? payment?.line : null;
  const unclear = kept?.reservation?.now?.state === 'checking';
  const said = standing(offer, unclear);
  // With a card held it changes hands on a page of its own, with every button there.
  const handover = kept?.reservation?.now ?? null;
  const reserved = taken && !handover ? kept?.reservation ?? null : null;
  const letGo = async () => {
    if (!(await askFirst({ title: 'Withdraw your acceptance?', description: `It’s on sale again, and ${name} is told.`, confirmLabel: 'Withdraw acceptance', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    await act('letGo', () => dealItems.letGo(listingId, offer.id), `Done. It’s on sale again, and ${name} is told.`, (now) => now?.status !== 'accepted');
  };
  return (
    <article className="space-y-4" data-testid="inbox.detail" data-status={offer.status}>
      <div>
        <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">Review buyer’s offer</p>
        <h2 id="inbox-offer" tabIndex={-1} className="break-words text-[22px] font-bold leading-8 text-app-text outline-none">{offer.title}</h2>
        {offer.status === 'countered' && said ? <p className="text-[16px] font-semibold leading-6 text-app-text" data-testid="inbox.standing">{said}</p> : null}
        <Receives money={offer.money} className="!text-[16px]" />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <Face person={personOf(offer.buyer)} size={36} /><span className="min-w-0 text-[16px] font-semibold text-app-text [overflow-wrap:anywhere]">{nameOf(offer.buyer)}</span>
          {offer.buyer?.handle ? <Link href={`/${encodeURIComponent(offer.buyer.handle)}`} className={TEXT_BUTTON}>View profile</Link> : null}
        </div>
      </div>
      <Badge badge={offer.badge} />
      {said && offer.status !== 'countered' && !(offer.badge && unclear) ? <InfoCard tone="plain" title={said} testId="inbox.standing" /> : null}
      {handover && kept ? <HandoverCard listingId={listingId} offer={kept} seller /> : reserved?.title ? <InfoCard tone="warn" title={reserved.title} line={reserved.line} testId="inbox.reserved" /> : payment ? <InfoCard tone={cardHeld ? 'info' : payment.confirmed ? 'good' : 'warn'} title={payment.line} status testId="inbox.payment" /> : null}
      {offer.lead || offer.line ? <InfoCard tone={offer.lead?.startsWith('Buyer') ? 'good' : 'plain'} title={offer.lead ?? String(offer.line)} line={offer.lead ? offer.line : undefined} testId="inbox.lead" /> : null}
      {offer.outdated ? (
        <InfoCard tone="warn" title={offer.outdated.line} status testId="inbox.outdated"><ul className="mt-1 text-[14px] leading-5 text-app-text">{offer.outdated.changes.map((one) => <li key={one.key}>{one.line}</li>)}</ul></InfoCard>
      ) : null}
      {offer.message ? (
        <div>
          <h3 className="mb-1 text-[14px] font-semibold text-app-text-secondary">In their words</h3>
          <blockquote className="whitespace-pre-line break-words rounded-xl bg-app-surface-sunken p-3.5 text-[15px] leading-6 text-app-text dark:bg-app-surface-raised">{offer.message}</blockquote>
        </div>
      ) : null}
      {offer.terms ? <Lines rows={offer.rows} testId="inbox.rows" /> : null}
      {offer.money ? <section aria-label="Only you see this" className="space-y-2"><Caption>Only you see this</Caption><Lines rows={offer.money.rows} testId="inbox.money" /></section> : null}
      {offer.talk ? <TalkCard href={itemTalkPath(listingId, offer.talk.id)} state={offer.talk.state} line={<><span className="font-semibold text-app-text">{offer.talk.line}</span> · {offer.talk.status_line}</>} testId="inbox.detailTalk" /> : null}
      {offer.why ? <InfoCard title="Why I’d accept" line={offer.why} testId="inbox.why" /> : null}
      {offer.note_line ? <InfoCard tone="warn" title={offer.note_line} /> : null}
      {offer.note ? <Note testId="inbox.decide">{offer.note}</Note> : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="inbox.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      {countering ? <Counter listingId={listingId} offer={offer} onCancel={() => setCountering(false)} onDone={async (words, asked) => {
        const now = (await onChanged())?.offers.find((one) => one.id === offer.id);
        // It went, and only the answer got lost.
        const went = !words || (words === NOT_CONFIRMED && now?.status === 'countered' && now.counter_cents === asked);
        setProblem(went ? null : words);
        if (went) setCountering(false);
      }} /> : (
        <div className="space-y-2.5">
          {accept ? (
            <div>
              <button type="button" onClick={() => { void yes(); }} disabled={!accept.enabled || off} aria-describedby={accept.why ? 'inbox-why-not' : undefined} data-testid="inbox.accept"
                className={accept.enabled ? `min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}` : 'inline-flex min-h-[52px] w-full cursor-not-allowed items-center justify-center rounded-xl bg-app-border px-4 py-2 text-[17px] font-semibold text-app-text-secondary'}>{busy === 'accept' ? 'Saving…' : accept.label}</button>
              {accept.why ? <p id="inbox-why-not" className="px-1 pt-1.5 text-[15px] font-semibold leading-6 text-app-warning">{accept.why}</p> : null}
            </div>
          ) : null}
          {decline ? (
            <div className="flex flex-wrap gap-2.5">
              {offer.propose?.form ? <button type="button" onClick={onPropose} disabled={off} className={`flex-1 basis-40 ${QUIET_BUTTON}`} data-testid="inbox.propose">{offer.propose.label}</button>
                : accept && offer.total_cents && !(offer.talk && ['open', 'agreed'].includes(offer.talk.state)) ? <button type="button" onClick={() => setCountering(true)} disabled={off} className={`flex-1 basis-40 ${QUIET_BUTTON}`} data-testid="inbox.ask">Ask for another price</button> : null}
              <button type="button" onClick={() => { void no(); }} disabled={off} className={`flex-1 basis-32 ${QUIET_BUTTON}`} data-testid="inbox.pass">{busy === 'decline' ? 'Saving…' : decline.label}</button>
            </div>
          ) : null}
          {taken ? (
            <>
              {chat ? <Link href={chat} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="inbox.chat">Message {name}</Link> : null}
              {handover ? null : <button type="button" onClick={() => { void (cardHeld ? ask() : finish(unpaid)); }} disabled={off || !!wait} aria-describedby={wait ? 'inbox-wait' : undefined} className={`w-full ${QUIET_BUTTON}`} data-testid="inbox.done">{busy === 'finish' ? 'Saving…' : cardHeld ? `Ask ${name} to confirm` : 'Mark it done'}</button>}
              {cardHeld && !wait && !handover ? <button type="button" onClick={() => { void finish(true); }} disabled={off} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="inbox.paidAnotherWay">They paid me another way</button> : null}
              {wait ? <p id="inbox-wait" className="px-1 text-[15px] font-semibold leading-6 text-app-warning">{wait}</p> : null}
              {/* While the bank hasn’t answered there is nothing to withdraw from yet. */}
              {reserved?.state === 'checking' ? null : reserved ? <button type="button" onClick={() => { void letGo(); }} disabled={off} className={`w-full ${QUIET_BUTTON} border-red-300 text-red-600`} data-testid="inbox.letGo">{busy === 'letGo' ? 'Saving…' : 'Withdraw acceptance'}</button> : offer.held_line ? <Note testId="inbox.held">{offer.held_line}</Note> : null}
              <Note>You share your exact address in Messages, when you’re ready.</Note>
            </>
          ) : null}
        </div>
      )}
    </article>
  );
}

/** `beside`: what is open at the right of the list that isn't an offer, and which row it belongs to. */
export default function InboxPage({ listingId, beside = null }: { listingId: string; beside?: { row: string; body: ReactNode } | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const pathname = usePathname();
  const wide = useBeside();
  const listing = listingPath(listingId);
  const allowed = useDealPage(useDealItems(), pathname, listing);
  const read = useInbox(listingId, allowed);
  const page = read.data;
  // What is kept for a buyer, and how it changes hands, also for a moment after it ended.
  const handing = useHandover(listingId, allowed);
  const ended = handing.offer && !page?.offers.some((offer) => offer.id === handing.offer?.id) ? handing.offer : null;
  const named = beside ? null : decodeURIComponent(pathname.slice(offersPath(listingId).length + 1).replace(/\/$/, '')) || null;
  const shown = beside?.row ?? named;
  const refused = codeOf(read.error) === 'ITEMS_OFF';
  useEffect(() => { if (refused) void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_items'] }); }, [refused, client]);
  const changed = async () => {
    void client.invalidateQueries({ queryKey: DEAL_KEY });
    needsYouChanged(client);
    void handing.again();
    return client.fetchQuery({ queryKey: [...INBOX_KEY, listingId], queryFn: () => dealItems.getInbox(listingId), staleTime: 0 }).catch(() => null);
  };

  const [proposing, setProposing] = useState<{ offer: dealItems.InboxOffer; start: TermsStart } | null>(null);
  const step = useItemTalkStep(listingId);
  /** The first offer for discussion about someone's offer: it opens what it began. */
  const begin = async (terms: dealItems.ItemTalkForm['terms']) => {
    const offerId = String(proposing?.offer.id);
    const went = await step({
      what: [offerId, terms], send: (request_id) => dealItems.beginItemTalk(listingId, { request_id, offer_id: offerId, terms }),
      lookUp: async () => { const talk = (await dealItems.getInbox(listingId)).offers.find((one) => one.id === offerId)?.talk; return talk ? dealItems.getItemTalk(listingId, talk.id) : null; },
    });
    const opens = went.words ? went.other : went.talk?.id;
    if (opens) {
      setProposing(null);
      if (went.words) toast.info(went.words); else toast.success(`Sent to ${firstOf(proposing?.offer.buyer ?? null)}.`);
      if (wide && shown) router.replace(itemTalkPath(listingId, opens)); else router.push(itemTalkPath(listingId, opens));
    }
    return went;
  };

  // The keyboard goes to what opened, and back to its row.
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<string | null>(null);
  const ready = !!page;
  useEffect(() => {
    if (!ready) return;
    const was = before.current;
    before.current = shown;
    if (named && named !== was) { if (!wide) window.scrollTo(0, 0); document.getElementById('inbox-offer')?.focus({ preventScroll: true }); }
    if (!shown && was) list.current?.querySelector<HTMLElement>(`[data-offer="${CSS.escape(was)}"]`)?.focus();
  }, [named, shown, ready, wide]);
  const [fromList, setFromList] = useState(false);
  const last = useRef(named);
  useEffect(() => { if (last.current !== named) setFromList(!!named && !last.current); last.current = named; }, [named]);
  const toList = () => (fromList ? router.back() : router.replace(offersPath(listingId)));
  /** From the list and from what is open beside it. A sheet or a question has its own Escape. */
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && shown && !event.defaultPrevented && !document.querySelector('[aria-modal="true"],[role="alertdialog"]')) router.replace(offersPath(listingId)); };
  const arrows = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-offer]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (!step || at < 0) return;
    event.preventDefault();
    rows[Math.min(Math.max(at + step, 0), rows.length - 1)].focus();
  };

  const failed = !page && (read.isError || read.fetchStatus === 'paused');
  const hidden = failed && [403, 404].includes(statusOf(read.error) ?? 0);
  const problem = !failed ? null : hidden ? (
    <InfoCard tone="plain" title="This isn’t here." line="It may be someone else’s listing, or it’s gone." testId="inbox.hidden"><Link href="/app/my-listings" className={TEXT_BUTTON}>Your listings</Link></InfoCard>
  ) : <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="inbox.error" />;

  const offers = page?.offers ?? [];
  // Trades offered for this item stand below the offers of money; one opened from here takes the place beside the list.
  const tradeRead = useListingTrades(listingId, allowed);
  const trades = rowsOf(tradeRead.data, listingId);
  // An agreed trade keeps it, whether they asked for it or get it for something of theirs: none of the offers can be accepted until it ends.
  const keptBy = tradeRead.data?.find((one) => one.status === 'accepted');
  const [openTrade, setOpenTrade] = useState<string | null>(null);
  const trade = named ? null : trades.find((one) => one.id === openTrade) ?? null;
  const lookAt = (id: string) => { if (named) router.replace(offersPath(listingId)); setOpenTrade(id); if (!wide) window.scrollTo(0, 0); };
  const open = named ? offers.find((offer) => offer.id === named) ?? null : null;
  const pick = offers.find((offer) => offer.id === page?.recommendation?.offer_id) ?? null;
  const taken = offers.find((offer) => ['accepted', 'completed'].includes(offer.status)) ?? null;
  const heading = taken ? (taken.total_cents ? `${taken.accepted_by === 'pantopus' ? 'I' : 'You'} accepted ${priceOf(taken)}` : `You gave it to ${firstOf(taken.buyer)}`)
    // The server's count is of offers of money: with trades beside them, all of them are counted.
    : trades.length ? `${offers.length + trades.length} offer${offers.length + trades.length === 1 ? '' : 's'}` : page?.count_line ?? 'Offers';
  // Its buttons went with it: the keyboard goes to what stands there now.
  const isGone = !!page && !!named && !open;
  const wasHere = useRef(false);
  useEffect(() => { if (isGone && wasHere.current && (!document.activeElement || document.activeElement === document.body)) document.getElementById('inbox-gone')?.focus({ preventScroll: true }); wasHere.current = !!open; }, [isGone, open]);
  const theList = !page ? null : (
    <div ref={list} onKeyDown={arrows} onClickCapture={(event) => { if ((event.target as HTMLElement).closest('[data-offer]')) setOpenTrade(null); }} className="space-y-3.5" data-testid="inbox.list">
      <div className="px-1">
        {wide ? null : <h2 className="text-[21px] font-bold leading-7 text-app-text" data-testid="inbox.count">{heading}</h2>}
        <p className="break-words text-[15px] leading-6 text-app-text-secondary"><Link href={listing} className="font-semibold text-primary-600 hover:underline">{page.title}</Link>{page.asking_line ? ` · ${page.asking_line}` : ''}</p>
        {keptBy ? <p className="mt-1 flex gap-2 text-[15px] leading-6 text-app-text-secondary" data-testid="inbox.keptFor"><Lock aria-hidden className="mt-1 h-4 w-4 shrink-0" />Kept for {firstOfTrade(keptBy)}.</p> : null}
      </div>
      {page.empty && !trades.length ? <InfoCard tone="plain" title={page.empty.title} line={page.empty.line} testId="inbox.empty" /> : null}
      {ended ? <HandoverCard listingId={listingId} offer={ended} seller marked /> : null}
      {page.no_pick ? <InfoCard tone="warn" title={page.no_pick} testId="inbox.noPick" /> : null}
      {offers.length ? (
        <ul className="space-y-3" aria-label={heading}>
          {offers.map((offer) => (
            <li key={offer.id} className="space-y-2">
              <OfferRow listingId={listingId} offer={offer} unclear={handing.offer?.id === offer.id && handing.offer.reservation?.now?.state === 'checking'} open={offer.id === shown || (!!shown && shown === `talk:${offer.talk?.id}`)} pick={offer.id === pick?.id} wide={wide} inPlace={wide && !!shown} />
              {!wide && offer.talk ? <TalkCard href={itemTalkPath(listingId, offer.talk.id)} state={offer.talk.state} badge={(offer.talk as { badge?: deals.Badge | null }).badge} line={offer.talk.status_line} testId="inbox.talk" /> : null}
              {offer.id === pick?.id && page.recommendation?.line ? <InfoCard title={page.recommendation.title} line={page.recommendation.line} testId="inbox.pick" /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <TradeRows trades={trades} openId={openTrade} onOpen={(one) => lookAt(one.id)} onChanged={() => { void changed(); }} />
      {page.talks.length ? (
        <section aria-label="For discussion" className="space-y-2.5" data-testid="inbox.talks">
          <Caption>For discussion</Caption>
          <ul className="space-y-3">
            {page.talks.map((talk) => (
              <li key={talk.id}>
                <Link href={itemTalkPath(listingId, talk.id)} replace={wide && !!shown} aria-current={shown === `talk:${talk.id}` ? 'page' : undefined} data-offer={`talk:${talk.id}`} data-testid="inbox.forDiscussion"
                  className={`flex items-start gap-3 rounded-xl border-2 p-3 transition ${shown === `talk:${talk.id}` ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface hover:bg-app-hover'} ${FOCUS}`}>
                  <Face person={talk.with} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-5 text-app-text-secondary [overflow-wrap:anywhere]">{talk.with.name}</span>
                    <span className="block text-[16px] font-bold leading-6 text-app-text">{talk.line}</span>
                    <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{talk.status_line}</span>
                    <Badge badge={talk.badge} className="mt-1" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {page.evidence?.line && page.asking_line ? <div className="space-y-1 pt-1"><Caption>Prices around here</Caption><Note testId="inbox.evidence">{page.evidence.line}</Note></div> : null}
      <SellCard listingId={listingId} />
      {!wide && pick ? <Link href={offerPath(listingId, pick.id)} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="inbox.review">Review {priceOf(pick)} offer</Link> : null}
    </div>
  );
  const detail = trade ? <TradeWhole trade={trade} headingId="inbox-trade" titled={!wide} onChanged={() => { void changed(); }} /> : beside ? beside.body : open ? <OfferDetail key={open.id} listingId={listingId} offer={open} kept={handing.query.data?.offers.find((one) => one.id === open.id) ?? null} others={offers.some((one) => one.id !== open.id && LIVE.includes(one.status)) || !!page?.talks.some((one) => one.state === 'open')} onChanged={changed} onPropose={() => { if (open.propose?.form) setProposing({ offer: open, start: { form: open.propose.form, about: { offer_id: open.id }, title: `Suggest a change to ${firstOf(open.buyer)}`, buyer: false, table: { label: `${firstOf(open.buyer)}’s offer`, value: open.title } } }); }} />
    : page && named ? <div id="inbox-gone" tabIndex={-1} className="outline-none"><InfoCard tone="plain" title="This offer isn’t here any more." line={taken ? `${taken.accepted_by === 'pantopus' ? 'I' : 'You'} accepted ${firstOf(taken.buyer)}’s.` : 'It ran out, or one of you said no to it.'} status testId="inbox.gone"><button type="button" onClick={() => router.replace(offersPath(listingId))} className={`${TEXT_BUTTON} lg:hidden`}>See the others</button></InfoCard></div>
      : <p className="px-2 py-16 text-center text-[16px] text-app-text-secondary" data-testid="inbox.choose">Choose an offer to see everything it says.</p>;
  const sideBySide = offers.length > 0 || trades.length > 0 || !!page?.talks.length || (!!beside && !!page);
  return (
    <div onKeyDown={escape} className={sideBySide ? 'lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]' : ''}>
      <div className={(shown || trade) && !failed ? 'hidden lg:block' : ''}>
        <PageFrame title="Offers" back={listing} testId="inbox.screen" action={wide && page ? <span className="text-[15px] font-semibold text-primary-700" data-testid="inbox.count">{heading === 'Offers' ? '' : heading}</span> : null}>
          {page ? <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} /> : null}
          {problem ?? (page ? theList : <RowsWaiting rows={3} label="Loading the offers" />)}
        </PageFrame>
      </div>
      {(sideBySide || (shown && !failed)) ? (
        <div className={`${shown || trade ? '' : 'hidden lg:block'} lg:sticky lg:top-14 lg:max-h-[calc(100dvh-3.5rem)] lg:min-h-[calc(100dvh-3.5rem)] lg:self-start lg:overflow-y-auto lg:border-l lg:border-app-border`}>
          {wide ? <div className="mx-auto max-w-2xl px-6 py-8" data-testid="inbox.pane">{page ? detail : <RowsWaiting rows={3} label="Loading" />}</div>
            : <PageFrame title={trade ? 'Trade offer' : page?.title ?? 'Offers'} back={offersPath(listingId)} onBack={trade ? () => setOpenTrade(null) : toList} testId="inbox.pane">{page ? <><AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} />{detail}</> : <RowsWaiting rows={3} label="Loading" />}</PageFrame>}
        </div>
      ) : null}
      <ItemTermsSheet listingId={listingId} start={proposing?.start ?? null} onClose={() => setProposing(null)} onStale={(words) => { setProposing(null); toast.error(words); void changed(); }} onSend={begin} />
    </div>
  );
}
