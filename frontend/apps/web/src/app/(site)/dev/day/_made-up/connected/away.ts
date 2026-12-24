import type { ai, homeAway } from '@pantopus/api';
import type { Answer, Pretend } from './pretend';
import { PLAN } from './plans';

const HOME = '5d0c0000-0000-4000-8000-000000000001';
const TASK = '7d5f0000-0000-4000-8000-00000000000a';
const SAM = 'b1c20000-0000-4000-8000-000000000001';
const PRIYA = 'b1c20000-0000-4000-8000-000000000002';
const RULE = 'c3d40000-0000-4000-8000-000000000001';
const hide: homeAway.AwayAction = { kind: 'away_hide', label: 'It can wait', style: 'plain' };
const who = (id: string, name: string, says: string, line: string | null = null): homeAway.AwayPerson => ({ user_id: id, name, picture_url: null, says, line });
const bins = (name: string) => `Hi ${name}, can you put the bins out on Wednesday evening? Just this once. Please answer by Tuesday at 6:00 PM. After that it’s back with Maya.`;
const care = (kind: string, title: string, line: string, control: Partial<ai.TakenCareControl>): ai.TakenCareRow => ({
  id: `rule:${title}`, kind, title, line, next_at: null, state: 'on', why: null, detail: { sentence: '', next: null, note: null }, lately: [],
  controls: [{ kind: 'pause', label: 'Pause', style: 'plain', id: RULE, link: null, on_row: false, confirm: null, ...control }],
});

const row = (id: string, kind: string, title: string, day: string, said: string, state: string, actions: homeAway.AwayAction[] = []): homeAway.AwayRow => ({ id, kind, title, day, who: said, state, actions });
const first: homeAway.AwayRow[] = [
  row('task:plants', 'task', 'Water the plants', 'Tuesday, March 9', 'Sam has them', 'covered'),
  row('bins:2027-03-11', 'bins', 'The bins', 'Wednesday, March 10', 'Nobody’s yet', 'open', [{ kind: 'away_ask', label: 'Ask Sam', style: 'filled', people: [who(SAM, 'Sam', bins('Sam')), who(PRIYA, 'Priya', bins('Priya'))] }, hide]),
  row('task:biscuit', 'task', 'Feed Biscuit', 'Wednesday, March 10', 'Yours', 'open', [{ kind: 'task_give', label: 'Give it to Sam', style: 'filled', home_id: HOME, task_id: TASK, people: [who(SAM, 'Sam', 'Maya gave you “Feed Biscuit”, due Wednesday.', 'Sam sees which day this is.')] }, hide]),
  row('task:filter', 'task', 'Check the furnace filter', 'Every day', 'Yours', 'open', [{ kind: 'open', label: 'Open the task', style: 'plain', link: `pantopus://homes/${HOME}/tasks/${TASK}`, note: 'If you give this one to Sam, the ones after it stop. Better: add a task for each day.' }, hide]),
];

