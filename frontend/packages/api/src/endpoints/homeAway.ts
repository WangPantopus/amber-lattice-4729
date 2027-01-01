// Home while you're away (`home_while_away`; docs/product/autopilot-v2/16-home-while-away-contract.md). Only the person
// who gave the travel dates reads this: it is never kept on the device, never put in an address and never handed to the
// assistant.

import { get, post } from '../client';
import type { TakenCareRow } from './ai';

export interface AwayPerson {
  user_id: string;
  name: string;
  picture_url: string | null;
  /** The exact words this person gets. */
  says?: string | null;
  /** What else to know before asking them ("Sam sees which days these are."). */
  line?: string | null;
}

export interface AwayAction {
  /** "away_ask", "task_give", "away_hide", "take_back_ask" or "open"; a client leaves out one it doesn't know. */
  kind: string;
  label: string;
  style: string;
  link?: string | null;
  people?: AwayPerson[];
  home_id?: string;
  task_id?: string;
  message_id?: string;
  /** Said before it opens. */
  note?: string | null;
}

export interface AwayRow {
  id: string;
  kind: string;
  title: string;
  day: string;
  who: string;
  /** "covered", "waiting", "open" or "hidden". */
  state: string;
  /** Sam said yes, or it is done. */
  ticked?: boolean;
  /** The bins: why they can't be asked for now, or from when ("You can ask Sam from Sunday at 5:00 PM"). */
  ask_line?: string | null;
  actions: AwayAction[];
}

export interface AwayPage {
  /** "none" (no dates), "ahead" or "away". */
  state: string;
  id?: string | null;
  title: string;
  line: string | null;
  /** `line`: "14 Alder Lane, Camas". */
  home?: { id: string; name: string; line?: string | null } | null;
  /** Dates for another home too; `link` opens the page of that trip. */
  others?: { id: string; title: string; line: string | null; link: string | null }[];
  rows?: AwayRow[];
  asked_line?: string | null;
  mail_line?: string | null;
  plans?: { title: string; line: string; link: string | null }[];
  goes_on?: TakenCareRow[];
  /** What was paused from here, once they are back. */
  turn_on?: { /** The trip they were paused for, which may not be the one the page is about. */ id?: string | null; title: string; rows: TakenCareRow[] } | null;
  nothing_line?: string | null;
  /** Nobody else lives there on Pantopus. */
  alone?: { line: string; label: string; link: string } | null;
  problem?: { title: string; line: string | null } | null;
  actions?: AwayAction[];
}

const QUIET = { suppressDevErrorOverlay: true };
const AWAY = '/api/ai/away';
function deviceZone(): { device_time_zone?: string } {
  try {
    return { device_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  } catch {
    return {};
  }
}

/** `id`: which trip, for somebody with dates for two homes. */
export async function getAway(id?: string | null): Promise<AwayPage> {
  return get<AwayPage>(AWAY, { ...(id ? { id } : {}), ...deviceZone() }, QUIET);
}
const act = (what: string, body: Record<string, string>) => post<AwayPage>(`${AWAY}/${what}`, body, { ...QUIET, params: deviceZone() });
/** Each answers with the whole page again. */
export async function askWhileAway(id: string, rowId: string, userId: string): Promise<AwayPage> {
  return act('ask', { id, row_id: rowId, user_id: userId });
}
/** "It can wait": the row moves to the end; the task stays as it is. */
export async function letItWait(id: string, rowId: string): Promise<AwayPage> {
  return act('hide', { id, row_id: rowId });
}
/** Undo of "It can wait". */
export async function bringBack(id: string, rowId: string): Promise<AwayPage> {
  return act('show', { id, row_id: rowId });
}
/** Paused until the person turns it on again; they are reminded when they are back. */
export async function pauseWhileAway(id: string, ruleId: string): Promise<AwayPage> {
  return act('pause', { id, rule_id: ruleId });
}
/** "Leave them off". */
export async function leaveOff(id: string): Promise<AwayPage> {
  return act('done', { id });
}
