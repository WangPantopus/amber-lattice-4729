'use client';

import { getAuthToken } from '@pantopus/api';
import { refreshMe, setMe, useMe } from '@/lib/me';

/** The signed-in person's phone: whether they proved it, and whether this server can check one (an older one says nothing). */
export function usePhoneProof(enabled = true) {
  const asking = enabled && getAuthToken() !== null;
  const { data: me, isPending } = useMe({ enabled: asking });
  return {
    loading: asking && isPending,
    available: me?.phone_verify_available === true,
    verified: Boolean(me?.phone_verified_at),
    phone: me?.phoneNumber || me?.phone_number || '',
  };
}

/** Every screen that shows the person's phone has the number they just proved. */
export function phoneProved(phone: string, verifiedAt: string): void {
  setMe({ phone_verified_at: verifiedAt, phoneNumber: phone, phone_number: phone });
  void refreshMe();
}
