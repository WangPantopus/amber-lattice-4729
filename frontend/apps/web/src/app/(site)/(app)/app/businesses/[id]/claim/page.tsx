'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { useQuery } from '@tanstack/react-query';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import ClaimFlow from '@/components/business/claim/ClaimFlow';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { businessDashboardPath } from '@/components/business/workspaceTabs';

// K1–K6 in claim mode: prove an existing business from its dashboard's banner (`business_claim`).
export default function BusinessClaimPage() {
  const router = useRouter();
  const params = useParams();
  const businessId = String(params.id || '');
  const claim = useFeatureFlagState('business_claim');
  const [name, setName] = useState<string | null>(null);
  // Proving acts for the business (the claim routes need profile.edit), as the dashboard's banner does.
  const { data: access, isFetched: accessFetched } = useQuery(businessAccessQuery(businessId));
  const canProve = !!access?.hasAccess && (access.isOwner || access.permissions.includes('profile.edit'));

  useEffect(() => {
    let live = true;
    api.businesses.getBusiness(businessId)
      .then((res) => { if (live) setName(res.business?.name || ''); })
      .catch(() => { if (live) setName(''); });
    return () => { live = false; };
  }, [businessId]);

  const dashboard = businessDashboardPath(businessId);
  if (!claim.isFetched || name === null || !accessFetched) return <div className="min-h-screen bg-app-surface-raised" />;
  if (!canProve) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 text-sm text-app-text-secondary" data-testid="claim-not-allowed">
        Your role can&apos;t prove this business. Ask the business owner. <Link href={dashboard} className="text-violet-700 hover:underline">Back to the business</Link>
      </div>
    );
  }
  if (!claim.enabled) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 text-sm text-app-text-secondary">
        This isn&apos;t available yet. <Link href={dashboard} className="text-violet-700 hover:underline">Back to your business</Link>
      </div>
    );
  }
  return (
    <ClaimFlow
      mode="claim"
      businessId={businessId}
      businessName={name}
      initialQuery={name}
      onManual={() => router.push(dashboard)}
      onExit={() => router.push(dashboard)}
      onDone={() => router.push(dashboard)}
    />
  );
}
