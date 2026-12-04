'use client';

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';

/**
 * "The switch is off for you" (coord/CONTRACT.md §1): a request only the new screens make answers
 * `403 PULSE_REINVENTED_OFF` once the person's switch is off. The app then re-reads the switch at once and goes back to
 * today's screens, keeping what the person made.
 */
export function isSwitchedOff(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'PULSE_REINVENTED_OFF';
}

/**
 * The new Pulse's reads ask once more after a failure. Never once the switch is off, and never after an answer that
 * refuses the request itself (a 4xx): asked again a second later it is refused again, and the app's own reads don't
 * (lib/query-provider.tsx).
 */
export function retryOnce(count: number, error: unknown): boolean {
  const failure = error as { statusCode?: number; status?: number } | null;
  const status = failure?.statusCode ?? failure?.status;
  if (isSwitchedOff(error) || (typeof status === 'number' && status >= 400 && status < 500)) return false;
  return count < 1;
}

/** Re-read the switch now (every screen that reads it follows). */
export function useRereadSwitch() {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: ['featureFlag', 'pulse_reinvented'] }), [client]);
}
