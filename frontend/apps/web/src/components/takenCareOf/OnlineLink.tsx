'use client';

import type { ComponentProps, MouseEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from '@/components/ui/toast-store';
import { isOnline } from '@/lib/connectivity';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';

/**
 * A link that doesn't lead to the browser's own error page without a connection. One thing on Taken care of opens beside its
 * list from what that page already has; anything else says why it can't open, in place.
 */
export default function OnlineLink({ onClick, href, ...rest }: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }) {
  const router = useRouter();
  const withoutConnection = () => {
    if (href.startsWith(`${TAKEN_CARE_OF_PATH}/`) && window.location.pathname.startsWith(TAKEN_CARE_OF_PATH) && !href.endsWith('/earlier')) window.history.pushState(null, '', href);
    else toast.info('You’re offline. This opens once you’re connected again.');
  };
  const press = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || (isOnline() && navigator.onLine)) return;
    event.preventDefault();
    if (!isOnline()) { withoutConnection(); return; }
    // Only the browser says so, and nobody has checked yet: some setups report it wrongly.
    fetch(`/favicon.ico?online=${Date.now()}`, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout?.(3000) }).then(() => router.push(href), withoutConnection);
  };
  return <Link href={href} onClick={press} {...rest} />;
}
