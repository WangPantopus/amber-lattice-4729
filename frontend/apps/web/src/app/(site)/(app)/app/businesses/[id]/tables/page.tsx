// A café's table requests (`table_requests`), for whoever on its team may answer them.
import CafeTables from '@/components/tableRequests/CafeTables';

export const metadata = { title: 'Table requests' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CafeTables businessId={(await params).id} />;
}
