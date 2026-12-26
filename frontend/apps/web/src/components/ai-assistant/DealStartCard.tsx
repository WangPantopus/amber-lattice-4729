'use client';

// "Here's what I'll do." (drawing 85; docs/product/deal-agent/19-short-sheet-contract.md, section 3): one filled card for a search, a comparison or a sale.
// What was understood, the whole permission, one button. Nothing starts from the chat's words, only from the button, and only what the card
// shows. "Adjust preferences" opens the short sheet with everything kept.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle } from 'lucide-react';
import { deals } from '@pantopus/api';
import type { AIActionCardDraft, AIActionCardState } from '@pantopus/types';
import { keepAsked, keepAskedTask } from '@/components/deals/asked';
import { InfoCard, Note } from '@/components/deals/parts';
import { FIND_ITEM_PATH, FIND_WORK_PATH, bidsPath } from '@/components/deals/paths';
import Permission from '@/components/deals/Permission';
import { listingPath } from '@/components/deals/items/paths';
import { handSelling, sellDraft } from '@/components/deals/items/sell';
import { codeOf, isRefusal, statusOf } from '@/components/deals/words';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { webPathForAppLink } from '@/lib/appLinks';
import { CARD_SCOPE, NOT_ALLOWED_TEXT, SESSION_CHANGED_TEXT, markDone, resendUnreported, runAction, savedRuns } from '@/lib/aiActionCards';

/** The card doesn't hold any more: it ran out, was used, or what it was about changed. */
const OVER = ['CARD_EXPIRED', 'TERMS_CHANGED', 'DEAL_CHANGED', 'CARD_USED', 'DEAL_NOT_FOUND', 'GIG_NOT_FOUND', 'LISTING_NOT_FOUND'];

export default function DealStartCard({ card, deal, state }: { card: AIActionCardDraft; deal: deals.DealCard; state?: AIActionCardState | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [initial] = useState(() => savedRuns(card, state));
  const [done, setDone] = useState<{ link: string | null } | null>(initial.runs[CARD_SCOPE] ?? null);
  const [over, setOver] = useState(initial.expiredOnServer);
  const [busy, setBusy] = useState<'start' | 'open' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { resendUnreported(card.id); }, [card.id]);
  const ends = card.expires_at ? Date.parse(card.expires_at) : NaN;
  useEffect(() => {
    if (!Number.isFinite(ends) || ends <= Date.now()) return undefined;
    const timer = setTimeout(() => tick((n) => n + 1), Math.min(ends - Date.now() + 500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [ends]);
  const old = !done && (over || (Number.isFinite(ends) && ends <= Date.now()));
  const action = card.actions?.[0] ?? null;
  const cardId = (action?.request?.body as { card_id?: string } | undefined)?.card_id ?? null;

  const start = async () => {
    if (!action || busy || done || old) return;
    setBusy('start'); setProblem(null);
    const went = await runAction(action);
    if (went.kind === 'done') {
      markDone(card.id, CARD_SCOPE, { actionId: action.id, link: went.link, note: went.note });
      setDone({ link: went.link });
      void client.invalidateQueries();
    } else if (went.kind === 'failed') {
      if (went.code && OVER.includes(went.code)) setOver(true); else setProblem(went.message);
    } else setProblem(went.kind === 'not_allowed' ? NOT_ALLOWED_TEXT : SESSION_CHANGED_TEXT);
    setBusy(null);
  };
  /** The short sheet, with what the card had; with nothing in it once the card is over. */
  const adjust = async () => {
    if (busy) return;
    if (!cardId) { review(true); return; }
    setBusy('open'); setProblem(null);
    const behind = await deals.behindCard(cardId).catch((error) => { if (statusOf(error) === 410 || codeOf(error) === 'CARD_EXPIRED' || statusOf(error) === 404) return null; setProblem(isRefusal(error) ? (error as Error).message : 'I couldn’t open it. Try again.'); return undefined; });
    setBusy(null);
    if (behind === undefined) return;
    if (behind) keepAsked(behind); else setOver(true);
    const about = behind?.subject?.id ?? null;
    if (deal.role === 'buyer') router.push(FIND_ITEM_PATH);
    else if (deal.role === 'helper') router.push(FIND_WORK_PATH);
    else if (about && deal.role === 'poster') router.push(bidsPath(about));
    else if (about) { handSelling(about, sellDraft(behind?.terms as Parameters<typeof sellDraft>[0], false)); router.push(listingPath(about)); }
  };
  /** Help for something that isn't posted yet: the composer, filled in. It is posted by its own button there. */
  function review(openSheet = false) {
    if (!deal.task) return;
    keepAskedTask({ task: deal.task, terms: deal.terms ?? {}, said: deal.said ?? [] });
    router.push(`/app/gigs/new${openSheet ? '?sheet=instructions' : ''}`);
  }
  const open = done?.link ? webPathForAppLink(done.link) : null;
  return (
    <section aria-label={card.title} className="w-full space-y-3.5 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="dealStart" data-role={deal.role}>
      <div>
        <p className="text-[15px] leading-6 text-app-text-secondary">{deal.lead}</p>
        <h4 className="break-words text-[19px] font-bold leading-7 text-app-text">{card.title}</h4>
      </div>
      {card.lines?.length ? (
        <dl className="divide-y divide-app-border-subtle rounded-xl border border-app-border" data-testid="dealStart.lines">
          {card.lines.map((line) => {
            const suggested = /, my suggestion$/.test(line.value);
            return (
              <div key={line.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5">
                <dt className="text-[15px] text-app-text">{line.label}</dt>
                <dd className="flex flex-wrap items-baseline justify-end gap-x-2 text-right text-[15px] font-semibold text-app-text"><span className="min-w-0 break-words">{line.value}</span>{suggested && !done && !old ? <button type="button" onClick={() => { void adjust(); }} disabled={busy !== null || offline} className="min-h-[24px] text-[14px] font-semibold text-primary-600 hover:underline disabled:opacity-50">Change<span className="sr-only">: {line.label}</span></button> : null}</dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      <Permission words={deal} more={[deal.private_line]} ends={deal.ends_line} />
      {card.note ? <Note>{card.note}</Note> : null}
      {problem ? <InfoCard tone="warn" title={problem} status testId="dealStart.problem" /> : null}
      {offline && !done ? <Note>You’re offline. Nothing was sent.</Note> : null}
      {done ? (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-[16px] font-bold text-app-success" data-testid="dealStart.done"><CheckCircle aria-hidden className="h-5 w-5" />{action?.done?.label || 'On'}{open ? <Link href={open} className={TEXT_BUTTON}>See it<span aria-hidden> ›</span></Link> : null}</p>
      ) : (
        <div className="space-y-1">
          {old ? <button type="button" onClick={() => { void adjust(); }} disabled={busy !== null || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="dealStart.again">{busy ? 'Opening…' : 'Look at it again'}</button>
            : action ? <button type="button" onClick={() => { void start(); }} disabled={busy !== null || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="dealStart.start">{busy === 'start' ? 'Saving…' : action.label}</button>
              : deal.review ? <button type="button" onClick={() => review()} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="dealStart.review">{deal.review.label}</button> : null}
          {old ? null : <button type="button" onClick={() => { void adjust(); }} disabled={busy !== null || offline} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="dealStart.adjust">{deal.adjust?.label ?? 'Adjust preferences'}<span aria-hidden> ›</span></button>}
        </div>
      )}
    </section>
  );
}
