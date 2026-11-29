// ============================================================
// /verify-claim — public third-party check for residency CLAIMS.
// Every shared claim links to /verify-claim/[code]; this bare page is
// the type-the-code fallback. Server component for SEO; the code form
// is the client child <VerifyClaim/>.
// ============================================================

import type { Viewport } from 'next';
import VerifyClaim from '@/components/place/verify-claim/VerifyClaim';
import { breadcrumbLd, jsonLd } from '@/lib/site/jsonLd';
import { publicPageMetadata } from '@/lib/site/pageMetadata';

export const metadata = publicPageMetadata({
  path: '/verify-claim',
  title: 'Verify a Pantopus residency claim',
  description:
    'Enter the code on a Pantopus residency claim to confirm it is genuine — checked live against the holder’s current address verification.',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f6f7f9',
};

export default function VerifyClaimPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbLd([{ name: 'Verify residency claim', path: '/verify-claim' }])) }}
      />
      <VerifyClaim />
    </>
  );
}
