import { Suspense } from 'react';
import IdentityCheck from '@/components/verify/IdentityCheck';

/** Stripe's check of who somebody is, before it and after it. */
export default function Page() {
  return <Suspense><IdentityCheck /></Suspense>;
}
