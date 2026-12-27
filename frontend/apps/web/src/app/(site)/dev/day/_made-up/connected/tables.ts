import type { plans, tableRequests } from '@pantopus/api';
import type { Answer, Pretend } from './pretend';
import { PLAN, tellServer } from './plans';

type State = 'asked' | 'held' | 'other_time' | 'taken' | 'said_no' | 'no_answer' | 'let_go' | 'withdrawn' | 'fell_through' | 'over';
export const TABLE = '9a1f0000-0000-4000-8000-000000000001';
export const CAFE = '0b6f0000-0000-4000-8000-000000000001';
const ZONE = 'America/Los_Angeles';
const DAY = 86_400_000;
const at = (days: number, hour: number) => { const day = new Date(Date.now() + days * DAY); day.setHours(hour, 0, 0, 0); return day.toISOString(); };
const TABLE_AT = at(4, 9);
const HOLD = at(3, 12);
const act = (kind: string, label: string, more: Partial<tableRequests.TableAction> = {}): tableRequests.TableAction => ({ kind, label, style: 'plain', request_id: TABLE, ...more });
const PROMISE = 'This is a promise between you and Alder Cup. Nothing is charged.';
const elsewhere = act('table_elsewhere', 'Ask somewhere else', { plan_id: PLAN, at: TABLE_AT, people: 7 });

/** The request as Maya reads it, for each state of section 6.3. */
export const asMaya = (state: State): tableRequests.TableRequest => {
  const base = { id: TABLE, state, business: { id: CAFE, name: 'Alder Cup' }, location: null, at: TABLE_AT, people: 7, plan_id: PLAN, ends_at: null as string | null, line: 'Saturday at 9:00 AM', facts: [] as string[], actions: [] as tableRequests.TableAction[] };
  const said: Record<State, Partial<tableRequests.TableRequest> & { title: string }> = {
    asked: { title: 'Waiting for Alder Cup', facts: ['Until Thursday at 5:00 PM'], ends_at: at(2, 17), actions: [act('table_withdraw', 'Take it back')] },
    held: { title: 'Alder Cup is holding a table for 7', facts: ['Until Friday at noon. Do you want it?', PROMISE], ends_at: HOLD, actions: [act('table_take', 'Take it', { style: 'filled' }), act('table_let_go', 'Let it go')] },
    other_time: { title: 'Alder Cup offers 10:00 AM instead', facts: ['Until Friday at noon.', PROMISE], ends_at: HOLD, actions: [act('table_take', 'Take it', { style: 'filled' }), act('table_let_go', 'No, thanks')] },
    taken: { title: 'Your table is set: Saturday at 9:00 AM', line: null, facts: [PROMISE], actions: [act('table_let_go', 'I don’t need it any more')] },
    said_no: { title: 'Alder Cup can’t this time', actions: [elsewhere] },
    no_answer: { title: 'Alder Cup didn’t answer', actions: [elsewhere] },
    let_go: { title: 'You let the table go' }, withdrawn: { title: 'Taken back' }, over: { title: 'This is over' },
    fell_through: { title: 'Alder Cup can’t hold your table', line: 'Your 6 friends think you’re meeting there on Saturday at 9:00.', facts: ['No one is told until you see the message.'], actions: [act('plan_tell_open', 'Tell them', { style: 'filled', plan_id: PLAN, about: 'table' }), act('plan_change', 'Find another place first', { plan_id: PLAN, place: true })] },
  };
  return { ...base, ...said[state] };
};

/** The same, as the café reads it. */
export const asCafe = (state: State, id = TABLE): tableRequests.CafeTableRequest => {
  const back = act('table_take_back', 'We can’t hold it any more');
  const said: Partial<Record<State, Partial<tableRequests.CafeTableRequest>>> = {
    asked: { title: 'A table for 7?', answer_line: 'Please answer by Thursday at 5:00 PM', nothing_line: 'If you do nothing, the request ends Thursday at 5:00 PM.', hold_until: HOLD, hold_until_line: 'Friday at noon',
      actions: [act('table_hold', 'Yes, we’ll hold it', { style: 'filled' }), act('table_other_time', 'Offer another time'), act('table_no', 'We can’t'), act('table_stop', 'Stop getting requests like this')] },
    held: { note: 'Held for Maya until Friday at noon', actions: [back] }, other_time: { note: 'You offered 10:00 AM', actions: [back] }, taken: { note: 'Maya is coming', actions: [back] },
    let_go: { note: 'Maya doesn’t need the table' }, fell_through: { note: 'You let Maya know' }, no_answer: { note: 'This request has ended' }, said_no: { note: 'You said you can’t' }, withdrawn: { note: 'This request has ended' },
  };
  return { id, state, title: 'A table for 7', line: 'Saturday at 9:00 AM', from: 'Maya, group of 7', at: TABLE_AT, time_zone: ZONE, actions: [], ...said[state] };
};

