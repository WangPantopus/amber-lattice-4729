import RequestPage from '@/components/book-again/RequestPage';

export const metadata = { title: 'Request · Pantopus' };

export default async function GigRequestPage({ params }: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await params;
  return <RequestPage key={requestId} requestId={requestId} />;
}
