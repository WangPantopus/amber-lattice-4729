'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { businessMoney } from '@pantopus/api';
import { businessAccessQuery } from '@/components/business/useBusinessData';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';

const WAY = 'mt-5 flex h-10 w-full items-center justify-center rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700';

/**
 * What a payment link waits for, until Pantopus has verified the business and its page is published: the way there for
 * whoever may do it, whom to ask for everybody else. Said before anything is filled in; the server refuses the link.
 */
export default function VerifiedFirst({ businessId }: { businessId: string }) {
  // Which of the two is missing: the counter's code says whether the business is verified.
  const qr = useQuery({ queryKey: ['business-counter-qr', businessId], queryFn: () => businessMoney.getCounterQr(businessId), retry: false });
  const { data: access } = useQuery(businessAccessQuery(businessId));
  const mayEdit = Boolean(access?.hasAccess && (access.isOwner || access.permissions.includes('profile.edit')));
  const unpublished = qr.data?.verified === true;
  const canProve = useFeatureFlag('business_claim', { enabled: mayEdit && !unpublished });
  if (!qr.isFetched) return <p role="status" className="text-sm text-app-text-secondary">One moment…</p>;
  return (
    <>
      <p className="text-base font-semibold text-app-text">{unpublished ? 'Publish your page first' : 'Get verified first'}</p>
      <p className="mt-2 text-sm text-app-text-secondary">
        {unpublished
          ? 'Your business is verified. Payment links work once its page is published, so people can see who is asking.'
          : 'Payment links come only from businesses Pantopus has verified, with a published page, so people know who is asking.'}
      </p>
      {!mayEdit ? (
        access && <p className="mt-4 text-sm font-medium text-app-text">Ask the business owner to {unpublished ? 'publish the page' : 'verify the business'}.</p>
      ) : unpublished ? (
        <Link href={businessTabHref(businessId, 'profile')} className={WAY}>Go to your page</Link>
      ) : canProve ? (
        <Link href={`/app/businesses/${businessId}/claim`} className={WAY}>Verify your business</Link>
      ) : null}
    </>
  );
}
