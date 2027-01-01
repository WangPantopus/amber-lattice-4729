'use client';

// A deal's own buttons (contract, section 11), the same on Taken care of and on the deal's page: open, pause, review and
// start again, change, stop. A change is said only after the server confirmed it, and starting again always shows the
// current terms first.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ai, dealItems, deals, gigs, privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { DANGER_BUTTON, FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { webPathForAppLink } from '@/lib/appLinks';
import { previewAsking } from './adult';
import { TaskInstructions } from './Instructions';
import SellSheet from './items/SellSheet';
import type { Asked } from './JobIncludes';
import { COMPARE_KEY, DEAL_KEY } from './keys';
import { InfoCard, Lines, SheetButtons } from './parts';
import VerifyCard from '@/components/verify/VerifyCard';
import { dealPath } from './paths';
import Permission from './Permission';
import { WhatYouGet } from './sheet';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from './words';

const DEAL_CONTROLS = new Set(['deal_open', 'deal_talk', 'deal_edit', 'deal_pause', 'deal_resume', 'deal_end', 'repeat_edit', 'repeat_resume', 'repeat_again']);
export const isDealControl = (kind: string): boolean => DEAL_CONTROLS.has(kind);

/** Everything that shows deals is read again. */
export function useDealsChanged() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: DEAL_KEY });
    void client.invalidateQueries({ queryKey: COMPARE_KEY });
    needsYouChanged(client);
  };
}

/** Whose instruction it is: who posted a task, who looks for work, who looks for an item, or who sells one. */
export type DealRole = 'poster' | 'helper' | 'buyer' | 'seller';
/** By the kind of its row on Taken care of. */
export const roleOf = (kind: string): DealRole => (({ deal_work: 'helper', deal_buy: 'buyer', deal_sell: 'seller' } as Record<string, DealRole>)[kind] ?? 'poster');
type AnyPreview = Pick<deals.DealPreview, 'card_id' | 'title' | 'summary' | 'allowed' | 'never' | 'others_see' | 'ends_line' | 'problems' | 'get'> & { terms: { level?: string; /** A yes given ahead: a seller's, or a helper's. */ auto?: unknown } };

/** What it says now, read back by the server for the person: it gives no permission by itself. */
async function readBack(dealId: string, role: DealRole): Promise<AnyPreview> {
  if (role === 'buyer' || role === 'seller') {
    const now = await dealItems.getItemDeal(dealId);
    const rule = { id: now.id, revision: now.revision };
    return now.role === 'buyer' ? dealItems.previewFind(now.terms, rule) : now.ref ? privateItems.previewSellPrivate(now.ref.id, now.terms, rule) : dealItems.previewSell(now.listing_id, now.terms, rule);
  }
  const now = await deals.getDeal(dealId);
  const rule = { id: now.id, revision: now.revision };
  return previewAsking(() => (now.role === 'helper' ? deals.previewSearch(now.terms, rule) : deals.previewForTask(String(now.terms.gig_id), now.terms, rule)) as Promise<deals.DealPreview>);
}

