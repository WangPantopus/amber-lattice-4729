import type { Metadata } from 'next';
import OrderPage from './OrderPage';

// An order's own page (Wave D): /order/<order id>, or a guest's receipt link /order/<token>. Private to whoever placed it:
// never indexed (here, in next.config.js's headers, and in robots.ts's PRIVATE_PATHS), and its address is told to no one.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your order · Pantopus', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OrderPage id={id} />;
}
