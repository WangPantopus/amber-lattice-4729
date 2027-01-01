'use client';

import { useEffect, useState } from 'react';
import type { User } from '@pantopus/types';
import { AUTH_SESSION_CHANGE_KEY, getAuthToken, onTokenChange } from '@pantopus/api';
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
  // Undefined while checking the session, null only once that check has finished.
  const [currentUser, setCurrentUser] = useState<User | null>();

  useEffect(() => {
    let generation = 0;
    const readViewer = async () => {
      const check = ++generation;
      if (!getAuthToken()) {
        setCurrentUser(null);
        return;
      }
      setCurrentUser(undefined);
      const me = await fetchMe().catch(() => null);
      if (check === generation) setCurrentUser(me);
    };
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === AUTH_SESSION_CHANGE_KEY) void readViewer();
    };
    const unsubscribe = onTokenChange(readViewer);
    window.addEventListener('storage', storage);
    void readViewer();
    return () => {
      generation++;
      unsubscribe();
      window.removeEventListener('storage', storage);
    };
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
