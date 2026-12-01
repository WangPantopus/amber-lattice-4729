'use client';

// Links and notices (Pulse, reinvented, phase 1 step 8): a Moment's link, `/app/moments/<id>` (shares, notices, chat
// quotes, the assistant), opens the Moment in the one Pulse tab while `pulse_reinvented` is on for the person, and in
// today's Moments tab while it is off. Today's Moments page asks this hook first; the new Pulse opens `?moment=<id>`.

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { usePulseReinvented } from '../usePulseReinvented';
import { useReinventedOn } from './useReinventedOn';

const BASE = '/app/moments';

/**
 * For today's Moments page: true while the person's switch is on and the page is handing over to the new Pulse (it
 * then draws only a holding line). A link that names a person (`?person=`) stays on today's page. Off, unknown or
 * unread: false at once, and today's page is drawn as before.
 */
export function useMomentLinksToPulse(): boolean {
  const on = useReinventedOn(true);
  const path = usePathname() || BASE;
  const params = useSearchParams();
  const router = useRouter();
  const id = path.startsWith(BASE + '/') ? path.slice(BASE.length + 1).split('/')[0] : '';
  const leaving = on && !params?.get('person');
  useEffect(() => {
    if (leaving) router.replace(id ? `/app/feed?moment=${encodeURIComponent(id)}` : '/app/feed');
  }, [leaving, id, router]);
  return leaving;
}

/**
 * For the new Pulse: the Moment a link named (`?moment=<id>`), taken once and cleared from the address. It is cleared
 * only once the server has said the switch is on: the hand-over above may have gone by the answer kept on this device,
 * and if the switch has since gone off the address still names the Moment for `useMomentLinkBack`.
 */
export function useLinkedMoment(open: (id: string) => void) {
  const params = useSearchParams();
  const router = useRouter();
  const id = params?.get('moment') || '';
  const known = usePulseReinvented().data?.enabled === true;
  useEffect(() => {
    if (id) open(id);
  }, [id, open]);
  useEffect(() => {
    if (id && known) router.replace('/app/feed', { scroll: false });
  }, [id, known, router]);
}

/**
 * For /app/feed (PulsePick): a Moment's link handed over here by the answer kept on this device, when the server then
 * says the switch is off. It goes back to today's Moments page, which shows the Moment; the person was left on today's
 * Pulse list and the Moment never opened. Nothing happens while the switch is on or not answered yet.
 */
export function useMomentLinkBack() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params?.get('moment') || '';
  const flag = usePulseReinvented();
  const off = flag.data !== undefined && flag.data.enabled !== true;
  useEffect(() => {
    if (id && off) router.replace(`${BASE}/${encodeURIComponent(id)}`);
  }, [id, off, router]);
}

/** A convergence's link (`/app/feed?sky=<id>`, CONTRACT 8h): opens the piece over Pulse. */
export function useLinkedSky(open: (id: string) => void) {
  const params = useSearchParams();
  const router = useRouter();
  const id = params?.get('sky') || '';
  useEffect(() => {
    if (!id) return;
    open(id);
    router.replace('/app/feed', { scroll: false });
  }, [id, open, router]);
}
