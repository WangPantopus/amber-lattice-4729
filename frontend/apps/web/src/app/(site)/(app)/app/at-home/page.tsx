// Home while they are away (`home_while_away`). The browser's tab and history say only "At home": who looks at this device
// next needn't learn that nobody is there.
import AwayPage from '@/components/homeAway/AwayPage';

export const metadata = { title: 'At home', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string | string[] }> }) {
  const { id } = await searchParams;
  // One page for each trip: nothing of one is ever on the other's.
  const trip = typeof id === 'string' ? id : null;
  return <AwayPage key={trip ?? ''} trip={trip} />;
}
