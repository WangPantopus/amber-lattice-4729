import { Suspense } from 'react';
import EditDeal from '@/components/deals/EditDeal';

/** Changing a search, for work or for an item. A poster's and a seller's instructions are changed in their sheet. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense><EditDeal id={(await params).id} /></Suspense>;
}
