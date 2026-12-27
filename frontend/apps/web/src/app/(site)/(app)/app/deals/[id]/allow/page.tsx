import AllowPage from '@/components/deals/hold/AllowPage';
import ChangeHours from '@/components/deals/hold/ChangeHours';

/** What Pantopus may reserve and hold by itself for one search; with ?change=hours the hours of what they allowed. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ change?: string | string[] }> }) {
  const [{ id }, { change }] = await Promise.all([params, searchParams]);
  return change === 'hours' ? <ChangeHours dealId={id} /> : <AllowPage dealId={id} />;
}
