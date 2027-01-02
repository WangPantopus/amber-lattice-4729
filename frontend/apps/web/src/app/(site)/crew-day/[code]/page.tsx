import type { Metadata } from 'next';
import Link from 'next/link';
import type { crewDays } from '@pantopus/api';
import { fetchPublicJson, readFailed } from '@/lib/publicShare';
import Invitation from '@/components/crew-day/Invitation';
import PublicFrame from '@/components/crew-day/PublicFrame';
import { primaryButton, secondaryButton } from '@/components/crew-day/parts';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ code: string }> };
const read = async ({ params }: Props) => {
  const { code } = await params;
  // A code is eight characters with no look-alikes; anything else is not one of ours.
  if (!/^[a-hjkmnp-z2-9]{8}$/.test(code)) return { data: null, status: 404 };
  return fetchPublicJson<crewDays.CrewDayInvitation>(`/api/crew-days/public/${code}`, { noStore: true });
};

/** Whoever gets the link sees the service, the street and the date. It isn't listed for search: the crew shares it. */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { data: day } = await read(props);
  const robots = { index: false, follow: false };
  if (!day) return { title: 'Crew Day | Pantopus', robots };
  const title = `${day.service_label} on ${day.street_label}, ${day.city}`;
  const price = day.price_from?.price_cents ? `${day.price_from.label} homes ${day.price_from.price_convention === 'tax_added' ? 'about ' : ''}${(day.price_from.price_cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: day.price_from.price_cents % 100 ? 2 : 0 })}${day.price_from.price_convention === 'tax_added' ? ' with tax' : day.tax_included ? ' including tax' : ''}. ` : '';
  const description = `${day.date_text}, ${day.window_text}. ${price}See what's included or ask about your home. You can decide later.`;
  return { title: `${title} | Pantopus`, description, robots, openGraph: { title, description, type: 'website', siteName: 'Pantopus' }, twitter: { card: 'summary', title, description } };
}

export default async function CrewDayPage(props: Props) {
  const { data: day, status } = await read(props);
  if (day) return <Invitation day={day} />;
  const failed = readFailed(status);
  return (
    <PublicFrame signInTo="/app/crew-days">
      <div className="mx-auto w-full max-w-sm space-y-4 px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-app-text">{failed ? "We couldn't open this invitation" : "This Crew Day isn't available"}</h1>
        <p className="text-sm leading-5 text-app-text-secondary">{failed ? 'Something went wrong on our side. Try again in a moment.' : 'The link may be mistyped, or the crew may not have opened the day yet. Ask whoever shared it.'}</p>
        {failed ? <a href="" className={primaryButton}>Try again</a> : (
          <>
            <Link href="/crew-day" className={primaryButton}>How Crew Days work</Link>
            <Link href="/app/crew-days" className={secondaryButton}>Open my visit</Link>
            <p className="text-[0.8125rem] leading-5 text-app-text-secondary">Booked without an account? Your visit opens from the emails we sent you.</p>
          </>
        )}
      </div>
    </PublicFrame>
  );
}