const STATES: State[] = ['asked', 'held', 'other_time', 'taken', 'said_no', 'no_answer', 'let_go', 'withdrawn', 'fell_through', 'over'];
const hosted = [{ id: PLAN, title: 'Saturday walk', starts_at: TABLE_AT, ends_at: TABLE_AT, timezone: ZONE, state: 'upcoming', place_kind: 'public', going_count: 6 }] as unknown as plans.Card[];

/**
 * One request that both sides change. `mode`: a state to begin with, or how it misbehaves: "moved" (somebody is always
 * faster), "lost" (the first try breaks), "cant" (it can't be asked).
 */
export function tableServer(mode: string): Pretend {
  // "soon": what is held ends in a few seconds.
  const soon = new Date(Date.now() + 4000).toISOString();
  const mine = (one: State) => (mode.includes('soon') ? { ...asMaya(one), ends_at: soon } : asMaya(one));
  let state: State = STATES.find((one) => mode.endsWith(one)) ?? (mode.includes('moved') && !mode.includes('cafe') ? 'held' : 'asked');
  let tries = 0;
  // "arrived": it goes through, and only its answer is lost.
  const arrives = (answer: Answer): Answer => (mode.includes('arrived') && tries === 1 ? 'lost' : answer);
  const tell = tellServer('tell');
  const person = (next: State): Answer => {
    if (mode.includes('moved')) { state = 'fell_through'; return { status: 409, json: { error: 'x', code: 'REQUEST_MOVED_ON', message: 'Alder Cup was faster: they can’t hold it any more.', request: asMaya(state) } }; }
    state = next;
    return { json: { request: asMaya(state) } };
  };
  return (asked) => {
    const { method, path, body, query } = asked;
    if (path.endsWith('/api/plans/mine')) return { json: { hosting: mode.includes('no-plan') ? [] : hosted, going: [], asked: [], waitlisted: [], invited: [], recent: [] } };
    if (path.endsWith('/api/table-requests/preview')) {
      if (mode.includes('cant')) return { status: 409, json: { error: 'x', code: 'CANT_ASK_NOW', message: 'It’s too soon for a request. Try calling them.' } };
      const people = query.get('people');
      return { json: { title: 'Ask Alder Cup for a table?', line: 'Saturday at 9:00 AM', sees_line: `Alder Cup sees your first name and your group’s size (${people}). Nothing else about you or your friends.`, answer_line: 'They have until Thursday at 5:00 PM to answer', then_line: 'Then you decide. Asking is free.', nothing_line: 'If you do nothing, no one is asked.' } };
    }
    if (method === 'POST' && path.endsWith('/api/table-requests')) { tries += 1; if (mode.includes('lost') && tries === 1) return 'lost'; if (mode.includes('limit')) return { status: 429, json: { error: 'x', code: 'RATE_LIMITED', message: 'You’ve asked for a lot of tables today. Try again tomorrow.' } }; return { status: 201, json: { request: asMaya('asked') } }; }
    if (path.endsWith(`/api/table-requests/${TABLE}`)) return mode.endsWith('gone') ? { status: 404, json: { error: 'Not found' } } : { json: { request: mine(state) } };
    if (path.includes(`/api/table-requests/${TABLE}/`)) {
      tries += 1;
      if (mode.includes('lost') && tries === 1) return 'lost';
      return arrives(person(path.endsWith('/take') ? 'taken' : path.endsWith('/withdraw') ? 'withdrawn' : 'let_go'));
    }
    if (path.endsWith(`/api/businesses/${CAFE}/table-requests`)) return mode.includes('refused') ? { status: 403, json: { error: 'No' } } : { json: { as_of: '', requests: mode.includes('empty') ? [] : ['said_no', 'withdrawn', 'over'].includes(state) ? [] : [asCafe(state), ...(mode.includes('list') ? [asCafe('held', `${TABLE.slice(0, -1)}2`), asCafe('taken', `${TABLE.slice(0, -1)}3`)] : [])] } };
    if (path.endsWith(`/table-requests/${TABLE}/answer`)) {
      if (mode.includes('moved')) { state = 'held'; return { status: 409, json: { error: 'x', code: 'REQUEST_MOVED_ON', message: 'Someone on your team has already answered.', request: asCafe(state) } }; }
      tries += 1;
      state = ({ hold: 'held', other_time: 'other_time', no: 'said_no', take_back: 'fell_through', stop: 'said_no' } as Record<string, State>)[body.answer as string];
      return arrives({ json: { request: ['said_no', 'withdrawn'].includes(state) ? null : asCafe(state) } });
    }
    return tell(asked);
  };
}
