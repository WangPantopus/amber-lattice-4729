'use client';

import { useEffect, useState } from 'react';
import { CircleCheck, Copy, EyeOff, House, Share2 } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { Card, Fact, When, dollars, primaryButton, secondaryButton, aboutPrice, isEstimate } from './parts';
import { copyInvitation, shareInvitation } from './share';

type Shared = Pick<crewDays.CrewDayOffer, 'title' | 'service_label' | 'street_label' | 'date_text' | 'window_text' | 'price_from' | 'price_options' | 'tax_included'> & { share_url: string; crew: crewDays.CrewDayCrew | null };

/** What a neighbor will see, before the link leaves: the public offer and nothing of whoever shares it. */
export default function ShareSheet({ day, open, onClose }: { day: Shared; open: boolean; onClose: () => void }) {
  const [canSend, setCanSend] = useState(false);
  useEffect(() => setCanSend(typeof navigator.share === 'function'), []);
  const price = day.price_from;
  const copy = () => { void copyInvitation(day); onClose(); };
  return (
    <BottomSheet open={open} onClose={onClose} title="Share the invitation" tall>
      <div className="space-y-4 pb-2">
        <Card title="What they'll see">
          <p className="text-base font-bold leading-6 text-app-text">{day.service_label} on {day.street_label}</p>
          <div className="mt-1"><When>{day.date_text}, {day.window_text}</When></div>
          <p className="mt-2 text-sm leading-5 text-app-text-strong">{day.crew?.name}{day.crew && price?.price_cents ? (isEstimate(price) ? '. ' : ', ') : ''}{price?.price_cents ? isEstimate(price) ? aboutPrice(price.price_cents, day.price_options.length > 1) : `from ${dollars(price.price_cents)}${day.tax_included ? ' including tax' : ''}` : ''}</p>
          <p className="mt-2 break-all text-[0.8125rem] leading-5 text-app-text-secondary">{day.share_url.replace(/^https?:\/\//, '')}</p>
        </Card>
        <ul className="space-y-2">
          <Fact icon={CircleCheck}>The public offer, for anyone.</Fact>
          <Fact icon={EyeOff}>Never your address, your price, your visit or your name.</Fact>
          <Fact icon={House}>They check their own price and book their own visit.</Fact>
        </ul>
        <div className="space-y-2">
          {canSend && <button type="button" className={primaryButton} onClick={() => void shareInvitation(day).then((sent) => { if (sent) onClose(); })}><Share2 className="h-4 w-4" aria-hidden />Share the link</button>}
          <button type="button" className={canSend ? secondaryButton : primaryButton} onClick={copy}><Copy className="h-4 w-4" aria-hidden />Copy the link</button>
        </div>
      </div>
    </BottomSheet>
  );
}
