import type { ai, planMessages } from '@pantopus/api';
import type { PublicPlan, PublicPlanStillComing } from '@/lib/publicShare';
import type { Answer, Pretend } from './pretend';

export const PLAN = '7d5f0000-0000-4000-8000-000000000001';
const ROOM = '7d5f0000-0000-4000-8000-000000000002';

const tell = (about: string): planMessages.PlanTell => ({
  title: 'Tell your walking group?',
  line: about === 'table' ? 'Alder Cup can’t hold your table' : 'Rain is likely on Saturday: a 70% chance at 9:00',
  text: about === 'table' ? 'Alder Cup can’t hold our table on Saturday after all. I’ll post here where we meet instead.' : 'Heads up: the forecast shows a 70% chance of rain for Saturday at 9:00 AM. I’ll post here if we move it.',
  goes_to: { count: 6, line: 'Goes to 6 people in the plan’s chat', names: 'Dana, Jordan, Lee, Marcus, Priya and Sam' },
  not_reached: { line: 'Not to Chris, who answered without an account. Their page shows changes to the plan.' },
  nothing_line: 'If you do nothing, no one is told and the plan stays as it is.',
  better_time: about === 'table' ? null : { line: 'Dry on Sunday at 9:00 AM', starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
  actions: [
    { kind: 'plan_tell', label: 'Send to 6 people', style: 'filled', plan_id: PLAN, room_id: ROOM, client_message_id: crypto.randomUUID() },
    { kind: 'plan_change', label: 'Change the plan', style: 'plain', plan_id: PLAN, starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
  ],
});

/** How the made-up server behaves, by the screen's name. */
export function tellServer(mode: string): Pretend {
  let tries = 0;
  let reads = 0;
  return ({ method, path, query }): Answer => {
    if (method === 'GET' && path.endsWith(`/api/plans/${PLAN}/tell`)) {
      if (mode === 'tell-closed') return { status: 409, json: { error: 'This plan is over.', message: 'This plan is over.', code: 'CHAT_CLOSED' } };
      if (mode === 'tell-no-page') return { status: 503, json: { error: 'Unavailable' } };
      reads += 1;
      if (mode === 'tell-then-over' && reads > 1) return { status: 409, json: { error: 'This plan is over.', message: 'This plan is over.', code: 'CHAT_CLOSED' } };
      const page = tell(query.get('about') ?? 'weather');
      return { json: mode === 'tell-nobody' ? { ...page, goes_to: { count: 0, line: 'Nobody is in yet, so there is no one to tell.', names: null }, not_reached: null, actions: page.actions.slice(1) } : page };
    }
    if (method === 'POST' && path.endsWith('/api/chat/messages')) {
      tries += 1;
      if (mode === 'tell-lost' && tries < 3) return 'lost';
      if (mode === 'tell-refused') return { status: 403, json: { error: 'This chat has closed.', code: 'ROOM_INACTIVE' } };
      return { status: 201, json: { message: { id: 'made-up' } } };
    }
    return undefined;
  };
}

export const forecastRows: ai.TakenCareOf = {
  as_of: '', time_zone: 'America/Los_Angeles', paused: null, count: 2, empty: false, done_today: [], done_problem: null, has_earlier: false, off: [],
  coming_up: [
    ['rain', 'Saturday walk', '70% chance of rain on Saturday at 9:00 AM', true], ['later', 'River cleanup', 'We start checking the forecast Thursday at 9:00 AM', false],
  ].map(([id, title, line, likely]) => ({
    id: `plan_weather:${id}`, kind: 'plan_weather', title: title as string, line: line as string, next_at: null, state: 'on', why: null, lately: [],
    detail: { sentence: 'Pantopus watches the forecast during the last two days before your walk. If rain, wind or heat looks likely, it suggests what you could do.', next: line as string, note: null },
    controls: [
      ...(likely ? [{ kind: 'plan_tell_open', label: 'Tell the group', style: 'filled', id: null, link: null, on_row: false, confirm: null, plan_id: PLAN, about: 'weather' }] : []),
      { kind: 'open', label: 'Open the plan', style: 'plain', id: null, link: `pantopus://plans/${PLAN}`, on_row: false, confirm: null },
    ],
  })),
};

const ask: PublicPlanStillComing = {
  title: 'Maya changed Saturday’s walk', line: 'Meet at Mill Café at 9:00 AM on Saturday?', place: { name: 'Mill Café', address: '221 Mill Road' }, group_line: '7 of you',
  yes: 'I’ll be there', no: 'Can’t make it', after_no: 'Maya will know. You can change your answer until the walk starts.',
};
const starts = new Date(Date.now() + 2 * 86_400_000).toISOString();
/** A friend's page, as it is after each answer. */
export const friendPlan = (state: 'asked' | 'in' | 'cant'): PublicPlan => ({
  id: PLAN, kind: 'walk_coffee', title: 'Saturday walk', about: '', starts_at: starts, ends_at: new Date(Date.parse(starts) + 3_600_000).toISOString(), state: 'upcoming', place_kind: 'public',
  going_count: 7, spots: 10, area: { label: 'Mill Road', city: 'Camas', precision: 'area' },
  answer: { can: true, via: 'link', needs_email: false, kids_welcome: false, room_left: 3, host_says_yes_first: false, mine: { state: state === 'cant' ? 'cant' : 'in', name: 'Chris Lowe', adults: 1, kids: 0, email_hint: null } },
  for_guest: state === 'cant' ? null : {
    place: { name: 'Mill Café', address: '221 Mill Road', latitude: null, longitude: null }, guest_note: null, going: [], bring: null,
    changed: state === 'asked' ? 'place' : null, still_coming: state === 'asked' ? ask : null,
  },
});
