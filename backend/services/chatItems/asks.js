'use strict';

/**
 * What one person can ask another for in their chat, one entry per request. The question is an ordinary message
 * anyone can read and answer in words; an app that knows the card answers on it, and both people see how it ended.
 * The answer itself is a message too (an address, a place on the map, a business, "Yes, I can help."), written as the
 * person who gave it.
 *
 * An entry:
 *  - `label`, `icon`: in the + menu; `with`: 'person' or 'business', who it can be asked of, or 'server': only Pantopus sends it,
 *    after the asker's tap somewhere else (`ask` in index.js), so no menu has it and no app can send one; `about(name)`,
 *    `submit(name)`: what happens when it is sent, and its button, for one that isn't plain from its fields;
 *  - `heading(name)`, `mine`: over the question on its card, for the one asked and for the asker;
 *  - `fields`: what the asker fills in: { key, kind: text | time | home | plan, label, placeholder?, max?, optional? };
 *  - `question(fields)`: the message, in the asker's words to the other person; `title(ask)` and `detail(ask)`: the question on its
 *    card, and what goes with it while it is open;
 *  - `actions(ask)`: the buttons the person asked gets: { id, label, style, needs? }. `needs` names the one thing the app
 *    asks for before it sends the answer: home | location | business | time;
 *  - `outcome(who, state, { mine, other })`: how it ended, `who` being "You" or a first name;
 *  - `later({ ask, messageId })`: the buttons left for the one who said yes, once it is accepted (async);
 *  - `answers`: action id → async ({ ask, input, answerer, asker, messageId }) => { state, reply?, ask?, undo? }. `state` ends
 *    it (accepted or declined) or leaves it `open`; `reply` is the answerer's message (`alone`: it says it all, with no need to
 *    quote the question); `ask` is what changes on the question itself; `undo()` takes back what the answer did when it couldn't be
 *    recorded and the request has ended another way;
 *  - `ended({ ask, messageId, state })`: what follows once a request has ended in anything but a yes, however it came to that;
 *  - `start(context)`: a request another part of Pantopus carries out (an invitation): it runs that part's own flow and
 *    answers { item }, the thing the message shows instead of a question.
 *
 * A request may carry `answer_by`: from that moment nobody can answer it any more, whether or not a job has closed it yet.
 *
 * Money has its own request card and payment steps (services/moneyRequests.js); it is not repeated here.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { UUID, rowsBy, line } = require('./shape');
const { notEndedYet } = require('../../utils/homeAccessPolicy');

/** A refusal with the sentence to show. */
function refuse(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

const DECLINE = { id: 'decline', label: 'Not now', style: 'plain' };
// A name that can't be read is "They" (index.js).
const named = (other) => (other === 'They' ? 'them' : other);
const declined = (text) => async () => ({ state: 'declined', reply: { text } });
const does = (who) => (who === 'You' ? "don't" : "doesn't");

/** "Sat, Dec 26, 10:00 AM" where the asker is, for the readable line; the card itself carries the exact time. */
function whenText(iso, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timeZone || 'America/Los_Angeles' }).format(new Date(iso));
  } catch { return whenText(iso); }
}

function futureTime(value) {
  const at = Date.parse(value);
  if (!Number.isFinite(at) || at < Date.now() - 60_000 || at > Date.now() + 366 * 86_400_000) {
    throw refuse(400, 'BAD_TIME', 'Pick a time in the next year.');
  }
  return new Date(at).toISOString();
}

