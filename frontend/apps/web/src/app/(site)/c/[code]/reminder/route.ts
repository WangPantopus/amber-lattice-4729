// ============================================================
// /c/[code]/reminder?tz=… — "Remind me at midnight" on a New Year card's page, "Put it in my calendar" on another's that waits
// for its day: when it opens as an event for the reader's calendar, with an alert as it starts and the card's link in it. An iPhone opens its own "add this event" sheet from it; other
// systems hand the file to their calendar. Nothing is kept here and nobody is told. Never cached or indexed, as the
// card's page isn't (next.config.js); once the card is open, or for any other card, it goes to the card.
// ============================================================

import { APP_WEB_URL } from '@pantopus/utils';
import { icsFor } from '@/components/hub/around-you/calendar';
import { cardOpensHour } from '@/components/mailbox/cards/cardOccasions';
import { cardByCode, cardLink } from '../../../open/_lib/cardLink';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const page = `/c/${encodeURIComponent(code)}`;
  const { mailId } = await cardByCode(code);
  const link = mailId ? await cardLink(mailId, code, new URL(request.url).searchParams.get('tz') ?? undefined) : null;
  const card = link?.day;
  const day = card?.day;
  if (!mailId || !link || !card || !day) return new Response(null, { status: 307, headers: { Location: page } });
  const { from } = link.names;
  const hour = cardOpensHour(card.kind);
  const event = icsFor({
    title: `Open ${from ? `${from}’s` : 'your'} ${card.name}`,
    detail: hour ? 'It opens at 7 a.m.' : 'It opens at midnight.',
    url: `${APP_WEB_URL}${page}`,
    // That hour of the day on whatever clock the phone shows then: when the card opens.
    local: `${day}T${String(hour).padStart(2, '0')}:00`,
    remind: true,
    starts_at: `${day}T00:00:00Z`, ends_at: null, all_day: false, timezone: 'UTC',
  }, `${card.kind.replace('_', '-')}-card-${mailId}`);
  return new Response(event, {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="card.ics"' },
  });
}
