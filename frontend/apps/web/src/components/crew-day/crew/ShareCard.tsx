'use client';

import { Copy, ExternalLink, Printer } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import QRCode from '@/components/ui/QRCode';
import { toast } from '@/components/ui/toast-store';
import { printQrCard } from '@/components/money/printQrCard';
import { crewButton, dollars, secondaryButton } from '../parts';
import { shareInvitation } from '../share';

/** The invitation to hand out: its link, and a card with its QR code to print. Never a private link, a price quote or a home. */
export default function ShareCard({ day }: { day: crewDays.CrewDayDetail }) {
  const price = day.price_options.find((o) => !o.needs_look && o.price_cents);
  const going = day.confirmed ? `${day.crew?.name ?? 'The crew'} is coming that day.` : `It goes ahead with ${day.min_homes} homes by ${day.decide_by_text}. No charge if it falls through.`;
  const lines = [`${day.street_label}, ${day.city}`, `${day.date_text}, ${day.window_text}`, ...(day.crew ? [day.crew.name] : [])];
  const below = [...(price?.price_cents ? [`${price.label} homes ${dollars(price.price_cents)}${day.tax_included ? ' including tax' : ''}`] : []), 'Scan to see what\'s included or ask about your home. You can decide later.', going];
  return (
    <div className="space-y-4 pb-4">
      <div className="rounded-2xl border border-app-border bg-white p-5 text-center text-[#132e46]">
        <p className="text-xl font-bold leading-7">{day.service_label}</p>{lines.map((line) => <p key={line} className="text-sm leading-5">{line}</p>)}
        <div id="crew-day-qr" className="my-4 flex justify-center"><QRCode value={day.share_url} size={176} label="QR code that opens the invitation" /></div>
        {below.map((line) => <p key={line} className="text-sm leading-5">{line}</p>)}
      </div>
      <button type="button" className={crewButton} onClick={() => void shareInvitation(day)}><Copy className="h-4 w-4" aria-hidden />Share the link</button>
      <div className="flex gap-2.5"><button type="button" className={secondaryButton} onClick={() => { printQrCard({ codeId: 'crew-day-qr', title: day.service_label, above: lines, below }); }}><Printer className="h-4 w-4" aria-hidden />Print a card</button>
        <a className={secondaryButton} href={day.share_url} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" aria-hidden />Preview</a></div>
      <button type="button" className="w-full break-all text-center text-sm text-app-link" onClick={() => void navigator.clipboard.writeText(day.share_url).then(() => toast.success('Link copied.'))}>{day.share_url}</button>
    </div>
  );
}
