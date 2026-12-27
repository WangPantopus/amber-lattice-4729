'use client';

// The ways left to confirm a home (VERIFY2), as rows: under the sheet's main button, and after a check that didn't
// match. The last row is the plain link to "Keeping your address private".

import { useEffect, useRef, type ReactNode } from 'react';
import { Camera, ChevronRight, Hourglass, IdCard, Mail, ShieldCheck, Smartphone, type LucideIcon } from 'lucide-react';
import type { VerifyOptions } from '@pantopus/api';
import { IconTile } from '@/components/archetypes/place';
import { WEB_WAYS, documentWaiting, isOffered, wayHref, type WebWay } from './version2';
import { CONFIRM_ROWS, PRIVATE_ADDRESS_WORDS } from './fastVerifyWords';

const ICONS: Record<WebWay, LucideIcon> = { phone: Smartphone, id: IdCard, document: Camera, landlord: ShieldCheck, mail: Mail };

export function WayRow({ icon, label, sub, muted = false, divided, onClick, testId }: {
  icon: LucideIcon; label: string; sub: string; muted?: boolean; divided: boolean; onClick: () => void; testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={`w-full flex items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-app-hover ${divided ? 'border-t border-app-border-subtle' : ''}`}
    >
      <IconTile icon={icon} tone={muted ? 'muted' : 'sky'} size={34} />
      <span className="flex-1 min-w-0">
        <span className="block text-[14.5px] font-semibold text-app-text -tracking-[0.01em]">{label}</span>
        <span className="block text-[12.5px] text-app-text-secondary mt-0.5 leading-[17px]">{sub}</span>
      </span>
      <ChevronRight size={18} strokeWidth={2.25} aria-hidden className="shrink-0 text-app-text-muted" />
    </button>
  );
}

/** The ways to draw, without the one on the main button or the one just tried. */
export function waysLeft(options: VerifyOptions, without: WebWay | null, documentInReview = false): WebWay[] {
  return WEB_WAYS.filter((way) => way !== without
    && (isOffered(options, way) || (way === 'document' && (documentInReview || documentWaiting(options)))));
}

export default function ConfirmWays({ homeId, options, without = null, documentInReview = false, onOpen, onPrivate, focusPrivate = false, children }: {
  homeId: string;
  options: VerifyOptions;
  without?: WebWay | null;
  /** The person's residency document waits on a reviewer (read from their own claims). */
  documentInReview?: boolean;
  onOpen: (href: string) => void;
  onPrivate: () => void;
  /** Just back from "Keeping your address private": its link has the focus again. */
  focusPrivate?: boolean;
  /** Drawn between the rows and the last, plain link. */
  children?: ReactNode;
}) {
  const ways = waysLeft(options, without, documentInReview);
  const privateLink = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (focusPrivate) privateLink.current?.focus(); }, [focusPrivate]);
  return (
    <div>
      {ways.length ? (
        <div className="bg-app-surface border border-app-border rounded-2xl shadow-sm overflow-hidden">
          {ways.map((way, i) => (way === 'document' && !isOffered(options, 'document') ? (
            <WayRow
              key={way}
              icon={Hourglass}
              label="Document under review"
              sub="A person is reviewing your document. You'll get a notification when it's decided."
              muted
              divided={i > 0}
              onClick={() => onOpen(`/app/homes/${homeId}/verify-residency/submitted?return=place`)}
              testId="place-verify-document-in-review"
            />
          ) : (
            <WayRow
              key={way}
              icon={ICONS[way]}
              label={CONFIRM_ROWS[way].label}
              sub={CONFIRM_ROWS[way].sub}
              muted={way === 'landlord' || way === 'mail'}
              divided={i > 0}
              onClick={() => onOpen(wayHref(homeId, way))}
              testId={`place-verify-${way}`}
            />
          )))}
        </div>
      ) : null}
      {children}
      <button
        ref={privateLink}
        type="button"
        onClick={onPrivate}
        data-testid="place-verify-private"
        className="mt-2 min-h-11 px-0.5 text-left text-[13.5px] font-medium text-app-text-secondary underline-offset-2 hover:text-app-text hover:underline"
      >
        {PRIVATE_ADDRESS_WORDS.link}
      </button>
    </div>
  );
}
