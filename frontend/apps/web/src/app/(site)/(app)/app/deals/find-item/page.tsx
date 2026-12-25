import { Suspense } from 'react';
import FindItem from '@/components/deals/items/FindItem';

export const metadata = { title: 'Find it for me' };

export default function FindItemPage() {
  return <Suspense><FindItem /></Suspense>;
}
