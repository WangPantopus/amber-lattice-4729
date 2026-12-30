import type { Metadata } from 'next';
import StopEmails from '@/components/crew-day/StopEmails';

// Beside the private links, so the phones' apps leave it to the browser. The token only ever stops emails; it opens no visit.
export const metadata: Metadata = { title: 'Stop these emails | Crew Day', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function StopEmailsPage({ params }: { params: Promise<{ token: string }> }) {
  return <StopEmails token={(await params).token} />;
}
