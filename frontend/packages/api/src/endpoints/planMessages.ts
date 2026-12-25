// Telling a plan's group (`plan_messages`; docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4).
// Every word is the server's; the message itself goes out as an ordinary chat message (chat.sendMessage).

import { get } from '../client';
import { deviceZone } from './tableRequests';

/** What the group is told about: the forecast, or a table that fell through. */
export type TellAbout = 'weather' | 'table';

export interface PlanTellAction {
  /** "plan_tell" or "plan_change"; a client leaves out one it doesn't know. */
  kind: string;
  label: string;
  style: string;
  plan_id?: string;
  /** With "plan_tell": the plan's chat, and the id that makes a second tap the same message. It stays the same until a message with it has arrived. */
  room_id?: string;
  client_message_id?: string;
  /** With "plan_change": the time to fill in. */
  starts_at?: string | null;
  /** With "plan_change": opens at its list of places. */
  place?: boolean;
}

export interface PlanTell {
  title: string;
  line: string | null;
  /** The group has been told of this already ("You told them at 10:38 PM"): said before everything else. */
  told?: { at: string; line: string } | null;
  /** The message, which the host can change. */
  text: string;
  /** Who finds it in the plan's chat, without the host. */
  goes_to: { count: number; line: string; names: string | null } | null;
  /** Friends who answered without an account. */
  not_reached: { line: string } | null;
  nothing_line: string | null;
  better_time: { line: string; starts_at: string } | null;
  actions: PlanTellAction[];
}

/** Sends nothing. */
export async function getPlanTell(planId: string, about: TellAbout, requestId?: string | null): Promise<PlanTell> {
  return get<PlanTell>(`/api/plans/${encodeURIComponent(planId)}/tell`, { about, ...(requestId ? { request_id: requestId } : {}), ...deviceZone() }, { suppressDevErrorOverlay: true });
}