/** "Review and start again": the current terms as the server reads them now, then the yes. */
function ResumeBody({ id, dealId, role, onStarted, onClose, onEdit }: { id: string; dealId: string; role: DealRole; onStarted: () => void; onClose: () => void; onEdit: () => void }) {
  const offline = !useOnlineStatus().isOnline;
  const [preview, setPreview] = useState<AnyPreview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setPreview(null); setError(null);
    (async () => {
      const next = await readBack(dealId, role);
      if (current) setPreview(next);
    })().catch((failed) => { if (current) setError(failed); });
    return () => { current = false; };
  }, [dealId, role, round]);
  const start = async () => {
    if (!preview?.card_id || working) return;
    setWorking(true); setFailure(null);
    try {
      await deals.startDeal(preview.card_id);
      toast.success('It’s on again.');
      onStarted();
      onClose();
    } catch (failed) {
      setFailure(reasonOf(failed));
      onStarted();
      if (['DEAL_CHANGED', 'CARD_EXPIRED', 'TERMS_CHANGED'].includes(codeOf(failed) ?? '')) setRound((n) => n + 1);
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className="space-y-3.5" data-testid="resume">
      <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{preview ? `Start “${preview.title}” again?` : 'Review and start again'}</h2>
      {error ? <InfoCard tone="warn" title={isRefusal(error) ? reasonOf(error) : NOT_LOADED} status>{isRefusal(error) ? null : <button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
        : !preview ? <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p> : (
          <>
            <Lines rows={preview.summary} testId="resume.summary" />
            <WhatYouGet lines={preview.get} />
            <Permission words={preview} ends={preview.ends_line} mark={(line) => !!preview.terms.auto && /^(?:Say yes|Accept) /.test(line)} />
            {preview.problems.map((problem) => (problem.blocked?.needs?.length ? <VerifyCard key={problem.line} blocked={problem.blocked} chosen back={dealPath(dealId)} /> : <InfoCard key={problem.line} tone="warn" title={problem.line} status testId="resume.problem" />))}
          </>
        )}
      <SheetButtons after>
        {failure ? <InfoCard tone="warn" title={failure} status testId="resume.failure" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        {preview ? <button type="button" onClick={() => { void start(); }} disabled={!preview.card_id || working || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="resume.start">{working ? 'Saving…' : 'Start again'}</button> : null}
        <div className="flex flex-wrap justify-center gap-x-3">
          <button type="button" onClick={() => { onClose(); onEdit(); }} disabled={working} className={TEXT_BUTTON} data-testid="resume.edit">Change it first</button>
          <button type="button" onClick={onClose} disabled={working} className={TEXT_BUTTON}>Not now</button>
        </div>
      </SheetButtons>
    </div>
  );
}

/**
 * The buttons of one deal. `onRow`: on a row of the list, beside its name. `skipOpen`: on its own page. `onGone`: it was
 * deleted elsewhere.
 */
export default function DealControls({ controls, dealId, revision, about, role, listingId = null, onRow = false, skipOpen = false, first = null, changing = false, busy = false, onGone }: {
  controls: deals.DealControl[]; dealId: string; revision: number; about: string; role: DealRole; /** A seller's: the item it is about, where the page has it. */ listingId?: string | null; onRow?: boolean; skipOpen?: boolean; /** Its sheet opens by itself, once: they came to change it. */ changing?: boolean; /** The one that leads here, whatever its order: "Change search" when nothing fits. */ first?: string | null; /** Something else is being saved. */ busy?: boolean; onGone?: () => void;
}) {
  const router = useRouter();
  const changed = useDealsChanged();
  const offline = !useOnlineStatus().isOnline;
  const [working, setWorking] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [editing, setEditing] = useState<{ gigId: string; category: string | null; asked: Asked[] } | null>(null);
  const [selling, setSelling] = useState<{ id: string; hidden: boolean } | null>(null);
  const edit = async () => {
    if (role === 'helper' || role === 'buyer') { router.push(`${dealPath(dealId)}/edit`); return; }
    if (role === 'seller' && listingId) { setSelling({ id: listingId, hidden: false }); return; }
    setWorking('deal_edit');
    try {
      if (role === 'seller') { const own = await dealItems.getItemDeal(dealId); if (own.role === 'seller') setSelling(own.ref ? { id: own.ref.id, hidden: true } : { id: own.listing_id, hidden: false }); return; }
      const now = await deals.getDeal(dealId);
      const gigId = String(now.terms.gig_id);
      const gig = await gigs.getGigById(gigId) as unknown as { category?: string | null; requirements?: deals.RequirementRow[] };
      setEditing({ gigId, category: gig.category ?? null, asked: (gig.requirements ?? []).filter((row) => row.by !== 'poster').map(({ key, label }) => ({ key, label })) });
    } catch (error) {
      toast.error(isRefusal(error) ? reasonOf(error) : NOT_LOADED);
    } finally { setWorking(null); }
  };
  const came = useRef(false);
  useEffect(() => {
    if (!changing || came.current) return;
    came.current = true;
    // Said once in the address: going back to this page doesn't open it again.
    router.replace(dealPath(dealId));
    void edit();
  });
  const run = async (control: deals.DealControl) => {
    if (working || busy) return;
    if (control.kind === 'deal_resume') { setResuming(true); return; }
    if (control.kind === 'deal_edit') { await edit(); return; }
    // Something that repeats is changed, and started again, only on the form that reads all of it back.
    if (control.kind.startsWith('repeat_')) { router.push(`${dealPath(dealId)}/edit`); return; }
    const pausing = control.kind === 'deal_pause';
    if (control.confirm && !(await askFirst({ title: control.confirm.title, description: control.confirm.body, confirmLabel: control.confirm.yes, cancelLabel: control.confirm.no, ...(pausing ? {} : { variant: 'destructive' as const }) }))) return;
    setWorking(control.kind);
    const said = pausing ? 'Paused.' : 'Stopped.';
    try {
      await (pausing ? ai.changeRule(dealId, { enabled: false }) : deals.endDeal(dealId));
      toast.success(said);
    } catch (error) {
      if (statusOf(error) === 404) { toast.info('That isn’t here any more.'); onGone?.(); } else if (isRefusal(error)) toast.error(reasonOf(error));
      else {
        // The answer was lost, not always the change: what it says now decides.
        const now = await deals.getDeal(dealId).catch(() => null);
        if (now && now.state !== 'on' && (pausing || now.state === 'over')) toast.success(said); else toast.error(NOT_CONFIRMED);
      }
    } finally {
      changed();
      setWorking(null);
    }
  };
  // On the deal's own page a button that opens that page leads nowhere: its discussions are there already.
  const listed = controls.filter((control) => isDealControl(control.kind) && !(skipOpen && control.kind === 'deal_open') && !(control.kind === 'deal_talk' && !onRow && webPathForAppLink(control.link) === dealPath(dealId)) && (!onRow || control.on_row));
  const shown = first && listed.some((control) => control.kind === first)
    ? [...listed.filter((control) => control.kind === first).map((control) => ({ ...control, style: 'filled' })), ...listed.filter((control) => control.kind !== first).map((control) => (control.style === 'filled' ? { ...control, style: 'plain' } : control))] : listed;
  return (
    <>
      {shown.map((control) => {
        const look = onRow ? TEXT_BUTTON : `flex-1 basis-40 text-center ${control.style === 'destructive' ? DANGER_BUTTON : control.style === 'filled' ? FILLED_BUTTON : QUIET_BUTTON}`;
        const inside = <>{working === control.kind ? 'Saving…' : control.label}<span className="sr-only">: {about}</span></>;
        if (control.kind === 'deal_open' || control.kind === 'deal_talk') {
          const href = webPathForAppLink(control.link);
          return href ? <Link key={control.kind} href={href} className={look} data-testid={`deal.control.${control.kind}`}>{inside}</Link> : null;
        }
        return <button key={control.kind} type="button" onClick={() => { void run(control); }} disabled={working !== null || busy || offline} className={look} data-testid={`deal.control.${control.kind}`}>{inside}</button>;
      })}
      <DecisionSheet onClose={() => setResuming(false)} opened={resuming ? { kind: 'other', name: 'resume', body: (id) => <ResumeBody id={id} dealId={dealId} role={role} onStarted={changed} onClose={() => setResuming(false)} onEdit={() => { void edit(); }} /> } : null} />
      {role === 'seller' ? <SellSheet listingId={selling?.id ?? ''} hidden={selling?.hidden ?? false} ruleId={dealId} open={!!selling} onClose={() => setSelling(null)} onSaved={changed} /> : null}
      {role !== 'poster' ? null : <TaskInstructions gigId={editing?.gigId ?? ''} category={editing?.category} asked={editing?.asked ?? []} open={!!editing} rule={{ id: dealId, revision }} onClose={() => setEditing(null)} onSaved={changed} />}
    </>
  );
}
