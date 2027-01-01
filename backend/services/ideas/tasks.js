'use strict';

/**
 * "Get something done": one task on the person's home lists that is theirs, or nobody's and theirs to take. Another
 * member's task is that member's business and is never shown.
 */

const { homesOf, clip } = require('../ai/assistantKit');
const { sources } = require('../ai/needsYou');
const { inZone, daysFrom, dayWords } = require('../ai/plainTimes');

/** @returns {Promise<object[]>} ideas, the ones with a date first, soonest first. Throws when a list can't be read. */
async function tasksToDo({ user, now }) {
  const homes = homesOf(user.id, { orThrow: true });
  const open = await sources.openTasks({ userId: user.id, homes: () => homes });
  const { homes: all } = await homes;
  return open.filter(({ task }) => {
    if (String(task.assigned_to || '') === String(user.id)) return true;
    const can = task.capabilities || {};
    return !task.assigned_to && (can.can_edit || can.can_complete);
  }).map(({ home, task }) => ({ home, task, due: task.due_at ? inZone(task.due_at, now.zoneName) : null }))
    .sort((a, b) => (a.due ? a.due.toMillis() : Infinity) - (b.due ? b.due.toMillis() : Infinity) || String(a.task.id).localeCompare(String(b.task.id)))
    .map(({ home, task, due }) => {
      const link = `pantopus://homes/${home.id}/tasks/${task.id}`;
      const list = all.length > 1 && home.city ? `your list in ${clip(home.city, 40)}` : "your home's list";
      return {
        id: `task:${task.id}`, kind: 'task', look: 'home', title: clip(task.title, 90) || 'A task at home',
        line: `On ${list}, ${due ? `${daysFrom(due, now) < 0 ? 'was due' : 'due'} ${dayWords(due, now)}` : 'no date yet'}`,
        facts: [], source: null, starts_at: null, hide_after: now.plus({ hours: 1 }).toUTC().toISO(), link,
        actions: [{ kind: 'open', label: 'See the task', style: 'filled', link }],
      };
    });
}

module.exports = { tasksToDo };
