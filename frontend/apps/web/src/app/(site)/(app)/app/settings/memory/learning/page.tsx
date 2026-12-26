// What Pantopus can learn from, each source with a toggle of its own (while `deal_learning` is on). Private, and never for a search engine.
import type { Metadata } from 'next';
import LearningPage from '@/components/deals/learn/LearningPage';

export const metadata: Metadata = { title: 'What I can learn from', robots: { index: false, follow: false } };

export default function Page() {
  return <LearningPage />;
}
