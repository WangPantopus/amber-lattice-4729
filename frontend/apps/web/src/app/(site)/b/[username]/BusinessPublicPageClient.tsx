'use client';

import { useEffect, useState } from 'react';
import type { User } from '@pantopus/types';
import { getAuthToken } from '@pantopus/api';
import BusinessPublicProfile from '@/components/business/BusinessPublicProfile';
import { fetchMe } from '@/lib/me';
import type { PublicBusinessPayload } from '@/lib/site/business';

export default function BusinessPublicPageClient({
  username,
  initialSlug,
  initialData,
}: {
  username: string;
  initialSlug?: string;
  initialData: PublicBusinessPayload | null;
}) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  useEffect(() => {
    (async () => {
      const token = getAuthToken();
      if (!token) return;
      try {
        const me = await fetchMe();
        setCurrentUser(me);
      } catch {
        setCurrentUser(null);
      }
    })();
  }, []);

  return (
    <BusinessPublicProfile
      username={username}
      currentUser={currentUser}
      initialSlug={initialSlug}
      initialData={initialData}
    />
  );
}
