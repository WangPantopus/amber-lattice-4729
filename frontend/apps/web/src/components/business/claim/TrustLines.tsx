'use client';

import { AlertCircle, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { checkedOnText, responseDate, type TrustLine } from './claimApi';

/** Licence, bond and insurance lines, each with good / ends soon / bad, and the source's date under them. */
export default function TrustLinesList({ lines, testId = 'claim-official-lines' }: { lines: TrustLine[]; testId?: string }) {
  const sources = Array.from(new Map(lines.map((l) => [`${l.source_label}|${l.checked_on}`, l])).values());
  return (
    <div className="rounded-xl border border-app-border bg-app-surface" data-testid={testId}>
      <ul className="divide-y divide-app-border px-4">
        {lines.map((line, i) => {
          const Icon = line.state === 'bad' ? AlertCircle : line.state === 'warn' ? Clock : CheckCircle2;
          const color = line.state === 'bad' ? 'text-red-600 dark:text-red-400' : line.state === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-green-700 dark:text-green-400';
          const [first, ...rest] = line.text.split(' · ');
          return (
            <li key={`${line.kind}-${i}`} className="flex gap-3 py-3" data-testid="trust-line" data-state={line.state}>
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-label={line.state === 'bad' ? 'Problem' : line.state === 'warn' ? 'Ends soon' : 'Good'} />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-app-text">{line.kind === 'licence' ? first : line.text}</div>
                {line.kind === 'licence' && rest.length > 0 && <div className={`text-sm ${line.state === 'good' ? 'text-app-text-secondary' : color}`}>{rest.join(' · ')}</div>}
                {line.response?.text && (
                  <p className="mt-1.5 border-l-2 border-app-border pl-2.5 text-sm text-app-text-secondary" data-testid="trust-line-response">
                    <span className="font-medium text-app-text-strong">The business says{responseDate(line.response.at) ? `, ${responseDate(line.response.at)}` : ''}:</span> {line.response.text}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2 border-t border-app-border px-4 py-2.5">
        {sources.map((s) => (
          <span key={`${s.source_label}-${s.checked_on}`} className="inline-flex items-center gap-1 text-xs text-app-text-secondary">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {s.source_label}{checkedOnText(s.checked_on) ? ` · checked ${checkedOnText(s.checked_on)}` : ''}
          </span>
        ))}
      </div>
    </div>
  );
}
