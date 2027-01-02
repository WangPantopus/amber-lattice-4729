// Which new public tasks are shown to a business (`business_task_leads`), for whoever on its team may send quotes.
import LocalRequestsSettings from '@/components/business/localRequests/LocalRequestsSettings';

export const metadata = { title: 'Local requests' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <LocalRequestsSettings businessId={(await params).id} />;
}