export function awayServer(mode: string): Pretend {
  let tries = 0;
  let rows = mode === 'away-empty' ? [] : first;
  let paused = false;
  let turnOn = mode === 'away-back' || mode === 'away-none-back';
  const set = (id: string, change: Partial<homeAway.AwayRow>) => { rows = rows.map((one) => (one.id === id ? { ...one, ...change } : one)); };
  const page = (): homeAway.AwayPage => {
    const back = turnOn ? { id: 'last-trip', title: 'Turn these back on?', rows: [{ ...care('weekly_plan', 'Saturday walk', 'Paused on March 7', { kind: 'turn_on', label: 'Turn on' }), state: 'off' }] } : null;
    if (mode.startsWith('away-none')) return { state: 'none', id: null, title: 'Going away?', line: 'Give the days, and see what falls in them at home.', turn_on: back, rows: [] };
    const alone = mode === 'away-alone';
    return {
      state: 'ahead', id: '3e8b', title: 'Away March 9 to 12', line: 'Only you can see this page.', home: { id: HOME, name: 'Alder Lane' },
      rows: alone ? rows.map((one) => ({ ...one, who: one.state === 'covered' ? 'Yours' : one.who, state: one.state === 'covered' ? 'open' : one.state, actions: one.state === 'hidden' ? [] : [hide] })) : rows,
      asked_line: rows.some((one) => one.state === 'waiting') ? 'You asked Sam about the bins. We didn’t say why.' : 'You haven’t asked anyone.',
      mail_line: 'Your letters wait until the morning of March 12.',
      plans: mode === 'away-empty' ? [] : [{ title: 'Saturday walk', line: 'You host it on March 11. Change or cancel it?', link: `pantopus://plans/${PLAN}` }],
      goes_on: mode === 'away-empty' ? [] : [{ ...care('weekly_plan', 'Saturday walk', paused ? 'Paused' : 'Posts again March 10', paused ? { kind: 'turn_on', label: 'Turn on' } : {}), state: paused ? 'off' : 'on' }, care('repeating_plan', 'Book club', 'Next on March 11', { kind: 'open', label: 'Open the plan', id: null, link: `pantopus://plans/${PLAN}` })],
      turn_on: back, nothing_line: rows.length ? null : 'Nothing is on the household’s list for those days.',
      alone: alone ? { line: 'Nobody else is in your household on Pantopus. You can ask someone you know in a chat.', label: 'Open Messages', link: 'pantopus://chat' } : null,
      problem: mode === 'away-part' ? { title: 'We couldn’t check everything', line: 'Try again in a while.' } : null,
      actions: [{ kind: 'open', label: 'Change the dates', style: 'plain', link: 'pantopus://mailbox/vacation' }, { kind: 'open', label: 'Add something', style: 'plain', link: `pantopus://homes/${HOME}/tasks` }],
    };
  };
  let down = false;
  return ({ method, path, body }): Answer => {
    if (mode === 'away-down' && method !== 'GET' && !down) { down = true; setTimeout(() => { down = false; set('bins:2027-03-11', { who: 'Waiting for Sam', state: 'waiting', actions: [] }); }, 6000); return 'lost'; }
    if (down) return 'lost';
    if (mode === 'away-taken' && method === 'GET' && path.endsWith('/api/ai/away')) { tries += 1; if (tries > 1) set('task:biscuit', { who: 'Priya has it', state: 'covered', actions: [] }); }
    if (path.endsWith('/api/ai/away')) return mode === 'away-failed' ? { status: 503, json: { error: 'x', code: 'AWAY_UNAVAILABLE' } } : { json: page() };
    if (method === 'POST' && path.includes('/api/ai/away/')) {
      tries += 1;
      if (mode === 'away-lost' && tries === 1) return 'lost';
      if (mode === 'away-changed') { set('bins:2027-03-11', { who: 'Priya has them', state: 'covered', actions: [] }); return { status: 409, json: { error: 'x', code: 'CANT_ASK_NOW', message: 'Something changed at home. Nothing was sent.' } }; }
      if (path.endsWith('/ask')) set(body.row_id as string, { who: 'Waiting for Sam', state: 'waiting', actions: [{ kind: 'take_back_ask', label: 'Take it back', style: 'plain', message_id: TASK }] });
      if (path.endsWith('/hide')) { const it = rows.find((one) => one.id === body.row_id); rows = it ? [...rows.filter((one) => one !== it), { ...it, who: 'You said it can wait', state: 'hidden', actions: [{ kind: 'away_show', label: 'Undo', style: 'plain' }] }] : rows; }
      if (path.endsWith('/show')) { const was = first.find((one) => one.id === body.row_id); rows = first.filter((one) => one === was || rows.some((other) => other.id === one.id)).map((one) => (one === was ? one : rows.find((other) => other.id === one.id) ?? one)); }
      if (path.endsWith('/pause')) paused = true;
      if (path.endsWith('/done')) { if (body.id !== 'last-trip') return { status: 404, json: { error: 'x', code: 'AWAY_GONE', message: 'That trip is over.' } }; turnOn = false; }
      return { json: page() };
    }
    if (method === 'PUT' && path.endsWith(`/tasks/${TASK}`)) { set('task:biscuit', { who: 'Sam has it', state: 'covered', actions: [] }); return { json: { task: {} } }; }
    if (path.endsWith('/api/chat/items/act')) { set('bins:2027-03-11', first[1]); return { json: {} }; }
    if (method === 'PATCH' && path.includes('/api/ai/rules/')) { turnOn = false; paused = false; return { json: {} }; }
    return undefined;
  };
}
