import FindWork from '@/components/deals/FindWork';

/** Changing a search. A poster's instructions are changed in their sheet. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <FindWork id={(await params).id} />;
}
