import AllowPage from '@/components/deals/hold/AllowPage';

/** What Pantopus may reserve and hold by itself for one search. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <AllowPage dealId={(await params).id} />;
}
