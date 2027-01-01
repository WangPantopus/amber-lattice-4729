'use client';

import { Copy, Eye, Printer, Share2 } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import QRCode from '@/components/ui/QRCode';
import { toast } from '@/components/ui/toast-store';
import { printQrCard } from '@/components/money/printQrCard';
import { StateCard, crewButton, dollars, secondaryButton, ENOUGH_WORK, publicMinimum } from '../parts';
import { shareInvitation } from '../share';
import { useCrewAccess, type CrewScope } from './useCrewAccess';
import PastCustomers from './PastCustomers';

/** The invitation to hand out: one link and code for every home, and a card with it to print. Never a private link, a price quote or a home. */
export default function ShareCard({ day, choose, board, refresh }: { board: CrewScope; day: crewDays.CrewDayDetail; /** Opened to choose who of its past customers hears. */ choose: boolean; refresh: () => Promise<crewDays.CrewDayDetail | null> }) {
  const { current } = useCrewAccess(board.revoke, board.current);
  const prices = day.price_options.filter((o) => !o.needs_look && o.price_cents);
  const lowest = prices.length ? Math.min(...prices.map((o) => o.price_cents ?? 0)) : null;
  const crewName = day.crew?.name ?? 'The crew';
  const minimum = publicMinimum(day);
  const going = day.confirmed === true ? `${crewName} is coming that day.`
    : minimum === null ? day.public_standing?.text?.trim() || ENOUGH_WORK
      : `It goes ahead with ${minimum} homes${day.decide_by_text ? ` by ${day.decide_by_text}` : ''}. No charge if it falls through.`;
  const link = day.share_url.replace(/^https?:\/\//, '');
  const above = [`${day.service_label} on ${day.street_label}, ${day.city}`, `${day.date_text}, ${day.window_text}`,
    ...(lowest ? [`${day.price_options.length > 1 ? 'From ' : ''}${dollars(lowest)}${day.tax_included ? ' including tax' : ''}`] : [])];
  const below = ['Scan to check your price. No account needed.', link, going, 'Booked and paid through Pantopus'];
  const full = day.committed >= day.capacity;
  const copy = async () => {
    if (!current()) return;
    try { await navigator.clipboard.writeText(day.share_url); if (current()) toast.success('Link copied.'); }
    catch { if (current()) toast.info(day.share_url, 15_000); }
  };
  return (
    <div className="space-y-5 pb-4">
      {full && <StateCard tone="neutral" title="The day is full" body="The link keeps working: a home that opens it can join the waitlist." />}
      <section className="space-y-3" aria-labelledby="crew-day-link">
        <h3 id="crew-day-link" className="text-base font-bold leading-6 text-app-text">One link and code for every home</h3>
        <p className="text-sm leading-5 text-app-text-secondary">Send it, print it, or put it on the truck. {day.discoverable ? 'People nearby on Pantopus can find the day too.' : 'Only people with the link see the day.'}</p>
        <button type="button" onClick={copy} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-app-border-strong bg-app-surface px-3 text-left hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-app-business">
          <span className="min-w-0 flex-1 break-all text-[0.9375rem] leading-5 text-app-text">{link}</span><Copy className="h-4 w-4 flex-none text-app-business" aria-hidden /><span className="sr-only">Copy the link</span></button>
        <button type="button" className={crewButton} onClick={() => void shareInvitation({ title: day.title, date_text: day.date_text, window_text: day.window_text, share_url: day.share_url })}><Share2 className="h-4 w-4" aria-hidden />Share the link</button>
        <div className="flex gap-2.5"><button type="button" className={secondaryButton} onClick={() => { printQrCard({ codeId: 'crew-day-qr', title: crewName, above, below }); }}><Printer className="h-4 w-4 flex-none" aria-hidden />Print a card</button>
          <a className={secondaryButton} href={day.share_url} target="_blank" rel="noreferrer"><Eye className="h-4 w-4 flex-none" aria-hidden />Preview<span className="sr-only">, opens in a new window</span></a></div>
      </section>
      {day.can_edit === true && day.can.share === true && day.status === 'open' && !full &&
        <PastCustomers dayId={day.id} businessId={day.business_user_id} choose={choose} board={board} refresh={refresh} />}
      <section className="space-y-3" aria-labelledby="crew-day-printed">
        <h3 id="crew-day-printed" className="text-base font-bold leading-6 text-app-text">The printed card</h3>
        <div className="rounded-2xl border border-app-border bg-white p-5 text-center text-[#132e46]">
          <p className="text-xl font-bold leading-7">{crewName}</p>{above.map((line) => <p key={line} className="text-sm font-medium leading-6">{line}</p>)}
          <div id="crew-day-qr" className="my-4 flex justify-center"><QRCode value={day.share_url} size={176} label="QR code that opens the invitation" /></div>
          {below.map((line, i) => <p key={line} className={`break-words leading-5 ${i ? 'text-[0.8125rem]' : 'text-sm font-semibold'}`}>{line}</p>)}
        </div>
      </section>
    </div>
  );
}
