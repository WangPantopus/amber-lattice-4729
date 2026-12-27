'use client';

// A return link can be reopened after a review, or without a submission.
// It says "We're reading your document" only when the saved claim says so, and points to My Homes otherwise.

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, Hourglass, Mail, Upload } from 'lucide-react';
import { placeHomeQuery } from '@/components/archetypes/place';
import { useResidencyProgress } from '@/components/homes/useResidencyProgress';
import { billInReview, myClaimsQuery } from '@/lib/myHomes';

export default function VerifyResidencySubmittedPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const homeId = params?.id ?? '';
  const returnQuery = searchParams?.get('return') === 'place' ? '?return=place' : '';
  const backHref = returnQuery ? `/app/place${placeHomeQuery(homeId)}` : `/app/homes/${homeId}/dashboard`;

  const inReview = !!billInReview(useQuery(myClaimsQuery()).data, homeId);
  const mailAvailable = useResidencyProgress(homeId).progress?.mail_available === true;

  return (
    <div className="min-h-screen bg-app-surface-raised">
      <main className="max-w-xl mx-auto px-4 py-12">
        <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-app-text-secondary hover:text-app-text mb-8">
          <ChevronLeft className="w-4 h-4" />
          Back
        </Link>

        <div className="flex flex-col items-center text-center">
          <div className="w-20 h-20 rounded-full bg-blue-100 dark:bg-blue-950/50 flex items-center justify-center mb-6">
            <Hourglass className="w-10 h-10 text-blue-600 dark:text-blue-400" />
          </div>

          <h1 className="text-2xl font-bold text-app-text mb-3">{inReview ? 'We’re reading your document' : 'Check where your request stands'}</h1>
          <p className="text-app-text-secondary text-base leading-relaxed mb-10 max-w-sm">
            {inReview ? 'A person at Pantopus checks it, and we’ll let you know. You don’t need to send it again.' : 'My Homes shows the latest answer.'}
          </p>

          <div className="flex flex-col gap-3 w-full max-w-xs">
            <Link href="/app/homes" className="flex items-center justify-center py-3 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold">
              Open My Homes
            </Link>
            <button
              type="button"
              onClick={() => router.push(`/app/homes/${homeId}/verify-residency${returnQuery}`)}
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl border border-app-border text-app-text font-medium hover:bg-app-surface-sunken"
            >
              <Upload className="w-4 h-4" />
              {inReview ? 'See what you sent' : 'Send a document'}
            </button>
            {mailAvailable && <button
              type="button"
              onClick={() => router.push(`/app/homes/${homeId}/verify-postcard${returnQuery}`)}
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl border border-app-border text-app-text font-medium hover:bg-app-surface-sunken"
            >
              <Mail className="w-4 h-4" />
              Also mail me a code
            </button>}
            <Link href={backHref} className="flex items-center justify-center py-3 px-4 text-sm text-app-text-secondary hover:text-app-text">
              Back to your place
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
