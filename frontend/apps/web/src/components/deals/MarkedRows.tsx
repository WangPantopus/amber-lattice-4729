import { Check, CircleHelp, X } from 'lucide-react';

const MARKS: Record<string, { icon: typeof Check; look: string }> = { yes: { icon: Check, look: 'text-app-success' }, no: { icon: X, look: 'text-red-600' }, unknown: { icon: CircleHelp, look: 'text-app-warning' } };

/** What a bid or an offer includes, line by line, in the server's words. The mark only repeats them. */
export default function MarkedRows({ rows, small = false }: { rows: { key: string; mark: string; text: string }[]; small?: boolean }) {
  return (
    <ul className={`divide-y divide-app-border-subtle border-app-border-subtle ${small ? 'border-t' : 'border-y'}`}>
      {rows.map((row) => {
        const mark = MARKS[row.mark] ?? MARKS.unknown;
        const Icon = mark.icon;
        return <li key={row.key} className={`flex items-center gap-2.5 text-app-text ${small ? 'min-h-[38px] py-1.5 text-[15px] leading-5' : 'min-h-[44px] py-2 text-[16px] leading-6'}`}><Icon aria-hidden className={`h-5 w-5 shrink-0 ${mark.look}`} strokeWidth={2.5} /><span className="min-w-0 break-words">{row.text}</span></li>;
      })}
    </ul>
  );
}
