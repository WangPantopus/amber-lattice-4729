'use client';

// The verify sheet with one main button (VERIFY2): "Confirm I live here", then the other ways, then the owner's own
// check. VerifyPromptSheet draws it only when verify-options answered version 2.

import { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { VerifyOptions } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { HIT_AREA, IconTile } from '@/components/archetypes/place';
import ConfirmWays, { waysLeft } from './ConfirmWays';
import OwnerRow from './OwnerRow';
import PrivateAddress from './PrivateAddress';
import { isOffered, mainWay, wayHref } from './version2';
import { CONFIRM_WORDS, FAST_VERIFY_WORDS } from './fastVerifyWords';

const TITLE_ID = 'confirm-home-title';
const overline = 'text-[11px] font-bold uppercase tracking-[0.08em] text-app-text-muted mb-2 px-0.5';

export default function ConfirmSheet({ open, onClose, homeId, address, verifyOptions, documentInReview, onOpen }: {
  open: boolean;
  onClose: () => void;
  homeId: string;
  address: string;
  verifyOptions: VerifyOptions;
  documentInReview: boolean;
  onOpen: (href: string) => void;
}) {
  const [view, setView] = useState<'ways' | 'private' | 'back'>('ways');
  useEffect(() => { if (!open) setView('ways'); }, [open]);
  if (view === 'private') {
    return (
      <BottomSheet open={open} onClose={onClose} labelledBy={TITLE_ID}>
        <PrivateAddress homeId={homeId} onAdd={onOpen} titleId={TITLE_ID} level="h2" onBack={() => setView('back')} />
      </BottomSheet>
    );
  }

  const main = mainWay(verifyOptions);
  // A bill a person reads takes longer than the sheet's minute.
  const byAPerson = main === 'document' && verifyOptions.options.some((o) => o.id === 'document' && o.fast === false);
  const others = waysLeft(verifyOptions, main, documentInReview);
  const owner = verifyOptions.owner && verifyOptions.owner.state !== 'confirmed' ? verifyOptions.owner : null;
  const footer = (
    <div className="text-center">
      <button type="button" onClick={onClose} className="w-full h-[48px] rounded-xl text-primary-600 dark:text-primary-300 font-semibold text-base hover:bg-app-hover transition-colors">
        {FAST_VERIFY_WORDS.notNow}
      </button>
      <p className="mt-1 text-[12.5px] text-app-text-secondary">{FAST_VERIFY_WORDS.toolsEitherWay}</p>
    </div>
  );

  return (
    <BottomSheet open={open} onClose={onClose} footer={footer} labelledBy={TITLE_ID}>
      <div data-testid="confirm-sheet">
        <div className="flex items-center gap-3 mb-3">
          <IconTile icon={ShieldCheck} tone="home" size={38} />
          <div className="flex-1 min-w-0">
            <h2 id={TITLE_ID} className="text-lg font-bold text-app-text -tracking-[0.02em] leading-tight">{CONFIRM_WORDS.sheetTitle}</h2>
            <p className="text-[13px] text-app-text-secondary mt-0.5 truncate">{address}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`w-[30px] h-[30px] shrink-0 rounded-full bg-app-surface-sunken text-app-text-secondary hover:bg-app-hover flex items-center justify-center transition-colors ${HIT_AREA.s30}`}
          >
            <X size={16} strokeWidth={2.5} />
          </button>
        </div>
        {main ? <p className="text-[14px] text-app-text-secondary leading-[20px] mb-4">{byAPerson ? CONFIRM_WORDS.sheetBodyByAPerson : CONFIRM_WORDS.sheetBody}</p> : null}
        {main && isOffered(verifyOptions, main) ? (
          <button
            type="button"
            onClick={() => onOpen(wayHref(homeId, main))}
            data-testid="confirm-i-live-here"
            className="mb-5 w-full h-[52px] rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold text-base -tracking-[0.01em] flex items-center justify-center gap-2 shadow-sm transition-colors"
          >
            <ShieldCheck size={17} strokeWidth={2.25} aria-hidden />
            {CONFIRM_WORDS.main}
          </button>
        ) : null}
        {others.length ? <div className={overline}>{main ? CONFIRM_WORDS.otherWays : 'Ways to confirm'}</div> : null}
        <ConfirmWays
          homeId={homeId}
          options={verifyOptions}
          without={main}
          documentInReview={documentInReview}
          onOpen={onOpen}
          onPrivate={() => setView('private')}
          focusPrivate={view === 'back'}
        >
          {owner ? (
            <div className="mt-5">
              <div className={overline}>If you own this home</div>
              <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm overflow-hidden">
                <OwnerRow homeId={homeId} owner={owner} onOpen={onOpen} />
              </div>
            </div>
          ) : null}
        </ConfirmWays>
      </div>
    </BottomSheet>
  );
}
