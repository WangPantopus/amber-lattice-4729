import { Suspense } from 'react';
import FindItem from '@/components/deals/items/FindItem';

export const metadata = { title: 'Buy with Pantopus' };

export default function FindItemPage() {
  return <Suspense><FindItem /></Suspense>;
}
