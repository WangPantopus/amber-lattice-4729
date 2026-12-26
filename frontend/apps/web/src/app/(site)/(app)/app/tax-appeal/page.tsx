import type { Metadata } from 'next';
import { Suspense } from 'react';
import TaxAppealPage from '@/components/taxAppeal/TaxAppealPage';

export const metadata: Metadata = { title: 'Tax appeal' };

export default function Page() {
  return <Suspense><TaxAppealPage /></Suspense>;
}
