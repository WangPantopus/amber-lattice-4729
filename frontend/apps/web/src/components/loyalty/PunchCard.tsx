import { Check, Gift } from 'lucide-react';
import type { LoyaltyProgress, LoyaltySummary } from '@pantopus/api/endpoints/loyalty';

/** How far along a card is: a stamp for each order on a punch card, or a bar towards an amount spent. */
export default function PunchCard({ program, progress }: {
  program: Pick<LoyaltySummary, 'program_kind' | 'target_value'>;
  progress: Pick<LoyaltyProgress, 'progress_value' | 'progress_text'>;
}) {
  const done = Math.min(progress.progress_value, program.target_value);
  if (program.program_kind === 'stamps') {
    return (
      <div role="img" aria-label={progress.progress_text} data-testid="punch-card" data-progress={done}>
        <div className="flex flex-wrap gap-1.5" aria-hidden>
          {Array.from({ length: program.target_value }, (_, index) => {
            const last = index === program.target_value - 1;
            return (
              <span key={index} className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold ${index < done ? 'border-violet-600 bg-violet-600 text-white' : last ? 'border-dashed border-violet-600 bg-app-surface text-violet-700' : 'border-app-border bg-app-surface text-app-text-muted'}`}>
                {index < done ? <Check className="h-4 w-4" strokeWidth={3} /> : last ? <Gift className="h-4 w-4" /> : index + 1}
              </span>
            );
          })}
        </div>
      </div>
    );
  }
  const percent = program.target_value > 0 ? Math.round((done / program.target_value) * 100) : 0;
  return (
    <div role="img" aria-label={progress.progress_text} className="h-2.5 overflow-hidden rounded-full border border-app-border bg-app-surface" data-testid="punch-card" data-progress={done}>
      <div className="h-full rounded-full bg-violet-600" style={{ width: `${percent}%` }} />
    </div>
  );
}
