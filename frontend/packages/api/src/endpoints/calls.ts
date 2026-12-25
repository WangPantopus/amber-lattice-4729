// ============================================================
// VOICE CALLS between two people, started from their chat. backend/routes/calls.js.
// How the two devices connect goes over the socket (call:attach, call:signal): apps/web/src/components/calls.
// ============================================================

import { get as read, post } from '../client';

export type CallState = 'ringing' | 'active' | 'ended';
export type CallOutcome = 'answered' | 'missed' | 'cancelled' | 'declined' | 'busy' | 'failed';

/** A call as one of its two people sees it. */
export interface VoiceCall {
  id: string;
  room_id: string;
  media: 'audio';
  direction: 'incoming' | 'outgoing';
  state: CallState;
  outcome: CallOutcome | null;
  other: { id: string; name: string; photo_url: string | null };
  /** The device each side is on; the other devices of the same person are not on the call. */
  caller_endpoint_id: string | null;
  callee_endpoint_id: string | null;
  started_at: string;
  answered_at: string | null;
  ended_at: string | null;
  seconds: number | null;
  ring_seconds_left: number;
}

/** The relay the sound goes through, for this call only. */
export interface CallRelay {
  ice_servers: { urls: string[]; username?: string; credential?: string }[];
  ice_transport_policy: 'relay' | 'all';
}

/** Whether a one-to-one chat offers the phone button. */
export const getAvailability = (userId: string) =>
  read<{ can_call: boolean; person?: VoiceCall['other'] }>(`/api/calls/availability?user_id=${encodeURIComponent(userId)}`);

/** `theirs`: they are calling you right now, so answer that call. `busy`: they are on another one. */
export const start = (userId: string, endpointId: string) =>
  post<{ result: 'ringing' | 'busy' | 'theirs'; call: VoiceCall } & Partial<CallRelay>>('/api/calls', { user_id: userId, endpoint_id: endpointId });

export const answer = (callId: string, endpointId: string) =>
  post<{ call: VoiceCall } & CallRelay>(`/api/calls/${encodeURIComponent(callId)}/answer`, { endpoint_id: endpointId });

export const get = (callId: string) => read<{ call: VoiceCall }>(`/api/calls/${encodeURIComponent(callId)}`);

/** Cancel, decline or hang up. `failed`: the two devices never connected. */
export const end = (callId: string, endpointId: string, failed = false) =>
  post<{ call: VoiceCall }>(`/api/calls/${encodeURIComponent(callId)}/end`, { endpoint_id: endpointId, failed });
