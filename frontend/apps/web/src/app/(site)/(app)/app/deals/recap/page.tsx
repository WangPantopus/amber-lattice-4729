import type { Metadata } from 'next';
import { Suspense } from 'react';
import RecapPage from '@/components/deals/RecapPage';

export const metadata: Metadata = { title: 'Your recap', robots: { index: false, follow: false } };

export default function Page() {
  return <Suspense><RecapPage /></Suspense>;
}
