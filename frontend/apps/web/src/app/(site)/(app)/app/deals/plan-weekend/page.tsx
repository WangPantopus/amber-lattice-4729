// "Plan my weekend" (while `deal_learning` is on). Private, and never for a search engine.
import type { Metadata } from 'next';
import PlanWeekend from '@/components/deals/learn/PlanWeekend';

export const metadata: Metadata = { title: 'Plan my weekend', robots: { index: false, follow: false } };

export default function Page() {
  return <PlanWeekend />;
}
