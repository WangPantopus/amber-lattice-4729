// A table asked for at a café on Pantopus (`table_requests`). It stays open to whoever asked until it is over, also when
// the switch goes off meanwhile.
import TablePage from '@/components/tableRequests/TablePage';

export const metadata = { title: 'Your table' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <TablePage id={(await params).id} />;
}
