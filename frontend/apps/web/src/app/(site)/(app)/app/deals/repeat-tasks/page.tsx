// A poster's instructions for each new task they post (while `deal_learning` is on). Private, and never for a search engine.
import type { Metadata } from 'next';
import RepeatTasks from '@/components/deals/learn/RepeatTasks';

export const metadata: Metadata = { title: 'Repeat for new tasks', robots: { index: false, follow: false } };

export default function Page() {
  return <RepeatTasks />;
}