/** The answerer's own homes: the ones they live in. A visit or a guest pass isn't a home of theirs to give out. */
async function homesOf(userId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('home_id, role_base')
    .eq('user_id', userId).eq('is_active', true).or(notEndedYet()).eq('verification_status', 'verified').neq('role_base', 'guest').limit(20);
  if (error) throw error;
  const homes = await rowsBy('Home', 'id, name, address, address2, city, state, zipcode, location', (data || []).map((row) => row.home_id));
  return [...homes.values()].map((home) => ({
    id: home.id,
    name: home.name || home.address,
    address: [[home.address, home.address2].filter(Boolean).join(' '), home.city, [home.state, home.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', '),
    point: parsePostGISPoint(home.location),
  }));
}

const place = ({ latitude, longitude, address }) => ({
  type: 'location', text: line(address || 'Shared location', 300),
  metadata: { latitude, longitude, address: line(address || 'Shared location', 300) },
});

const ASKS = [
  {
    type: 'time', label: 'Suggest a time', heading: (name) => `${name} suggests a time`, mine: 'You suggested a time', icon: 'clock', with: 'person',
    // After a change the card is about the last time offered, and once both said yes, about the time itself.
    changed: (name) => `${name} suggested another time`, agreed: 'You agreed on a time',
    fields: [
      { key: 'what', kind: 'text', label: 'What for?', placeholder: 'Coffee, a walk, picking up the ladder', max: 80 },
      { key: 'starts_at', kind: 'time', label: 'When?' },
    ],
    question: ({ what, starts_at: at, time_zone: zone }) => `${what}? How about ${whenText(at, zone)}?`,
    title: ({ what }) => what,
    actions: () => [
      { id: 'accept', label: 'Works for me', style: 'primary' },
      { id: 'change', label: 'Change the time', style: 'plain', needs: 'time' },
      { ...DECLINE, label: "Can't make it" },
    ],
    outcome: (who, state) => (state === 'accepted' ? 'Agreed' : `${who} can't make it`),
    answers: {
      accept: async ({ ask }) => ({ state: 'accepted', reply: { text: `${whenText(ask.starts_at, ask.time_zone)} works for me.`, alone: true } }),
      change: async ({ input, ask }) => {
        const at = futureTime(input.starts_at);
        return { state: 'open', ask: { starts_at: at }, reply: { text: `How about ${whenText(at, input.time_zone || ask.time_zone)} instead?`, alone: true } };
      },
      decline: declined("Sorry, I can't make it."),
    },
  },
  {
    type: 'help', label: 'Ask for help', heading: (name) => `${name} needs help`, mine: 'You asked for help', icon: 'hand', with: 'person',
    fields: [{ key: 'what', kind: 'text', label: 'What do you need help with?', placeholder: 'Moving a couch on Saturday', max: 140 }],
    question: ({ what }) => `Can you help me with this? ${what}`,
    title: ({ what }) => what,
    actions: () => [{ id: 'accept', label: 'I can help', style: 'primary' }, { ...DECLINE, label: "Sorry, I can't" }],
    outcome: (who, state) => (state === 'accepted' ? `${who} can help` : `${who} can't help`),
    answers: {
      accept: async () => ({ state: 'accepted', reply: { text: 'Yes, I can help.' } }),
      decline: declined("Sorry, I can't help this time."),
    },
  },
  {
    type: 'recommendation', label: 'Ask for a recommendation', heading: (name) => `${name} wants a recommendation`, mine: 'You asked for a recommendation', icon: 'store', with: 'person',
    fields: [{ key: 'what', kind: 'text', label: 'What are you looking for?', placeholder: 'A plumber, a good dentist', max: 80 }],
    question: ({ what }) => `Can you recommend a business? I'm looking for: ${what}`,
    title: ({ what }) => what,
    actions: () => [{ id: 'accept', label: 'Recommend one', style: 'primary', needs: 'business' }, { ...DECLINE, label: "I don't know one" }],
    outcome: (who, state) => (state === 'accepted' ? `${who} recommended one` : `${who} ${does(who)} know one`),
    answers: {
      accept: async ({ input }) => {
        if (!UUID.test(String(input.id || ''))) throw refuse(400, 'PICK_ONE', 'Pick a business to recommend.');
        return { state: 'accepted', reply: { item: { kind: 'business', id: String(input.id).toLowerCase() } } };
      },
      decline: declined("Sorry, I don't know one."),
    },
  },
  {
    type: 'address', label: 'Ask for their address', heading: (name) => `${name} asked for your address`, mine: 'You asked for an address', icon: 'home', with: 'person', fields: [],
    about: (name) => `${name} gets "What's your address?" and chooses whether to send it.`, submit: (name) => `Ask ${name}`,
    question: () => "What's your address?",
    title: () => "What's your address?",
    actions: () => [{ id: 'accept', label: 'Send my address', style: 'primary', needs: 'home' }, DECLINE],
    outcome: (who, state) => (state === 'accepted' ? `${who} sent it` : 'Not now'),
    answers: {
      accept: async ({ input, answerer }) => {
        const home = (await homesOf(answerer)).find((one) => String(one.id) === String(input.id));
        if (!home) throw refuse(400, 'PICK_ONE', 'Pick one of your homes.');
        return { state: 'accepted', reply: place({ latitude: home.point?.latitude, longitude: home.point?.longitude, address: home.address }) };
      },
      decline: declined('Not now, sorry.'),
    },
  },
  {
    type: 'location', label: 'Ask where they are', heading: (name) => `${name} asked where you are`, mine: 'You asked where they are', icon: 'pin', with: 'person', fields: [],
    about: (name) => `${name} gets "Where are you?" and chooses whether to send their location, once.`, submit: (name) => `Ask ${name}`,
    question: () => 'Where are you?',
    title: () => 'Where are you?',
    actions: () => [{ id: 'accept', label: 'Send my location', style: 'primary', needs: 'location' }, DECLINE],
    outcome: (who, state) => (state === 'accepted' ? `${who} sent it` : 'Not now'),
    answers: {
      accept: async ({ input }) => {
        const [latitude, longitude] = [Number(input.latitude), Number(input.longitude)];
        if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) throw refuse(400, 'NO_LOCATION', "Your location couldn't be read.");
        return { state: 'accepted', reply: place({ latitude, longitude, address: input.address }) };
      },
      decline: declined('Not now, sorry.'),
    },
  },
  {
    type: 'plan_invite', label: 'Invite to a plan', icon: 'calendar', with: 'person',
    fields: [{ key: 'plan', kind: 'plan', label: 'Which plan?' }],
    /** The plan's own invitation, with its own limits, notice and answers; the chat shows the plan. */
    async start({ fields, asker, asked }) {
      await require('../plans/planInvites').createInvites({ id: asker }, fields.plan, { user_ids: [asked] });
      return { item: { kind: 'plan', id: fields.plan } };
    },
  },
  {
    type: 'home_invite', label: 'Add to your household', icon: 'users', with: 'person',
    fields: [{ key: 'home', kind: 'home', label: 'Which home?' }],
    about: (name) => `${name} gets an invitation to your household, and sees what its members see after accepting.`, submit: () => 'Send invitation',
    /** The home's own invitation, for a household member; who may invite is the home's rule. Guests have guest passes. */
    async start({ fields, asker, asked }) {
      const invitations = require('../homeInvitationService');
      const made = await invitations.write({ homeId: fields.home, actorId: asker, action: 'create', payload: { user_id: asked, relationship: 'member' } });
      invitations.notifyCreated(made, null).catch(() => null);
      return { item: { kind: 'home_invite', id: String(made.invitation.id) } };
    },
  },
  {
    type: 'quote', label: 'Ask for a quote', heading: (name) => `${name} asked for a quote`, mine: 'You asked for a quote', icon: 'receipt', with: 'business',
    fields: [{ key: 'what', kind: 'text', label: 'What do you need done?', placeholder: 'Clean the gutters on a two-story house', max: 300 }],
    question: ({ what }) => `Hi! I'd like a quote for this: ${what}`,
    title: ({ what }) => what,
    actions: () => [{ id: 'quote', label: 'Send a quote', style: 'primary', needs: 'quote' }, { ...DECLINE, label: "We can't do this" }],
    outcome: (who, state) => (state === 'accepted' ? 'Quote sent' : `${who} can't do this`),
    answers: { decline: declined("Sorry, we can't take this one.") },
    /** Answered by the quote itself: the business sent one here after the question. */
    async settled({ message }) {
      const { data, error } = await supabaseAdmin.from('BusinessQuote').select('id').eq('room_id', message.room_id)
        .gt('created_at', message.created_at).limit(1);
      if (error) throw error;
      return (data || []).length > 0;
    },
  },
];

