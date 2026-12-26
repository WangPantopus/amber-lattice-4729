'use client';

// "Sell with Pantopus" over the form for a listing (04A; contract 07, section 8): nothing is posted and nothing is turned on
// until "Post listing", after what everyone will see and what only the seller sees have stood apart from each other. The
// least isn't kept with the listing's draft.

import { useEffect, useState } from 'react';
import { dealItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Caption, InfoCard, Lines, Note, SheetButtons } from '../parts';
import { useReadBack, type Allowed } from '../Permission';
import { useHeld } from '../useHeld';
import { OFFLINE_NOT_SENT } from '../words';
import { NO_SELL, sellTerms, sellWrong, type SellDraft } from './sell';
import SellForm from './SellForm';

/** What was read, to turn on once the listing is there. */
export interface Selling { draft: SellDraft; terms: dealItems.SellerTerms; shown: Allowed }

export default function SellDraftSheet({ open, listing, photos, lines, description, onClose, onPost, posting, blocked }: {
  open: boolean; listing: dealItems.ListingDraft; photos: string | null;
  /** The listing as everyone will read it. */
  lines: { label: string; value: string }[]; description: string;
  onClose: (draftSaved: boolean) => void; onPost: (selling: Selling) => void; posting: boolean; /** What the form still needs before it can be posted. */ blocked: string | null;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState<SellDraft>(NO_SELL);
  const [view, setView] = useState<'form' | 'review'>('form');
  const [known, setKnown] = useState<{ zone: string | null; negotiable: boolean; automatic: boolean }>({ zone: null, negotiable: true, automatic: true });
  const held = useHeld(view);
  const loading = listing.handoff?.loading ?? null;
  // Who loads was said on the form already.
  useEffect(() => { if (open) { setView('form'); setDraft((now) => (now.loading === 'open' && loading ? { ...now, loading } : now)); } }, [open, loading]);
  const terms = sellTerms(draft, known.zone, known);
  const readable = !Object.keys(sellWrong(draft)).some((key) => key !== 'autoFrom');
  const back = useReadBack(open && readable ? JSON.stringify([listing, terms]) : null, () => dealItems.previewSellDraft(listing, terms));
  const { read } = back;
  useEffect(() => {
    if (!read) return;
    const next = { zone: read.terms.zone ?? null, negotiable: read.levels.some((level) => level.id === 'negotiate' && level.offered), automatic: read.automatic?.offered ?? false };
    setKnown((now) => (now.zone === next.zone && now.negotiable === next.negotiable && now.automatic === next.automatic ? now : next));
  }, [read]);
  const review = (id: string) => (read ? (
    <div className="space-y-4" data-testid="sellReview">
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">Review listing</p>
        <h2 id={id} tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none">{listing.title}</h2>
      </div>
      <Caption>Everyone sees this</Caption>
      <Lines rows={lines} testId="sellReview.public" />
      {description.trim() ? <p className="whitespace-pre-line break-words px-1 text-[15px] leading-6 text-app-text">{description.trim()}</p> : null}
      <Caption>Only you see this</Caption>
      <Lines rows={read.summary.filter((row) => !['Who can see it', 'Asking price'].includes(row.label))} testId="sellReview.private" />
      <Note>{read.others_see}</Note>
      <InfoCard title={read.terms.auto ? 'I accept only what you allowed.' : 'You accept.'} line={`I’ll start when you post it. ${read.ends_line}`} />
      <SheetButtons>
        {blocked ? <InfoCard tone="warn" title={blocked} status testId="sellReview.blocked" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        <button type="button" onClick={() => onPost({ draft, terms, shown: read })} disabled={posting || offline || held || !!blocked || !back.settled} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="sellReview.post">{posting ? 'Posting…' : 'Post listing'}</button>
        <button type="button" onClick={() => setView('form')} disabled={posting} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="sellReview.back">Change something</button>
      </SheetButtons>
    </div>
  ) : null);
  return (
    <DecisionSheet onClose={() => { if (!posting) onClose(false); }} opened={!open ? null : {
      kind: 'other', name: `sell-draft:${view}`, body: (id) => (view === 'review' && read ? review(id) : (
        <SellForm id={id} title={listing.title} photos={photos} draft={draft} onChange={(part) => setDraft((now) => ({ ...now, ...part }))} back={back} yes="Review listing" no="Save draft"
          start="I’ll start when you post the listing." working={false} failure={null} onYes={() => setView('review')} onNo={() => onClose(true)} />
      )),
    }} />
  );
}
