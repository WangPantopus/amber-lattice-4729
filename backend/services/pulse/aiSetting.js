'use strict';

// Pulse, reinvented, phase 2: a person's own "Pantopus AI" switch (coord CONTRACT 7d; approved by LEAD-2 for the founder,
// 2026-11-27). On by default. Off, Pantopus AI writes nothing for that person (no field card for them, no Illuminate
// suggestion), and no photo of theirs goes to the model (they place no thing to name; a tap on a thing of theirs that has
// no kept card makes no call). The safety checks (words, pictures) stay on whatever it says.
//
// Kept in "PersonChoice" (migration 20261127123000, approved by LEAD-3 for the founder): one row per person per choice,
// here `pantopus_ai` = { on: false } only while it is off. No app role reads the table, and nothing of today's does.

const supabaseAdmin = require('../../config/supabaseAdmin');

const CHOICE = 'pantopus_ai';
const OFF = { status: 403, code: 'PANTOPUS_AI_OFF', message: 'Pantopus AI is off for you. Turn it on in Settings.' };
const UNREADABLE = { status: 503, code: 'PANTOPUS_AI_UNAVAILABLE', message: "Pantopus AI couldn't check your settings. Please try again." };

function fail({ status, code, message }) {
  return Object.assign(new Error(message), { status, code });
}

/** Whether Pantopus AI is on for this person (on unless they turned it off). Throws when the choice can't be read. */
async function aiOnOrThrow(userId) {
  const { data, error } = await supabaseAdmin.from('PersonChoice').select('value')
    .eq('user_id', userId).eq('choice', CHOICE).maybeSingle();
  if (error) throw fail(UNREADABLE);
  return data?.value?.on !== false;
}

/**
 * Whether Pantopus AI is on, where nothing is sent to the model on the answer (posting a thing to name only keeps a dot):
 * a read that fails counts as on. Before a call, use aiOnOrThrow: a choice that can't be read makes no call.
 */
async function aiOn(userId) {
  try {
    return await aiOnOrThrow(userId);
  } catch {
    return true;
  }
}

// Strands (CONTRACT 8c; LEAD-3 06:19): "Tell people when their post led me somewhere", on by default. Off, no strand is
// ever made from this person's acts. Kept beside the AI switch, as `strands` = { on: false } only while it is off.
const STRANDS_CHOICE = 'strands';

/** Whether strands are on for these people, by id (on unless they turned it off); one read. Throws when unreadable. */
async function strandsOnFor(userIds) {
  const ids = [...new Set((userIds || []).map(String))];
  const out = new Map(ids.map((id) => [id, true]));
  if (!ids.length) return out;
  // A hundred ids a read, side by side: the strands job asks for everyone who posted in two hours, and hundreds of
  // ids in one read made the request line too long, which ended its run.
  // eslint-disable-next-line global-require
  const data = await require('../moments/momentStore').readInBatches(ids, (batch) => supabaseAdmin.from('PersonChoice')
    .select('user_id, value').in('user_id', batch).eq('choice', STRANDS_CHOICE), 'the strands setting');
  for (const row of data) if (row.value?.on === false) out.set(String(row.user_id), false);
  return out;
}

// The notice before the first use on the phones ("Pantopus AI runs on Claude, made by Anthropic"), asked once per account:
// `ai_notice` = { agreed: true } once the person pressed Continue. { agreed: false }: their app asks first, and they
// haven't pressed it (never asked yet, "Not now", or Pantopus AI turned off since). No row: the website or an app from
// before the notice, where Pantopus AI is on unless they turned it off.
const NOTICE_CHOICE = 'ai_notice';

/** Whether this person pressed Continue on the notice, on any phone. Throws when it can't be read. */
async function noticeAgreed(userId) {
  const { data, error } = await supabaseAdmin.from('PersonChoice').select('value')
    .eq('user_id', userId).eq('choice', NOTICE_CHOICE).maybeSingle();
  if (error) throw fail(UNREADABLE);
  return data?.value?.agreed === true;
}

