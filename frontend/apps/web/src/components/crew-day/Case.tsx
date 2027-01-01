'use client';

import type { ReactNode } from 'react';
import { Copy } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { Card, Photos, Rows, dollars, quietButton } from './parts';
import SentPhotos, { type TakeOut } from './SentPhotos';

type Case = crewDays.CrewDayCase & { kind_label: string; note: string | null; outcome_text?: string | null };
const WHO: Record<string, string> = { you: 'You', crew: 'The crew', household: 'The household', pantopus: 'Pantopus' };

/** Everything said and done about a report, oldest first: what each side reads is the server's. */
export function CaseHistory({ history }: { history: NonNullable<crewDays.CrewDayCase['history']> }) {
  return (
    <ol className="relative space-y-4 border-l-2 border-app-border pl-4">
      {history.map((step, i) => (
        <li key={`${step.at}${i}`} className="relative"><span aria-hidden className={`absolute -left-[1.4375rem] top-1 h-3 w-3 rounded-full border-2 border-app-surface ${i === history.length - 1 ? 'bg-primary-600' : 'bg-app-success-solid'}`} />
          <p className="text-sm font-semibold leading-5 text-app-text">{WHO[step.who] ?? step.who} <span className="text-xs font-normal text-app-text-secondary">{step.at_text}</span></p>
          <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{step.text}</p></li>
      ))}
    </ol>
  );
}

/** The number to name when somebody calls or writes. */
export function CaseNumber({ number }: { number: string }) {
  return <span className="inline-flex flex-wrap items-center justify-end gap-x-2"><span className="tabular-nums">{number}</span><button type="button" aria-label={`Copy case number ${number}`} className={`${quietButton} -my-3 -mr-3`} onClick={() => void navigator.clipboard.writeText(number).then(() => toast.success('Copied.')).catch(() => toast.error('Press and hold the number to copy it.'))}><Copy className="h-4 w-4" aria-hidden />Copy</button></span>;
}
/** A case at a glance: its number, whose turn it is and by when, and who has it at Pantopus. Nothing on an older server. */
export function CaseFacts({ problem, className = '' }: { problem: crewDays.CrewDayCase; className?: string }) {
  const { case_no: number, next, owner_text: owner } = problem;
  if (!number && !next && !owner) return null;
  return (
    <div className={className}><Rows rows={[...(number ? [{ label: 'Case', value: <CaseNumber number={number} /> }] : []), ...(owner ? [{ label: 'Who has it', value: owner }] : []),
      ...(next ? [{ label: 'Next', value: <>{next.text}{next.by_text && <span className="block text-[0.8125rem] font-normal text-app-text-secondary">{next.by_text}</span>}</> }] : [])]} /></div>
  );
}

/** What was reported, as its household wrote it. */
export function CaseReport({ title, problem, photos, quiet = false, className = '', children }: { title: string; problem: Case; photos: crewDays.CrewDayPhoto[]; /** Leaves out what kind of report it is, where nobody made one. */ quiet?: boolean; className?: string; children?: ReactNode }) {
  return (
    <Card title={title} className={className}>
      {!quiet && <p className="text-sm font-semibold leading-5 text-app-text">{problem.kind_label}</p>}
      {problem.note && <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">{problem.note}</p>}
      {photos.length > 0 && <div className="mt-3"><Photos photos={photos} label="Photo from the report" /></div>}
      <CaseFacts problem={problem} className="mt-2" />
      {problem.outcome_text && <p className="mt-3 rounded-xl bg-app-surface-sunken p-3 text-sm leading-5 text-app-text">{problem.outcome_text}</p>}
      {children}
    </Card>
  );
}

/** What the crew offers, or did: the return visit, the lower price line by line, or its own account. */
export function OfferBody({ problem, side, paid, takeOut }: { problem: Case; side: 'household' | 'crew'; /** Whether the visit was charged already, where that is known. */ paid?: boolean; /** For the crew and staff: a photo of the return visit can be taken out. */ takeOut?: TakeOut | null }) {
  const { offer, return: visit } = problem;
  const back = visit?.status === 'reported';
  if (back) return <div className="space-y-3">{visit.note && <p className="whitespace-pre-wrap text-sm leading-5 text-app-text-strong">{visit.note}</p>}<SentPhotos photos={visit.photos} label="Photo of the return visit" lead returning takeOut={takeOut} /></div>;
  if (!offer) return null;
  const total = offer.total_cents;
  // What went back before this offer: without it the sums below don't add up.
  const before = total !== null && problem.original_total_cents && offer.back_cents !== null ? problem.original_total_cents - total - offer.back_cents : 0;
  return (
    <div className="space-y-3">
      {offer.kind === 'finish' && offer.visit_text && <p className="text-[0.9375rem] font-semibold leading-6 text-app-text">{offer.visit_text}, at no extra cost</p>}
      {offer.kind === 'lower_price' && total !== null && (
        <Rows rows={[...(problem.original_total_cents ? [{ label: 'Agreed total', value: dollars(problem.original_total_cents) }] : []), ...(before > 0 ? [{ label: side === 'household' ? 'Already back to your card' : 'Already given back', value: `−${dollars(before)}` }] : []),
          { label: <>{side === 'household' ? 'You pay' : 'They pay'}{offer.tax_cents ? <span className="block text-[0.8125rem] font-normal text-app-text-secondary">Includes {dollars(offer.tax_cents)} sales tax</span> : null}</>, value: dollars(total), strong: true },
          ...(offer.back_cents ? [{ label: side === 'household' ? (paid ? 'Back to your card' : 'Taken off') : 'Taken off, or given back if they paid', value: dollars(offer.back_cents) }] : []), ...(offer.you_keep_cents !== undefined ? [{ label: 'You keep', value: dollars(offer.you_keep_cents) }] : [])]} />
      )}
      {offer.note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}
      <Photos photos={offer.photos} label="Photo from the crew" />
      {offer.answer_by_text && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{offer.answer_by_text}</p>}
    </div>
  );
}
