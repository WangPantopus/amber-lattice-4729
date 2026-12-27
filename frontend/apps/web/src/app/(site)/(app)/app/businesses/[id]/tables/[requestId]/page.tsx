import CafeTables from '@/components/tableRequests/CafeTables';

export const metadata = { title: 'Table request' };

export default async function Page({ params }: { params: Promise<{ id: string; requestId: string }> }) {
  const { id, requestId } = await params;
  return <CafeTables businessId={id} requestId={requestId} />;
}
