'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { getAuthToken } from '@pantopus/api';

/** A public page's sign-in buttons; for somebody signed in, the way back to the app in their place. */
export default function SignedInLinks({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getAuthToken()), []);
  if (!signedIn) return <>{children}</>;
  return (
    <Link href="/app/place" className="text-sm font-semibold bg-primary-600 text-white px-4 py-2 rounded-lg hover:bg-primary-700 transition shadow-sm">
      Open Pantopus
    </Link>
  );
}
