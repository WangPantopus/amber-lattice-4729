'use client';

// A discussion about an item, as its buyer or its seller reads it (drawing 34; contract 07, section 9): the page of a task's
// discussion with an item's terms. The buttons come after the whole offer and wait a moment after every step. The buyer sends
// exactly what was settled; the seller accepts it. Nothing is sold before that.

import { useEffect, useId, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { dealItems, getAuthToken, listings } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { useHydrated } from '@/hooks/useHydrated';
import { useDealItems, useItemDeals } from '@/lib/takenCareOf';
import Badge from '../Badge';
import ClockNote from '../ClockNote';
import { Caption, InfoCard, Note } from '../parts';
import { dealPath } from '../paths';
import TalkMoney from '../TalkMoney';
import { Earlier, Face, Step } from '../TalkView';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, NOT_SENT, OFFLINE_NOT_SENT, isRefusal, reasonOf, statusOf } from '../words';
import ItemOfferCard from './ItemOfferCard';
import ItemTermsSheet, { type ItemWent, type TermsStart } from './ItemTermsSheet';
import { listingPath, offersPath } from './paths';
import { useItemTalk, useItemTalkChanged, useItemTalkStep } from './useItemTalk';

const KNOWN = new Set(['talk_agree', 'talk_edit', 'talk_send_offer', 'talk_accept', 'talk_take_over', 'talk_pass']);
const lineOf = ({ offer }: dealItems.ItemTalkStep) => (!offer ? null : offer.changes.length ? offer.changes.join(' · ') : offer.time_line);

