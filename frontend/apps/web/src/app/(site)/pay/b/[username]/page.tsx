import type { Metadata } from 'next';
import CounterClient from './CounterClient';

// A business's standing counter QR (Wave A, mode 3): a customer pays it the amount they type. Never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Pay at the counter', robots: { index: false, follow: false } };

export default async function CounterPage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  return <CounterClient username={username} />;
}
