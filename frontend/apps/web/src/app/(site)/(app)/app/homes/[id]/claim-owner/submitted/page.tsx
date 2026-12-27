'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft, Hourglass, ShieldCheck, Upload, Users } from 'lucide-react';
import { useHomeAccess } from '@/hooks/useHomeAccess';
import { useVerifyOptions } from '@/components/place/fastVerify/useVerifyOptions';
import { isVersion2 } from '@/components/place/fastVerify/version2';

export default function ClaimSubmittedPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const homeId = params.id as string;
  const showParallelNotice = searchParams.get('parallel') === '1';
  const showChallengeNotice = searchParams.get('challenge') === '1';
  // A claim on a Home someone else added gives no way in until it's approved, so its dashboard
  // can't open; My Homes lists the claim ("Check current status").
  const { denied: noHomeAccess } = useHomeAccess(homeId);
  // VERIFY2: the claim's page opens on where the claim stands; this button is for its documents.
  const newer = isVersion2(useVerifyOptions(homeId).data);

  return (
    <div className="min-h-screen bg-app-surface-raised">
      <main className="max-w-xl mx-auto px-4 py-12">
        <Link
          href={noHomeAccess ? '/app/homes' : `/app/homes/${homeId}/dashboard`}
          className="inline-flex items-center gap-1 text-sm text-app-text-secondary hover:text-app-text mb-8"
        >
          <ChevronLeft className="w-4 h-4" />
          {noHomeAccess ? 'Back to My Homes' : 'Back to dashboard'}
        </Link>

        <div className="flex flex-col items-center text-center">
          <div className="w-20 h-20 rounded-full bg-blue-100 dark:bg-blue-950/50 flex items-center justify-center mb-6">
            <Hourglass className="w-10 h-10 text-blue-600 dark:text-blue-400" />
          </div>

          <h1 className="text-2xl font-bold text-app-text mb-3">Check your ownership claim</h1>
          <p className="text-app-text-secondary text-base leading-relaxed mb-2 max-w-sm">
            Open My Homes to check whether your claim and documents were saved and see the latest review status.
          </p>
          <p className="text-sm text-app-text-muted mb-10">Reviews may require additional documentation.</p>

          {showParallelNotice ? (
            <div className="w-full max-w-md flex gap-3 p-4 mb-4 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-left">
              <Users className="w-5 h-5 text-blue-600 dark:text-blue-300 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-blue-800 dark:text-blue-100">
                If another claimant is also in progress for this address, your evidence stays attached to your claim only.
              </p>
            </div>
          ) : null}

          {showChallengeNotice ? (
            <div className="w-full max-w-md flex gap-3 p-4 mb-8 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 text-left">
              <ShieldCheck className="w-5 h-5 text-amber-700 dark:text-amber-300 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-amber-900 dark:text-amber-100">
                Someone already owns this home on Pantopus, so Pantopus reviews your claim. The current owner knows a claim was made, but can’t see your documents.
              </p>
            </div>
          ) : null}

          <div className="flex flex-col gap-3 w-full max-w-xs">
            <Link href="/app/homes" className="flex items-center justify-center py-3 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold">
              Check current status
            </Link>
            <button
              type="button"
              onClick={() => router.push(`/app/homes/${homeId}/claim-owner/evidence${newer ? '?upload=1' : ''}`)}
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl border border-app-border text-app-text font-medium hover:bg-app-surface-sunken"
            >
              <Upload className="w-4 h-4" />
              Review or upload documents
            </button>
            {noHomeAccess ? null : (
              <Link
                href={`/app/homes/${homeId}/dashboard`}
                className="flex items-center justify-center py-3 px-4 rounded-xl border border-app-border text-app-text font-medium hover:bg-app-surface-sunken"
              >
                Back to dashboard
              </Link>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