function ItemTalkView({ talk, back }: { talk: dealItems.ItemTalk; back: { href: string; label: string } }) {
  const offline = !useOnlineStatus().isOnline;
  const dealsOn = useItemDeals().on;
  const { id, listing_id: listingId, revision } = talk;
  const changed = useItemTalkChanged(listingId);
  const step = useItemTalkStep(listingId);
  const [notice, setNotice] = useState<string | null>(null);
  const [offering, setOffering] = useState<TermsStart | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const said = `${revision}:${talk.state}:${talk.status.line}`;
  const held = useHeld(said);
  /** Their own step went through: the keyboard goes to where it stands now, since the button it was on may be gone. */
  const stepped = useRef(false);
  const whyId = useId();
  const name = talk.with.name.split(' ')[0];
  const seller = talk.you === 'seller';
  useEffect(() => {
    if (!stepped.current || busy !== null) return undefined;
    const timer = setTimeout(() => { stepped.current = false; if (!document.querySelector('[aria-modal="true"]')) top.current?.focus({ preventScroll: true }); }, 60);
    return () => clearTimeout(timer);
  }, [said, busy]);
  // What was read is what is answered: a sheet that was opened on an older page closes when a newer one comes in.
  const [openedOn, setOpenedOn] = useState(revision);
  const outdated = offering && openedOn !== revision && busy === null;
  useEffect(() => { if (outdated) { setOffering(null); setNotice('There’s a newer answer. Look at it first.'); } }, [outdated]);
  useEffect(() => { if (notice) top.current?.scrollIntoView({ block: 'nearest' }); }, [notice]);

  const table = talk.steps.find((one) => one.revision === talk.on_table) ?? null;
  const earlier = talk.steps.filter((one) => one.revision < talk.on_table);
  const later = talk.steps.filter((one) => one.revision > talk.on_table);
  const whyOf = (at: number) => (talk.agent?.why ?? []).filter((item) => item.revision === at).map((item) => item.line);
  const loose = (talk.agent?.why ?? []).filter((item) => !talk.steps.some((one) => one.revision === item.revision)).map((item) => item.line);

  const lookUp = () => dealItems.getItemTalk(listingId, id);
  const go = async (what: string, body: unknown, send: (requestId: string) => Promise<dealItems.ItemTalk>): Promise<ItemWent> => {
    setBusy(what); setNotice(null);
    try {
      const went = await step({ what: [what, body], revision, send, lookUp });
      if (went.talk && !went.words) { setOpenedOn(went.talk.revision); stepped.current = true; }
      return went;
    } finally { setBusy(null); }
  };
  const tap = async (what: string, send: (requestId: string) => Promise<dealItems.ItemTalk>) => { const went = await go(what, null, send); if (went.words) setNotice(went.words); };
  /** Something that isn't a step of the discussion: what the page says afterwards decides whether it went. */
  const outside = async (what: string, send: () => Promise<unknown>, words: string, went: (now: dealItems.ItemTalk) => boolean) => {
    setBusy(what); setNotice(null);
    try {
      await send();
      stepped.current = true;
      toast.success(words);
      await changed(await lookUp().catch(() => null));
    } catch (error) {
      const now = await lookUp().catch(() => null);
      await changed(now);
      if (!isRefusal(error) && now && went(now)) toast.success(words); else setNotice(isRefusal(error) ? reasonOf(error) : now ? NOT_SENT : NOT_CONFIRMED);
    } finally { setBusy(null); }
  };
  const press = async (control: dealItems.ItemTalk['controls'][number]) => {
    if (busy || held) return;
    if (control.confirm && !(await askFirst({ title: control.confirm.title, description: control.confirm.body, confirmLabel: control.confirm.yes, cancelLabel: control.confirm.no, variant: control.style === 'destructive' ? 'destructive' : 'primary' }))) return;
    setNotice(null); setOpenedOn(revision);
    switch (control.kind) {
      case 'talk_agree': await tap(control.kind, (request_id) => dealItems.agreeToItemTerms(listingId, id, { request_id, revision })); break;
      case 'talk_pass': await tap(control.kind, (request_id) => dealItems.passOnItemTalk(listingId, id, { request_id, revision })); break;
      case 'talk_take_over': await outside(control.kind, () => dealItems.takeOverItemTalk(listingId, id), 'It’s yours now. Pantopus sends nothing more here.', (now) => !now.agent?.on); break;
      case 'talk_send_offer': { const { send } = talk; if (send) await outside(control.kind, () => dealItems.sendSettledOffer(send), 'Offer sent.', (now) => now.state === 'agreed' && !now.send); break; }
      case 'talk_accept': {
        const offerId = control.offer_id;
        if (offerId && await askFirst({ title: `${control.label.replace(/^Accept /, 'Accept ' + name + '’s ')}?`, description: `Everyone else is told. ${name} still has to pay.`, confirmLabel: 'Accept', cancelLabel: 'Not yet' })) await outside(control.kind, () => listings.acceptOffer(listingId, offerId, { termsKey: control.terms_key }), 'Accepted. Everyone else is told.', (now) => now.state === 'committed');
        break;
      }
      case 'talk_edit': if (talk.form) setOffering({ form: talk.form, about: { talk_id: id }, title: `Suggest a change to ${name}`, buyer: !seller, table: table?.offer ? { label: 'On the table', value: table.offer.price_line } : null }); break;
      default:
    }
  };
  const controls = talk.controls.filter((control) => KNOWN.has(control.kind) && (control.kind !== 'talk_send_offer' || !!talk.send));
  const main = controls.find((control) => control.style === 'filled') ?? null;
  const rest = controls.filter((control) => control !== main);
  const blocked = busy !== null || offline || held;
  const working = (control: { kind: string; label: string }) => (busy === control.kind ? 'Saving…' : control.label);
  const over = !['open', 'agreed'].includes(talk.state);
  return (
    <div className="space-y-4" data-testid="talk" data-revision={revision}>
      <div className="flex flex-wrap items-center gap-x-3">
        <Face person={talk.with} />
        <h2 id="talk-name" tabIndex={-1} className="min-w-0 flex-1 basis-36 text-[19px] font-bold leading-7 text-app-text outline-none [overflow-wrap:anywhere]">{talk.with.name}</h2>
        {talk.with.handle ? <Link href={`/${encodeURIComponent(talk.with.handle)}`} className={TEXT_BUTTON}>View profile</Link> : null}
      </div>
      <div ref={top} tabIndex={-1} className="scroll-mt-20 rounded-lg outline-none" role="status" data-testid="talk.status">
        {talk.badge ? <Badge badge={talk.badge} className="mb-1" /> : <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{talk.status.label}</p>}
        <p className="break-words text-[16px] leading-6 text-app-text">{talk.status.line}</p>
      </div>
      <ClockNote zone={talk.time_zone} where="where it is" />
      {notice ? <InfoCard tone="warn" title={notice} status testId="talk.notice" /> : null}
      <Earlier count={earlier.length}>{earlier.map((one) => <Step key={one.revision} step={one} line={lineOf(one)} why={whyOf(one.revision)} />)}</Earlier>
      {table?.offer ? <ItemOfferCard by={table.by} automatic={table.automatic} when={table.when_line} offer={table.offer} why={whyOf(table.revision)} money={seller ? talk.money : null} testId="talk.table" /> : null}
      {later.length ? <ol className="space-y-2">{later.map((one) => <Step key={one.revision} step={one} line={lineOf(one)} why={whyOf(one.revision)} />)}</ol> : null}
      <TalkMoney money={talk.money} />
      {talk.agent?.line || loose.length ? (
        <div className="space-y-1" data-testid="talk.agent">
          {talk.money ? null : <Caption>Only you see this</Caption>}
          {loose.map((line) => <Note key={line}>{line}</Note>)}
          {talk.agent?.line ? <Note>{talk.agent.line} {dealsOn ? <Link href={dealPath(talk.agent.deal_id)} className="font-semibold text-primary-600 hover:underline">Your instructions</Link> : null}</Note> : null}
        </div>
      ) : null}
      {talk.turns.line ? <Note testId="talk.turns">{talk.turns.line}</Note> : null}
      {/* Read before the offer goes out: it says exactly what stands above. */}
      {talk.send ? <Note testId="talk.review">{talk.send.review.note}</Note> : null}
      {talk.note ? <Note testId="talk.note">{talk.note}</Note> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
      {controls.length ? (
        <div className="space-y-2.5 pt-1" data-testid="talk.controls">
          {main ? (
            <div>
              <button key={main.kind} type="button" onClick={() => { void press(main); }} disabled={!main.enabled || blocked} aria-describedby={main.why ? whyId : undefined} data-testid={`talk.control.${main.kind}`}
                className={main.enabled ? `min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}` : 'inline-flex min-h-[52px] w-full cursor-not-allowed items-center justify-center rounded-xl bg-app-border px-4 py-2 text-[17px] font-semibold text-app-text-secondary'}>{working(main)}</button>
              {main.why ? <p id={whyId} className="px-1 pt-1.5 text-[15px] font-semibold leading-6 text-app-warning" data-testid="talk.why-not">{main.why}</p> : null}
              {!main.enabled && !seller ? <Link href={listingPath(listingId)} className={`-ml-1 ${TEXT_BUTTON}`} data-testid="talk.seeListing">See the listing</Link> : null}
            </div>
          ) : null}
          {rest.filter((control) => control.kind === 'talk_edit').map((control) => <button key={control.kind} type="button" onClick={() => { void press(control); }} disabled={!control.enabled || blocked} className={`w-full ${QUIET_BUTTON}`} data-testid={`talk.control.${control.kind}`}>{control.label}</button>)}
          <div className="flex flex-wrap justify-center gap-x-4">
            {rest.filter((control) => control.kind !== 'talk_edit').map((control) => <button key={control.kind} type="button" onClick={() => { void press(control); }} disabled={!control.enabled || blocked} className={control.style === 'destructive' ? TEXT_BUTTON.replace('text-primary-600', 'text-red-600') : TEXT_BUTTON} data-testid={`talk.control.${control.kind}`}>{working(control)}</button>)}
          </div>
        </div>
      ) : null}
      {over ? <Link href={back.href} className={`w-full ${QUIET_BUTTON}`} data-testid="talk.back">{back.label}</Link> : null}
      <ItemTermsSheet listingId={listingId} start={offering} onClose={() => setOffering(null)} onStale={(words) => { setOffering(null); setNotice(words); }} onSend={async (terms) => {
        const went = await go('offer', terms, (request_id) => dealItems.sendItemTalkOffer(listingId, id, { request_id, revision, terms }));
        if (!went.words) { setOffering(null); toast.success(`Sent to ${name}.`); }
        return went;
      }} />
    </div>
  );
}

/** Where it is read: on a page of its own, or beside the seller's offers. What it says before it is there, and when it can't be. */
export function ItemTalkPane({ listingId, talkId }: { listingId: string; talkId: string }) {
  const read = useItemTalk(listingId, talkId);
  const itemsOn = useDealItems().on;
  const talk = read.data;
  const named = useRef<string | null>(null);
  useEffect(() => { if (!talk || named.current === talk.id) return; named.current = talk.id; document.getElementById('talk-name')?.focus({ preventScroll: true }); }, [talk]);
  if (!talk) {
    if (!read.isError && read.fetchStatus !== 'paused') return <RowsWaiting rows={3} label="Loading" />;
    const gone = statusOf(read.error) === 404;
    if (isRefusal(read.error)) return <InfoCard tone="plain" title={gone ? 'This isn’t here any more.' : reasonOf(read.error)} line={gone ? 'It has ended, or it’s between other people.' : undefined} testId="talk.gone"><Link href={listingPath(listingId)} className={TEXT_BUTTON}>See the listing</Link></InfoCard>;
    return <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="talk.error" />;
  }
  const back = talk.you === 'seller' && itemsOn ? { href: offersPath(listingId), label: 'See your offers' } : { href: listingPath(listingId), label: 'See the listing' };
  return <><AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} /><ItemTalkView key={talk.id} talk={talk} back={back} /></>;
}

/** On a page of its own: a phone, and a buyer's on any width. It opens for its two people whatever the switch says. */
export default function ItemTalkPage({ listingId, talkId }: { listingId: string; talkId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const hydrated = useHydrated();
  const signedIn = hydrated && !!getAuthToken();
  const itemsOn = useDealItems().on;
  useEffect(() => { if (hydrated && !signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(pathname)}`); }, [hydrated, signedIn, router, pathname]);
  const talk = useItemTalk(listingId, talkId, signedIn).data;
  useEffect(() => { window.scrollTo(0, 0); }, [talkId]);
  return (
    <PageFrame title={talk?.title ?? 'For discussion'} back={talk?.you === 'seller' && itemsOn ? offersPath(listingId) : listingPath(listingId)} testId="talk.screen">
      {signedIn ? <ItemTalkPane listingId={listingId} talkId={talkId} /> : <RowsWaiting rows={3} label="Loading" />}
    </PageFrame>
  );
}
