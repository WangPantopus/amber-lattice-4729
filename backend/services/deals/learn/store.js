'use strict';

/**
 * What a person chose about learning (docs/product/deal-agent/10-learning-contract.md, section 2), in two kinds of AgentRequest row, theirs alone:
 *
 *   deal_learning   one for each person: which sources may be read, and what they answered to a suggestion
 *                   { sources: { past_deals: when it was turned on }, answers: { "item_way:large:delivery": { answer, at } } }
 *   deal_again      their answer to "Would you choose this again?" about one finished thing: { answer: yes | no, reasons: [ids], role }
 *
 * The ids are made from the person and the thing, so two taps, or two devices, are one row. No words of anybody are kept, and a
 * question nobody answered leaves nothing. Remembered preferences themselves are in AgentMemoryItem (prefs.js).
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { idFrom } = require('../../week/store');
const { SOURCES } = require('../../../config/dealLearning');

const KIND = 'deal_learning';
const AGAIN = 'deal_again';
const FIELDS = 'id, user_id, subject, outcome, created_at, updated_at';
const TRIES = 4;

async function readRow(userId) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS).eq('id', idFrom(KIND, userId)).eq('user_id', userId).eq('kind', KIND).maybeSingle();
  if (error) throw new Error(`Learning choices read failed: ${error.message}`);
  return data;
}
const shape = (row) => ({ sources: Object.fromEntries(Object.keys(SOURCES).map((id) => [id, row?.outcome?.sources?.[id] || null])), answers: row?.outcome?.answers || {} });

/** { sources: { id: since | null }, answers }. Everything is off for whoever never turned one on. Throws when unread. */
const settings = async (userId) => shape(await readRow(userId));

/** Changes them from what they are now: `edit` gets a copy and changes it. A change on another device meanwhile is read first. */
async function change(userId, edit) {
  for (let i = 0; i < TRIES; i += 1) {
    const row = await readRow(userId);
    const next = structuredClone(shape(row));
    edit(next);
    const at = new Date().toISOString();
    if (!row) {
      const { error } = await supabaseAdmin.from('AgentRequest').insert({ id: idFrom(KIND, userId), user_id: userId, origin: 'nudge', kind: KIND, status: 'done', subject: { type: 'person', id: userId }, outcome: next, created_at: at, updated_at: at, closed_at: at });
      if (!error) return next;
      if (error.code !== '23505') throw new Error(`Learning choices save failed: ${error.message}`);
    } else {
      const { data, error } = await supabaseAdmin.from('AgentRequest').update({ outcome: next, updated_at: at }).eq('id', row.id).eq('user_id', userId).eq('updated_at', row.updated_at).select('id');
      if (error) throw new Error(`Learning choices save failed: ${error.message}`);
      if (data?.length) return next;
    }
  }
  throw new Error('Learning choices kept changing');
}

const subjectKey = ({ type, id }) => `${type}:${id}`;
/** This person's answers about finished things: Map("gig:<id>" → { answer, reasons, at }). */
async function answersOf(userId) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS).eq('user_id', userId).eq('kind', AGAIN).order('updated_at', { ascending: false }).limit(500);
  if (error) throw new Error(`Answers read failed: ${error.message}`);
  return new Map((data || []).map((row) => [subjectKey(row.subject), { answer: row.outcome.answer, reasons: row.outcome.reasons || [], at: row.updated_at }]));
}
/** Keeps an answer; another one about the same thing takes its place. */
async function saveAnswer(userId, subject, outcome) {
  const at = new Date().toISOString();
  const { error } = await supabaseAdmin.from('AgentRequest').upsert({ id: idFrom(AGAIN, userId, subject.type, subject.id), user_id: userId, origin: 'nudge', kind: AGAIN, status: 'done', subject, outcome, updated_at: at, closed_at: at }, { onConflict: 'id' });
  if (error) throw new Error(`Answer save failed: ${error.message}`);
}
async function dropAnswer(userId, subject) {
  const { error } = await supabaseAdmin.from('AgentRequest').delete().eq('id', idFrom(AGAIN, userId, subject.type, subject.id)).eq('user_id', userId).eq('kind', AGAIN);
  if (error) throw new Error(`Answer delete failed: ${error.message}`);
}

/** "Forget everything": every answer about a finished thing goes too, so that nothing said before counts for anything later. */
async function dropAnswers(userId) {
  const { error } = await supabaseAdmin.from('AgentRequest').delete().eq('user_id', userId).eq('kind', AGAIN);
  if (error) throw new Error(`Answers delete failed: ${error.message}`);
}

module.exports = { KIND, AGAIN, dropAnswers, settings, change, answersOf, saveAnswer, dropAnswer, subjectKey };
