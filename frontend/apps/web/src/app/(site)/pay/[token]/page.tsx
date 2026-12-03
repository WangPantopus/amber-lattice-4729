import type { Metadata } from 'next';
import PayLinkClient from './PayLinkClient';

// A business's single-use payment link (Wave A, mode 2). A private request: never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Pay', robots: { index: false, follow: false } };

export default async function PayLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PayLinkClient token={token} />;
}
