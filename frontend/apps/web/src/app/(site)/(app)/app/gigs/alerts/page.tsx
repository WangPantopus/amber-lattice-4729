import TaskAlerts from '@/components/gig-browse/TaskAlerts';

export const metadata = { title: 'Task alerts' };

/** One alert for several kinds of work (`?alert=` opens one that is saved). */
export default async function Page({ searchParams }: { searchParams: Promise<{ alert?: string | string[] }> }) {
  const { alert } = await searchParams;
  return <TaskAlerts alertId={typeof alert === 'string' ? alert : null} />;
}