async function keepNotice(userId, agreed, options = {}) {
  const { error } = await supabaseAdmin.from('PersonChoice').upsert({
    user_id: userId, choice: NOTICE_CHOICE, value: { agreed }, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,choice', ...options });
  if (error) throw new Error(`Failed to keep the answer to the Pantopus AI notice: ${error.message}`);
}

/**
 * They pressed Continue. `waitedMs`: how long ago, for an answer their phone couldn't send at once. The strictest wins: a
 * "no" kept since then, by another phone, stays.
 */
async function agreeToNotice(userId, waitedMs = 0) {
  if (waitedMs > 0) {
    const { data, error } = await supabaseAdmin.from('PersonChoice').select('value, updated_at')
      .eq('user_id', userId).eq('choice', NOTICE_CHOICE).maybeSingle();
    if (error) throw fail(UNREADABLE);
    if (data?.value?.agreed === false && Date.parse(data.updated_at) > Date.now() - waitedMs) return;
  }
  await keepNotice(userId, true);
}

/** This person's app shows the notice before the first use. An answer already kept stays. */
const noticeComesFirst = (userId) => keepNotice(userId, false, { ignoreDuplicates: true });

/** The person turned Pantopus AI off in Settings: the next use asks again. */
const takeBackNotice = (userId) => keepNotice(userId, false);

/** The person said "Not now" to that notice, so this request is answered without the model, where it can be. */
const withoutAi = (req) => String(req.get('x-pantopus-ai') || '').toLowerCase() === 'off';

/**
 * Whether something may start with the model without being asked for: the note above a letter that is opened, a task's
 * draft while its words are typed. The person's Pantopus AI is on and, in an app that shows the notice (it says so in the
 * header), they pressed Continue. Unreadable counts as no.
 */
async function mayStartByItself(req) {
  try {
    if (!(await aiOnOrThrow(req.user.id))) return false;
    return String(req.get('x-pantopus-ai') || '').toLowerCase() !== 'notice' || (await noticeAgreed(req.user.id));
  } catch {
    return false;
  }
}

/**
 * Those among these people whose words, photos and record don't go to the model for something the server starts itself or
 * somebody else asks (the morning brief, lost and found, a question about their record, a thing in their photo): Pantopus
 * AI is off, or their app shows the notice and they haven't pressed Continue. A set of ids; throws when unreadable.
 */
async function closedToAi(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Set();
  // eslint-disable-next-line global-require
  const data = await require('../moments/momentStore').readInBatches(ids, (batch) => supabaseAdmin.from('PersonChoice')
    .select('user_id, choice, value').in('user_id', batch).in('choice', [CHOICE, NOTICE_CHOICE]), 'the Pantopus AI setting');
  return new Set(data.filter((row) => (row.choice === CHOICE ? row.value?.on === false : row.value?.agreed !== true))
    .map((row) => String(row.user_id)));
}

/** The same for one person: true when theirs may be read. Unreadable counts as no. */
async function openToAi(userId) {
  try {
    return !(await closedToAi([userId])).size;
  } catch {
    return false;
  }
}

/** The settings as the new Settings rows read them. */
async function settingsOf(userId) {
  // eslint-disable-next-line global-require
  const [cabinet, echoes] = [require('./cabinet'), require('./echoes')];
  const [ai, strands, cabinetShown, echoLevel] = await Promise.all([
    aiOnOrThrow(userId), strandsOnFor([userId]), cabinet.shownOn(userId), echoes.levelOf(userId)]);
  // `cabinet_shown` (CONTRACT 9d): "Show my cabinet to people I know". `echoes` (9e): 'off' (the default), 'on' or 'names'.
  return { pantopus_ai: ai, strands: strands.get(String(userId)), cabinet_shown: cabinetShown, echoes: echoLevel };
}

/** Turns strands on or off for this person. On removes the row, so the default is what's left. */
async function setStrands(userId, on) {
  const { error } = on
    ? await supabaseAdmin.from('PersonChoice').delete().eq('user_id', userId).eq('choice', STRANDS_CHOICE)
    : await supabaseAdmin.from('PersonChoice').upsert({
      user_id: userId, choice: STRANDS_CHOICE, value: { on: false }, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,choice' });
  if (error) throw new Error(`Failed to keep the strands setting: ${error.message}`);
}

/** Turns it on or off. On removes the row, so the default is what's left. */
async function setAi(userId, on) {
  const { error } = on
    ? await supabaseAdmin.from('PersonChoice').delete().eq('user_id', userId).eq('choice', CHOICE)
    : await supabaseAdmin.from('PersonChoice').upsert({
      user_id: userId, choice: CHOICE, value: { on: false }, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,choice' });
  if (error) throw new Error(`Failed to keep the Pantopus AI setting: ${error.message}`);
}

module.exports = {
  aiOn, aiOnOrThrow, settingsOf, setAi, setStrands, strandsOnFor, noticeAgreed, agreeToNotice, noticeComesFirst, takeBackNotice,
  withoutAi, mayStartByItself, closedToAi, openToAi,
  OFF, offError: () => fail(OFF), CHOICE, STRANDS_CHOICE,
};
