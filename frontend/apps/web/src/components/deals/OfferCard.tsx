import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import type { deals } from '@pantopus/api';
import MarkedRows from './MarkedRows';
import { Lines } from './parts';

/** Who made it: always said. An offer Pantopus wrote has its mark as well, for both people. */
export function By({ children, automatic }: { children: ReactNode; automatic: boolean }) {
  return <span className="inline-flex min-w-0 items-center gap-1.5 break-words">{automatic ? <Sparkles aria-hidden className="h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300" /> : null}{children}</span>;
}

/** Why Pantopus did it. Only its own owner has these lines. */
export function OwnReason({ children }: { children: ReactNode }) {
  return <p className="mt-1 break-words text-[14px] leading-5 text-primary-700" data-testid="talk.why"><span className="font-semibold">Only you see this:</span> {children}</p>;
}

/** One offer, whole: who, what changed, the total, the time, what is in it. A yes is only ever under all of this. */
export default function OfferCard({ by, automatic = false, when, offer, title, why = [], headingId, testId }: {
  by: string; automatic?: boolean; when?: string; offer: deals.TalkOffer; /** "Alex answered", over the offer as it stands then. */ title?: string; why?: string[]; headingId?: string; testId?: string;
}) {
  return (
    <article className="rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid={testId}>
      <div className="flex flex-col">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[14px] leading-5 text-app-text-secondary"><By automatic={automatic}>{by}</By>{when ? <span>{when}</span> : null}</p>
        {title ? <p className="mt-1 text-[16px] font-semibold leading-6 text-app-text">{title}</p> : null}
        {/* Read out before the total, drawn under it. */}
        {offer.changes.length ? <ul className="order-2 mt-0.5 space-y-0.5" aria-label="What changed" data-testid="offer.changes">{offer.changes.map((change) => <li key={change} className="break-words text-[15px] font-semibold leading-6 text-primary-700">{change}</li>)}</ul> : null}
        <h3 id={headingId} className="order-1 mt-1 text-[26px] font-bold leading-8 tracking-tight text-app-text">{offer.price_line}</h3>
      </div>
      {why.map((line) => <OwnReason key={line}>{line}</OwnReason>)}
      {offer.time_line ? <p className="mt-2.5 break-words text-[16px] leading-6 text-app-text" data-testid="offer.time">{offer.time_line}</p> : <p className="mt-2.5 text-[15px] leading-6 text-app-text-secondary" data-testid="offer.time">No time said yet</p>}
      {offer.rows.length ? <div className="mt-2"><MarkedRows rows={offer.rows} small /></div> : null}
      {offer.extras.length ? <div className="mt-3"><p className="mb-1.5 text-[14px] leading-5 text-app-text-secondary">Part of the total</p><Lines rows={offer.extras} /></div> : null}
    </article>
  );
}
