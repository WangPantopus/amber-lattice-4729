import type { Metadata } from 'next';
import LinkAgain from '@/components/crew-day/LinkAgain';

// The way back for a guest who lost the mail. Beside the private links, so the phones' apps leave it to the browser.
export const metadata: Metadata = { title: 'Get back to your visit | Crew Day', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function FindVisitPage() {
  return <LinkAgain />;
}
