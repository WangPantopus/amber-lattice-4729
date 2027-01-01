import type { Metadata } from 'next';
import AdminRequest from '@/components/crew-day/AdminRequest';

export const metadata: Metadata = { title: 'Match a request | Pantopus' };

export default async function MatchRequestPage({ params }: { params: Promise<{ requestId: string }> }) {
  return <AdminRequest requestId={(await params).requestId} />;
}
