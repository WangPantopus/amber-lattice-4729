// ============================================================
// /verify-residency — public third-party check for residency letters.
// Every issued letter prints "Enter this code at
// pantopus.com/verify-residency"; this is that page. Server component
// for SEO; the code form is the client child <VerifyResidency/>.
// ============================================================

import type { Viewport } from 'next';
import VerifyResidency from '@/components/place/verify-residency/VerifyResidency';
import { breadcrumbLd, jsonLd } from '@/lib/site/jsonLd';
import { publicPageMetadata } from '@/lib/site/pageMetadata';

export const metadata = publicPageMetadata({
  path: '/verify-residency',
  title: 'Verify a Pantopus residency letter',
  description:
    'Enter the verification code printed on a Pantopus residency letter to confirm it is genuine and still active.',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f6f7f9',
};

export default function VerifyResidencyPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbLd([{ name: 'Verify residency letter', path: '/verify-residency' }])) }}
      />
      <VerifyResidency />
    </>
  );
}
