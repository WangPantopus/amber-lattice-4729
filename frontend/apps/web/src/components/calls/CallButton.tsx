'use client';

import { useQuery } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import * as api from '@pantopus/api';
import type { calls } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';

export type CallPerson = calls.VoiceCall['other'];

/** The other person, as calls name them, when this pair may call each other; null when not, or while asking. The server
 * decides, and says no while it has no relay. */
export function useCallable(userId: string | null | undefined): CallPerson | null {
  const { data } = useQuery({
    queryKey: ['calls', 'availability', userId],
    queryFn: () => api.calls.getAvailability(userId!),
    enabled: Boolean(userId),
    staleTime: 60_000,
    retry: false,
  });
  return data?.can_call ? data.person ?? null : null;
}

/** Calls someone. The calling code comes with the first call. */
export async function callPerson(person: CallPerson) {
  try {
    const { startCall } = await import('./callStore');
    await startCall(person);
  } catch {
    toast.error("Couldn't start the call. Check your connection and try again.");
  }
}

/** The phone button in the header of a one-to-one chat. Nothing where the two can't call each other. */
export default function CallButton({ otherUserId }: { otherUserId: string }) {
  const person = useCallable(otherUserId);
  if (!person) return null;
  return (
    <button type="button" onClick={() => void callPerson(person)} aria-label={`Call ${person.name}`} title="Voice call" data-testid="chat-call"
      className="p-1 text-app-muted hover:text-app-text-strong">
      <Phone className="h-5 w-5" aria-hidden />
    </button>
  );
}
