import type { deals } from '@pantopus/api';
import { Caption, InfoCard, Lines, toneOf } from './parts';

/** What an offer comes to for whoever reads it: their own numbers, which the other person never gets. */
export default function TalkMoney({ money }: { money: (Omit<deals.TalkMoney, 'warnings'> & { warnings: { kind: string; title?: string; line: string }[] }) | null }) {
  if (!money) return null;
  // "Estimated $44 per hour. $66 for 90 minutes…": the first sentence is its title.
  const at = money.line?.indexOf('. ') ?? -1;
  const [title, line] = !money.line ? [null, undefined] : at > 0 && at < 60 ? [money.line.slice(0, at), money.line.slice(at + 2)] : [money.line, undefined];
  return (
    <section className="space-y-2.5" aria-label="Only you see this" data-testid="talk.money">
      <Caption>Only you see this</Caption>
      <Lines rows={money.rows} />
      {title ? <InfoCard tone={toneOf(money.tone)} title={title} line={line} testId="talk.moneyLine" /> : null}
      {money.warnings.map((warning) => <InfoCard key={warning.line} tone="warn" title={warning.title ?? warning.line} line={warning.title ? warning.line : undefined} testId={`talk.warning.${warning.kind}`} />)}
    </section>
  );
}
