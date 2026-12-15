import type { Metadata } from 'next';
import ClaimReceipt from './ClaimReceipt';

// "Save to Pantopus" in a guest's receipt email (Phase A). Its link carries the claim token, so the page is never
// indexed, counted or named to another site (next.config.js), and takes the token out of the address at once.
export const metadata: Metadata = {
  title: 'Save your receipt',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function ClaimReceiptPage() {
  return <ClaimReceipt />;
}
