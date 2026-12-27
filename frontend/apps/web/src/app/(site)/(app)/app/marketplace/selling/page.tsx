import type { Metadata } from 'next';
import SellingPage from '@/components/deals/private/SellingPage';

export const metadata: Metadata = { title: 'Selling', robots: { index: false, follow: false } };

export default function Page() {
  return <SellingPage />;
}