/**
 * One job at home, once ("Can you put the bins out on Wednesday?"), sent by Pantopus after the asker's tap on Your week
 * (docs/product/autopilot-v2/12-your-week-contract.md, section 7; services/homeAsks.js). The words are fixed and carry no reason; an answer
 * says what its button says, and nothing more.
 * The yes makes the task of the person who gave it, under this message's id, so a second tap finds the same one. Any other end
 * takes that task away, also one left by a yes that couldn't be recorded.
 */
const homeAsks = () => require('../homeAsks');
ASKS.push({
  type: 'home_job', with: 'server', heading: (name) => `${name} asked you`, mine: 'You asked', icon: 'home', fields: [],
  title: ({ what }) => what,
  detail: ({ terms }) => terms,
  actions: () => [{ id: 'accept', label: "I'll do it", style: 'primary' }, { ...DECLINE, label: 'Not this time' }],
  // It sends a message and gives the job back: asked once first.
  later: async ({ ask, messageId, other }) => (await homeAsks().mayHandBack({ ask, messageId }) ? [{
    id: 'hand_back', label: "I can't after all", style: 'plain', confirm: { title: `Tell ${named(other)} you can't after all?`, body: null, yes: `Tell ${named(other)}`, no: 'Not now' },
  }] : []),
  outcome: (who, state, { mine, other }) => {
    if (state === 'accepted') return who === 'You' ? "You'll do it" : `${who} will do it`;
    if (state === 'closed') return mine ? "No answer, so it's yours" : `This request has closed. It's back with ${other}.`;
    return `${who} can't ${state === 'returned' ? 'after all' : 'this time'}`;
  },
  answers: {
    accept: ({ ask, answerer, asker, messageId }) => homeAsks().accept({ ask, answerer, asker, messageId }),
    decline: declined('Not this time.'),
    hand_back: ({ ask, messageId }) => homeAsks().handBack({ ask, messageId }),
  },
  ended: ({ ask, messageId }) => homeAsks().dropTask(ask.home_id, messageId),
});

