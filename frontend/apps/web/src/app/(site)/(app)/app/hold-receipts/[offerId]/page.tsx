import ReceiptPage from '@/components/deals/hold/ReceiptPage';

/** "See permission and receipt": one purchase that Pantopus reserved by itself. */
export default async function Page({ params }: { params: Promise<{ offerId: string }> }) {
  return <ReceiptPage offerId={(await params).offerId} />;
}
