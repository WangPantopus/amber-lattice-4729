'use client';

import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';

const VERIFIED = new Set(['document_verified', 'government_verified']);

/** On an unverified business's dashboard, behind `business_claim`: find its record or listing and prove it (K1 in claim mode). */
export default function ClaimBanner({ businessId, businessName, verificationStatus, canEdit }: {
  businessId: string;
  businessName: string;
  verificationStatus: string | null | undefined;
  canEdit: boolean;
}) {
  const on = useFeatureFlag('business_claim', { enabled: canEdit && !VERIFIED.has(verificationStatus || '') });
  if (!on || !canEdit || VERIFIED.has(verificationStatus || '')) return null;
  return (
    <div className="mb-5 flex flex-col gap-3 rounded-xl border border-violet-200 bg-violet-50 p-4 sm:flex-row sm:items-center dark:border-violet-500/30 dark:bg-violet-500/10" data-testid="claim-banner">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white">
        <ShieldCheck className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-violet-900 dark:text-violet-200">Prove {businessName} is yours</div>
        <div className="text-sm text-violet-800 dark:text-violet-300">
          Find it in state records or business listings and get the Verified mark, often in about a minute.
        </div>
      </div>
      <Link
        href={`/app/businesses/${businessId}/claim`}
        className="shrink-0 rounded-lg bg-violet-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-violet-700"
        data-testid="claim-banner-open"
      >
        Prove it
      </Link>
    </div>
  );
}