const byType = new Map(ASKS.map((ask) => [ask.type, ask]));

/** The asker's fields, checked and cut to what the request takes. Throws the sentence to show. */
function checkedFields(kind, given = {}) {
  const fields = {};
  for (const { key, kind: type, max, optional } of kind.fields) {
    const value = given[key];
    if (type === 'text') {
      const text = line(value, max);
      if (!text && !optional) throw refuse(400, 'MISSING_FIELD', 'Say what it is first.');
      if (text) fields[key] = text;
    } else if (type === 'time') {
      fields[key] = futureTime(value);
      if (typeof given.time_zone === 'string') fields.time_zone = given.time_zone.slice(0, 60);
    } else {
      if (!UUID.test(String(value || ''))) throw refuse(400, 'PICK_ONE', 'Pick one first.');
      fields[key] = String(value).toLowerCase();
    }
  }
  return fields;
}

/** What the + menu lists for someone, without the parts only the server uses. */
const menuFor = (whom, name) => ASKS.filter((ask) => ask.with === whom).map(({ type, label, icon, fields, about, submit }) => ({
  type, label, icon, fields, about: about ? about(name) : null, submit: submit ? submit(name) : 'Send',
}));

module.exports = { askOf: (type) => byType.get(type), checkedFields, menuFor, homesOf, refuse };
