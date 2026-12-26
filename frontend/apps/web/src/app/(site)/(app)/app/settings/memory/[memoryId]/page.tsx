// One remembered preference: why, where it is used, and what forgetting it changes (while `deal_learning` is on). Private, and never for
// a search engine.
import type { Metadata } from 'next';
import PreferencePage from '@/components/deals/learn/PreferencePage';

export const metadata: Metadata = { title: 'What Pantopus remembers', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ memoryId: string }> }) {
  const { memoryId } = await params;
  return <PreferencePage key={memoryId} memoryId={memoryId} />;
}
