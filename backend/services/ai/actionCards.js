/**
 * Action cards: things the assistant fills in for the person to send with one tap.
 *
 * The contract is docs/product/ai-assistant-phase1-contract-2026-10-20.md. Each card
 * carries the exact request the app sends when the person taps, built here from
 * checked fields for a fixed list of endpoints the app already uses; the model only
 * supplies the fields. Nothing here writes: the person's tap does, through the
 * endpoint that owns the data, with its own permission checks and notifications.
 * Each drafter checks the same things that endpoint will (who may act, the plan's
 * rules, the household's permissions) so a card never offers a request that would
 * be refused.
 */
const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { loadViewer } = require('../plans/planViewer');
const planService = require('../plans/planService');
const planActions = require('../plans/planActions');
const planPlaces = require('../plans/planPlaces');
const rules = require('../plans/planRules');
const { canReadPost, POST_READ_SELECT } = require('../pulse/readAccess');
const homeRecordService = require('../homeRecordService');
const homeDetailService = require('../homeDetailService');
const homeInsuranceCheck = require('../homeInsuranceCheck');
const { SYSTEM_DEFS } = require('../homeSystemsService');
const { yearAhead } = require('../seasonalChecklistService');
const { createHomeAssetSchema } = require('../../utils/homeAssetFields');
const { checkHomePermission, getUserAccess } = require('../../utils/homePermissions');
const { ROLE_RANK } = require('../../utils/homeAccessPolicy');
const { localDisplayNames } = require('../../utils/identityProfiles');
const { escapeIlike } = require('../../utils/escapeIlike');
const { normalizeTitle, jaccardSimilarity } = require('../gig/jaccardUtils');
const { planKinds, readSections } = require('./readTools');
const { linkFor } = require('./appGuide');
const {
  isUuid, clip, chosenHome, zoneOr, localToUtc, whenLabel, dayPartLabel, dayLabel, todayIn, firstNameOf, distanceWords,
} = require('./assistantKit');

const NOTE = 'One short sentence shown under the card: the assumption that matters most or a detail worth adding. Nothing happens until they tap, so write about the card, never as if it were already done. Null when there is nothing to say.';
// A note saying what is already on their task list ("the furnace filter is already on your list").
const LIST_CLAIM = /\balready\b[^.]{0,40}\b(list|tasks?|added|scheduled)\b/i;
// What a home paper's end date can be (a task's details.kind; the home_paperwork nudge reads it).
const DOCUMENT_KINDS = ['warranty', 'policy', 'lease'];
// A home insurance premium is the one number a card keeps from a paper, and only as a typed amount with its period
// (never in a title or a note), so the money page can set this term beside the last (services/homeInsuranceCheck.js).
const premiumField = (description) => ({
  type: ['object', 'null'],
  description,
  properties: {
    amount_cents: { type: 'integer', minimum: homeInsuranceCheck.MIN_CENTS, maximum: homeInsuranceCheck.MAX_CENTS, description: 'The amount in cents: $1,842.00 is 184200.' },
    period: { type: 'string', enum: Object.keys(homeInsuranceCheck.PERIODS), description: 'What the amount covers: a year, six months or a month.' },
  },
  required: ['amount_cents', 'period'],
  additionalProperties: false,
});
// What HomeTask's checks take (HomeTask_type_chk, HomeTask_priority_chk).
const TASK_TYPES = ['reminder', 'chore', 'repair', 'project', 'shopping'];
const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
// The kinds of item the assistant records (HomeAsset categories, without consumables).
const ASSET_KINDS = ['appliance', 'electronics', 'furniture', 'tool', 'valuable', 'fixture', 'other'];
const ASSET_KIND_LABELS = {
  appliance: 'Appliance', electronics: 'Electronics', furniture: 'Furniture', tool: 'Tool', valuable: 'Valuable', fixture: 'Fixture', other: 'Other',
};
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
// Every kind a plan can be. The assistant drafts only the first five (rules.KINDS): an app that can't draw the
// newer kinds could run its card, and the plan would then not exist for that app.
const KIND_LABELS = {
  watch_party: 'Watch party', pickup_game: 'Pickup game', walk_coffee: 'Walk & coffee', study_group: 'Study group', playdate: 'Playdate',
  food_drinks: 'Food & drinks', game_night: 'Game night', outdoors: 'Outdoors', something_else: 'Something else',
};
// Kids' age bands as the apps write them (Android KidsAgeBand).
const AGE_LABELS = { under_2: 'Under 2', '2_3': '2–3', '4_5': '4–5', '6_8': '6–8', '9_12': '9–12' };
const agesText = (bands) => (Array.isArray(bands) && bands.length ? bands.map((band) => AGE_LABELS[band] || band).join(', ') : null);
const WHO_GETS_IN = {
  host_approves: { rules: [], text: 'You approve each person' },
  verified_neighbors: { rules: ['verified'], text: 'People with a verified address get in right away; you approve everyone else' },
  verified_and_hosted: { rules: ['verified', 'hosted_before'], text: "People with a verified address and people you've hosted get in right away; you approve everyone else" },
  hosted_before: { rules: ['hosted_before'], text: "People you've hosted before get in right away; you approve everyone else" },
  anyone_nearby: { rules: ['anyone_nearby'], text: 'Anyone nearby gets in right away' },
};

// ─── Definitions ───────────────────────────────────────────────────────────

const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'] });
const kidsAges = (description) => ({ type: ['array', 'null'], items: { type: 'string', enum: rules.KIDS_AGE_BANDS }, description });

/** draft_plan; with `playdates`, for people who have plans_playdates (the kind, its kids' ages and its rules). */
function draftPlanDefinition({ playdates = false, sports = false } = {}) {
  return {
    name: 'draft_plan',
    description: `Draft a new plan (a small meetup on the Plans map) for the person to post with one tap. Kinds: watch_party (a game or show to watch together), ${playdates ? 'playdate (kids play while their parents meet), ' : ''}pickup_game (a sport), walk_coffee (a walk, dog walk, stroller walk or coffee), study_group (studying together; public places only). Plans start within the next 14 days and last 15 minutes to 8 hours. Pickup games, ${playdates ? 'playdates, ' : ''}study groups and walks in public need a public place: give its name and the server finds it near them. Watch parties and walks may be at their own home. Neighbors read the title and about before they get in, while the place shows only to people who get in, so keep the place's name and any address out of them; where exactly to meet goes in guest_note. ${playdates ? "A playdate needs the ages of the kids it's for (details.kids_age_bands): use what they said, or ask in one short question. Its host approves each family, and its spots count families. Others see only its neighborhood until the host accepts them. " : ''}${sports ? "For listed sports games, use the game's start and end from find_games. " : ''}Make sensible assumptions (${sports ? '' : 'an hour and a half for games, '}8 spots${playdates ? '; for a playdate, an hour and a half and 4 families' : ''}) and name the main one in the note.`,
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: planKinds(playdates) },
        title: { type: 'string', description: 'Short title, up to 80 characters, e.g. "Pickleball, need 3". Public: never the place or an address.' },
        starts_local: sports ? nullable({ type: 'string', description: 'Start in their local time, YYYY-MM-DDTHH:MM. Null to use game_id time.' })
          : { type: 'string', description: 'Start in their local time, YYYY-MM-DDTHH:MM.' },
        ends_local: sports ? nullable({ type: 'string', description: 'End in their local time, YYYY-MM-DDTHH:MM. Null to use game_id time.' })
          : { type: 'string', description: 'End in their local time, YYYY-MM-DDTHH:MM.' },
        ...(sports ? {
          game_id: nullable({ type: 'string', description: 'A listed watch-party game id returned by find_games.' }),
          override_game_times: nullable({ type: 'boolean', description: 'True only if the person explicitly asked for different times from the game.' }),
        } : {}),
        spots: { type: 'integer', minimum: 1, maximum: 30, description: `How many people can join, not counting the host${playdates ? ' (for a playdate, how many families besides theirs)' : ''}.` },
        place_name: nullable({ type: 'string', description: 'A public place near them (a park, court, library, café), or null when at_home.' }),
        at_home: nullable({ type: 'boolean', description: 'True to host at their own home (watch parties and walks only).' }),
        who_gets_in: nullable({ type: 'string', enum: Object.keys(WHO_GETS_IN), description: 'Who gets in without the host approving. Null for the usual: people with a verified address in public, approval at home.' }),
        details: {
          type: ['object', 'null'],
          properties: {
            sport: nullable({ type: 'string', enum: rules.SPORTS }),
            level: nullable({ type: 'string', enum: rules.LEVELS }),
            extra_gear: nullable({ type: 'boolean' }),
            walk_kind: nullable({ type: 'string', enum: rules.WALK_KINDS }),
            pace: nullable({ type: 'string', enum: rules.PACES }),
            dogs_welcome: nullable({ type: 'boolean' }),
            subject: nullable({ type: 'string', description: 'Study groups: what they study, up to 60 characters.' }),
            study_style: nullable({ type: 'string', enum: rules.STUDY_STYLES }),
            game_label: nullable({ type: 'string', description: 'Watch parties: the game or show, e.g. "Seahawks vs. 49ers".' }),
            ...(playdates ? { kids_age_bands: kidsAges("Playdates: the ages of the kids it's for.") } : {}),
          },
          additionalProperties: false,
        },
        about: nullable({ type: 'string', description: 'A line about the plan, up to 500 characters. Public like the title: never the place or an address.' }),
        guest_note: nullable({ type: 'string', description: 'A note only people who get in see (where exactly to meet, what to bring).' }),
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['kind', 'title', 'starts_local', 'ends_local', 'spots', 'place_name', 'at_home', 'who_gets_in', 'details', 'about', 'guest_note', 'note'],
      additionalProperties: false,
    },
  };
}

/** draft_plan_ask; with `playdates`, a playdate's ask carries the family's kids and their ages. */
function draftPlanAskDefinition({ playdates = false } = {}) {
  const kids = playdates ? {
    kids_count: nullable({ type: 'integer', minimum: 1, maximum: 8, description: 'Playdates: how many of their kids are coming. Null for other plans.' }),
    kids_age_bands: kidsAges("Playdates: their kids' ages. Null for other plans."),
  } : {};
  return {
    name: 'draft_plan_ask',
    description: `Draft asking to join someone else's plan, with an optional short note to the host.${playdates ? " For a playdate their family asks: give how many of their kids are coming and their ages, or ask in one short question. Parents stay with their kids, and the host sees the kids' ages, never their names." : ''}`,
    input_schema: {
      type: 'object',
      properties: {
        plan_id: { type: 'string' },
        party_size: { type: 'integer', minimum: 1, maximum: 4, description: 'People coming including them.' },
        ...kids,
        ask_note: nullable({ type: 'string', description: 'Up to 280 characters to the host.' }),
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['plan_id', 'party_size', ...Object.keys(kids), 'ask_note', 'note'],
      additionalProperties: false,
    },
  };
}

// A plan from an event is a walk and coffee, a pickup game or a watch party, as the founder's Pulse
// rule has it for plans made from a conversation or an event (docs/product/pulse-build/01-build-spec.md,
// S14), or a study group, which Plans added after it. Never a playdate: a parent hosts one from Plans.
const EVENT_PLAN_KINDS = rules.KINDS.filter((kind) => kind !== 'playdate');

/** draft_plan_from_event: draft_plan's fields, with the event's time and place as the defaults. */
function draftPlanFromEventDefinition() {
  const plan = draftPlanDefinition().input_schema.properties;
  return {
    name: 'draft_plan_from_event',
    description: "Turn an event post on the Nearby feed (the post on screen, or one from find_posts) into a plan the person hosts around it, so neighbors can ask to join and see the place once they're in. Anyone who can see the event may; the plan is theirs, and whoever posted the event isn't told. It takes the event's time and place unless you give others. Kinds: watch_party (a game, match, race, show or movie to watch together), pickup_game (playing a sport), walk_coffee (a walk, hike, dog or stroller walk, coffee, or strolling a market, fair or festival together), study_group (studying or learning together). If the event is none of these (a concert, a meeting, a sale, a class, a fundraiser, a kids' event), don't call this: say a plan is a watch party, a pickup game, a walk and coffee or a study group, so this event can't be one, and offer to draft a reply asking who would like to go together. Never a playdate: those aren't made from posts. The title and about are public, so keep the event's place and any address out of them; where exactly to meet goes in guest_note. Make sensible assumptions (8 spots) and name the main one in the note. Draft the card each time they ask, even when an earlier reply had one for this event: the screen they ask from shows only the new reply.",
    input_schema: {
      type: 'object',
      properties: {
        post_id: { type: 'string', description: 'The event post: post_id from the screen context or find_posts.' },
        kind: { type: 'string', enum: EVENT_PLAN_KINDS },
        title: plan.title,
        starts_local: nullable({ type: 'string', description: "Null for the event's start. Otherwise their local time, YYYY-MM-DDTHH:MM, to meet before it or for part of a long event." }),
        ends_local: nullable({ type: 'string', description: "Null for the event's end (an hour and a half when it gives none)." }),
        spots: plan.spots,
        place_name: nullable({ type: 'string', description: "Null for the event's place. Otherwise a public place near them: the name of the place in the event's venue (\"Esther Short Park\"), or another place they ask for." }),
        at_home: plan.at_home,
        who_gets_in: plan.who_gets_in,
        details: plan.details,
        about: plan.about,
        guest_note: plan.guest_note,
        note: plan.note,
      },
      required: ['post_id', 'kind', 'title', 'starts_local', 'ends_local', 'spots', 'place_name', 'at_home', 'who_gets_in', 'details', 'about', 'guest_note', 'note'],
      additionalProperties: false,
    },
  };
}

const actionCardDefinitions = [
  {
    name: 'draft_sports_teams',
    description: 'Draft following or hiding teams the person chose. Only ids returned by find_teams in this turn are allowed. Follow and hide are additions to their existing choices, not replacement lists. Saving happens only when they tap Save teams.',
    input_schema: { type: 'object', properties: {
      follow: { type: 'array', items: { type: 'string' }, maxItems: 40 },
      hide: { type: 'array', items: { type: 'string' }, maxItems: 40 },
      note: { type: ['string', 'null'], description: NOTE },
    }, required: ['follow', 'hide', 'note'], additionalProperties: false },
  },
  draftPlanDefinition(),
  draftPlanFromEventDefinition(),
  {
    name: 'draft_plan_change',
    description: 'Draft a change to a plan the person hosts: the time, the place, spots, title or notes, or who gets in without them approving each person (who_gets_in: its entry rules). Only the fields that change. Moving the start more than 30 minutes or changing the place asks everyone who is in "Still coming?".',
    input_schema: {
      type: 'object',
      properties: {
        plan_id: { type: 'string' },
        title: nullable({ type: 'string', description: 'A new title. Public: never the place or an address.' }),
        starts_local: nullable({ type: 'string', description: 'New start, local time YYYY-MM-DDTHH:MM.' }),
        ends_local: nullable({ type: 'string', description: 'New end, local time YYYY-MM-DDTHH:MM.' }),
        spots: nullable({ type: 'integer', minimum: 1, maximum: 30 }),
        place_name: nullable({ type: 'string', description: 'A new public place near them.' }),
        about: nullable({ type: 'string', description: 'A new about line. Public: never the place or an address.' }),
        guest_note: nullable({ type: 'string', description: 'A new note for people who are in (where exactly to meet).' }),
        who_gets_in: nullable({ type: 'string', enum: Object.keys(WHO_GETS_IN), description: 'New entry rules: who gets in without them approving each person. anyone_nearby only for pickup games and walks in public; at home only hosted_before; a playdate\'s host approves each family. Null to leave them.' }),
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['plan_id', 'title', 'starts_local', 'ends_local', 'spots', 'place_name', 'about', 'guest_note', 'who_gets_in', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_plan_cancel',
    description: 'Draft cancelling a plan the person hosts, with a kind note to everyone who asked or is in.',
    input_schema: {
      type: 'object',
      properties: {
        plan_id: { type: 'string' },
        cancel_note: nullable({ type: 'string', description: 'Up to 280 characters, e.g. "Rained out, sorry! Next week?" People who asked but aren\'t in read it too: never the place or an address.' }),
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['plan_id', 'cancel_note', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_plan_requests',
    description: "Show the people waiting to join a plan the person hosts as a card with Accept and Decline for each. Use your note to point out who looks like a good fit from the signals (verified address, distance, plans joined, mutual connections, hosted before), but leave the choice to them.",
    input_schema: {
      type: 'object',
      properties: { plan_id: { type: 'string' }, note: { type: ['string', 'null'], description: NOTE } },
      required: ['plan_id', 'note'],
      additionalProperties: false,
    },
  },
  draftPlanAskDefinition(),
  {
    name: 'draft_plan_message',
    description: "Draft a message to everyone in a plan's group chat (the host and the people who are in). The chat exists once the host has let someone in.",
    input_schema: {
      type: 'object',
      properties: {
        plan_id: { type: 'string' },
        text: { type: 'string', description: 'The message, in their voice.' },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['plan_id', 'text', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_post_reply',
    description: 'Draft a reply to a post on the Nearby feed, or to one reply on it.',
    input_schema: {
      type: 'object',
      properties: {
        post_id: { type: 'string' },
        reply_to: nullable({ type: 'string', description: 'The reply_id being answered, or null to reply to the post.' }),
        text: { type: 'string', description: 'The reply, in their voice, up to 2000 characters.' },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['post_id', 'reply_to', 'text', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_post_solve',
    description: 'Draft marking one of the person\'s own open questions (ask posts) as solved.',
    input_schema: {
      type: 'object',
      properties: { post_id: { type: 'string' }, note: { type: ['string', 'null'], description: NOTE } },
      required: ['post_id', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_home_task',
    description: "Draft a reminder or household task in one of the person's homes, optionally assigned to someone in the household and repeating. Use get_household for the person's id when they name someone.",
    input_schema: {
      type: 'object',
      properties: {
        home_id: nullable({ type: 'string', description: 'Null for the home Today shows.' }),
        title: { type: 'string', description: 'Up to 255 characters, e.g. "Change the furnace filter".' },
        description: nullable({ type: 'string' }),
        task_type: { type: 'string', enum: TASK_TYPES },
        assignee_user_id: nullable({ type: 'string', description: 'A user_id from get_household, or null for no one in particular.' }),
        due_date: nullable({ type: 'string', description: 'Local date YYYY-MM-DD. Required when it repeats.' }),
        due_time: nullable({ type: 'string', description: 'Local time HH:MM, or null for 9:00 AM.' }),
        repeat: {
          type: ['object', 'null'],
          properties: {
            frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly'] },
            every: { type: 'integer', minimum: 1, maximum: 365, description: '1 for every day/week/month, 2 for every other, and so on.' },
          },
          required: ['frequency', 'every'],
          additionalProperties: false,
        },
        priority: nullable({ type: 'string', enum: TASK_PRIORITIES }),
        document: {
          type: ['object', 'null'],
          description: 'For a reminder about a home paper they sent (a warranty, policy or lease that ends): what it is, what ends and when, and the page. Null otherwise.',
          properties: {
            name: { type: 'string', description: 'What the paper is, in a few words ("Water heater warranty", "Home insurance policy"). Never a number from it.' },
            kind: { type: 'string', enum: DOCUMENT_KINDS },
            ends_on: { type: 'string', description: 'The day it ends, YYYY-MM-DD, as printed.' },
            page: { type: ['integer', 'null'], minimum: 1, description: 'The page the date is on; null for a photo.' },
            starts_on: nullable({ type: 'string', description: 'Only for an insurance policy on this home: the day the policy term starts, YYYY-MM-DD, as printed (a renewal page is often for a term that has not started). Null otherwise.' }),
            insurer: nullable({ type: 'string', description: 'Only for an insurance policy on this home: the insurer\'s name as printed ("State Farm"). Null otherwise.' }),
            premium: premiumField('Only for an insurance policy on this home (homeowners, condo, renters, landlord, flood or earthquake): the total premium for the term, as printed. Null when the page prints none, or for any other paper.'),
            last_premium: premiumField('The premium for the term before, only when this same page prints it (a renewal notice often does). Null otherwise; never work it out.'),
          },
          required: ['name', 'kind', 'ends_on', 'page', 'starts_on', 'insurer', 'premium', 'last_premium'],
          additionalProperties: false,
        },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['home_id', 'title', 'description', 'task_type', 'assignee_user_id', 'due_date', 'due_time', 'repeat', 'priority', 'document', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_home_task_update',
    description: "Draft a change to one of the household's tasks: mark it done, move its due date, or give it to someone in the household. Use list_home_tasks for the task_id and get_household for a person's id. Only what changes.",
    input_schema: {
      type: 'object',
      properties: {
        home_id: nullable({ type: 'string', description: 'The home the task is in (list_home_tasks gives it), or null for the home Today shows.' }),
        task_id: { type: 'string' },
        done: nullable({ type: 'boolean', description: 'True to mark it done.' }),
        due_date: nullable({ type: 'string', description: 'A new due date, local YYYY-MM-DD.' }),
        due_time: nullable({ type: 'string', description: 'Local time HH:MM, or null for 9:00 AM.' }),
        assignee_user_id: nullable({ type: 'string', description: 'Who it is for now: a user_id from get_household.' }),
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['home_id', 'task_id', 'done', 'due_date', 'due_time', 'assignee_user_id', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_home_year',
    description: "Plan a year of upkeep for one of the person's homes (\"plan our year\", \"what should we do to the house this year\"): one card with up to 12 tasks, each with a date, who it's for and a repeat, from the ages in the home's systems record and the region's seasonal checklist. Each task has its own Add. Leave out what they say they already do.",
    input_schema: {
      type: 'object',
      properties: {
        home_id: nullable({ type: 'string', description: 'Null for the home Today shows.' }),
        assignee_user_id: nullable({ type: 'string', description: 'Someone from get_household the tasks are for, when they say so; null for anyone at home.' }),
        leave_out: { type: ['array', 'null'], items: { type: 'string' }, description: 'Words naming tasks to leave out, e.g. ["gutters"] when a service does them. Null for none.' },
        note: { type: ['string', 'null'], description: `${NOTE} Never say what is or isn't on their list: the card leaves out their open tasks and names them, and a card from earlier in the chat may never have been added.` },
      },
      required: ['home_id', 'assignee_user_id', 'leave_out', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_home_system',
    description: "Draft recording the year one of the home's six building systems was installed, in the systems record on the Place tab (it replaces the estimate from the year the home was built). Use the year they tell you, or the install or manufacture date on a label, an invoice or an inspection report they sent. One card per system.",
    input_schema: {
      type: 'object',
      properties: {
        home_id: nullable({ type: 'string', description: 'Null for the home Today shows.' }),
        system: { type: 'string', enum: SYSTEM_DEFS.map((def) => def.key), description: 'hvac is heating and cooling (a furnace, a heat pump, central air).' },
        installed_year: { type: 'integer', minimum: 1900, maximum: 2100 },
        source: {
          type: ['object', 'null'],
          description: 'The paper or photo the year comes from; null when they told you.',
          properties: {
            name: { type: 'string', description: 'What it is, in a few words ("Water heater label", "Inspection report"). Never a number from it.' },
            page: { type: ['integer', 'null'], minimum: 1, description: 'The page the year is on; null for a photo.' },
          },
          required: ['name', 'page'],
          additionalProperties: false,
        },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['home_id', 'system', 'installed_year', 'source', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_home_asset',
    description: "Draft adding an appliance or another item to the home's records: its make and model, when it was bought and until when its warranty runs, from what they tell you or a receipt, a label or a warranty they sent. The six building systems (roof, heating and cooling, water heater, electrical panel, sewer or septic, windows) go in draft_home_system instead.",
    input_schema: {
      type: 'object',
      properties: {
        home_id: nullable({ type: 'string', description: 'Null for the home Today shows.' }),
        name: { type: 'string', description: 'What it is, e.g. "Dishwasher" or "Refrigerator", up to 120 characters.' },
        category: { type: 'string', enum: ASSET_KINDS },
        brand: nullable({ type: 'string' }),
        model: nullable({ type: 'string', description: 'The model name or number on the label. Never the serial number.' }),
        room: nullable({ type: 'string', description: 'Where it is, e.g. "Kitchen".' }),
        purchase_date: nullable({ type: 'string', description: 'The day it was bought, YYYY-MM-DD. Null if unknown; an installation date is not a purchase date. Save installation details with draft_home_system instead.' }),
        warranty_ends: nullable({ type: 'string', description: 'The last day of its warranty, YYYY-MM-DD.' }),
        source: {
          type: ['object', 'null'],
          description: 'The paper or photo these come from; null when they told you.',
          properties: {
            name: { type: 'string', description: 'What it is, in a few words ("Dishwasher receipt"). Never a number from it.' },
            page: { type: ['integer', 'null'], minimum: 1, description: 'The page; null for a photo.' },
          },
          required: ['name', 'page'],
          additionalProperties: false,
        },
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['home_id', 'name', 'category', 'brand', 'model', 'room', 'purchase_date', 'warranty_ends', 'source', 'note'],
      additionalProperties: false,
    },
  },
  {
    name: 'draft_notification_settings',
    description: 'Draft a change to the person\'s notification settings: quiet hours (HH:MM, 24-hour), the morning and evening briefings and their times, weather and air alerts, home reminders, and Suggestions from Pantopus. Only the fields that change.',
    input_schema: {
      type: 'object',
      properties: {
        quiet_hours_start: nullable({ type: 'string', description: 'HH:MM when quiet hours begin, e.g. "21:00".' }),
        quiet_hours_end: nullable({ type: 'string', description: 'HH:MM when they end, e.g. "08:00".' }),
        morning_briefing: nullable({ type: 'boolean' }),
        morning_briefing_time: nullable({ type: 'string', description: 'HH:MM.' }),
        evening_briefing: nullable({ type: 'boolean' }),
        evening_briefing_time: nullable({ type: 'string', description: 'HH:MM.' }),
        weather_alerts: nullable({ type: 'boolean' }),
        air_quality_alerts: nullable({ type: 'boolean' }),
        home_reminders: nullable({ type: 'boolean' }),
        suggestions_enabled: nullable({ type: 'boolean', description: 'Suggestions from Pantopus: a morning brief with buttons, and at most two nudges a day, never during quiet hours.' }),
        note: { type: ['string', 'null'], description: NOTE },
      },
      required: ['quiet_hours_start', 'quiet_hours_end', 'morning_briefing', 'morning_briefing_time', 'evening_briefing', 'evening_briefing_time', 'weather_alerts', 'air_quality_alerts', 'home_reminders', 'suggestions_enabled', 'note'],
      additionalProperties: false,
    },
  },
];

// The card tools that differ for people with plans_playdates.
const playdateCardDefinitions = [draftPlanDefinition({ playdates: true }), draftPlanAskDefinition({ playdates: true })];

const PLAN_CARD_TOOLS = new Set(['draft_sports_teams', 'draft_plan', 'draft_plan_from_event', 'draft_plan_change', 'draft_plan_cancel', 'show_plan_requests', 'draft_plan_ask', 'draft_plan_message']);

// ─── Envelope ──────────────────────────────────────────────────────────────

function line(label, value) {
  const text = typeof value === 'string' ? clip(value, 300) : (value == null ? null : String(value));
  return text ? { label, value: text } : null;
}

function card(type, { title, lines = [], warnings = [], actions = [], items = null, expiresAt = null }) {
  return {
    id: crypto.randomUUID(),
    card: type,
    title: clip(title, 80) || 'Pantopus',
    lines: lines.filter(Boolean),
    warnings: warnings.filter(Boolean),
    note: null,
    expires_at: expiresAt,
    actions,
    ...(items ? { items } : {}),
  };
}

function action(id, label, request, done, { style = 'primary', then = null } = {}) {
  return { id, label, style, request, ...(then ? { then } : {}), done };
}

function finished(draft, note, closing) {
  const text = typeof note === 'string' && note.trim() ? clip(note, 300) : null;
  return { draftType: 'action', draft: { ...draft, note: text }, valid: true, note: text, closing };
}

const sessionHeaders = (ctx) => (ctx.sessionScope ? { 'x-pantopus-session-scope': ctx.sessionScope } : null);

async function plansOn(ctx) {
  if (typeof ctx.plansEnabled === 'boolean') return ctx.plansEnabled;
  return isFeatureEnabled('plans', ctx.user).catch(() => false);
}

const userFor = (ctx) => ({ id: ctx.userId, role: ctx.user?.role || null });

async function planFor(planId, ctx) {
  if (!isUuid(planId)) return { error: 'That is not a plan id. Use find_plans first.' };
  const viewer = await loadViewer(userFor(ctx));
  const { plan, body } = await planService.getForViewer(planId, viewer);
  if (!body) return { error: "That plan isn't available to them." };
  return { plan, body, viewer };
}

// ─── Plans ─────────────────────────────────────────────────────────────────

// The place picker's order for a playdate (PlanPlaceFit).
const PLAYDATE_PLACES = ['playground', 'park', 'library', 'community_center'];

/**
 * The first public place matching `name` near the person, from the place picker's own search
 * (OpenStreetMap, cached for a day per area): the nearest, or for a playdate the picker's order
 * (PlanPlaceFit: playgrounds, parks, libraries and community centers first, never a bar).
 * { loading: true } when that search has no answer yet (an area seen for the first time, or its
 * servers are slow), so the person can be told.
 */
async function findPublicPlace(name, origin, kind = null) {
  const query = clip(name, 60);
  if (!query || !origin) return null;
  try {
    const result = await Promise.race([
      planPlaces.placesNear({ latitude: origin.latitude, longitude: origin.longitude, q: query }),
      new Promise((resolve) => { setTimeout(() => resolve({ places: [], loading: true }), 9000).unref?.(); }),
    ]);
    let places = result?.places || [];
    if (kind === 'playdate') {
      const rank = (place) => (PLAYDATE_PLACES.includes(place.category) ? PLAYDATE_PLACES.indexOf(place.category) : PLAYDATE_PLACES.length);
      places = places.filter((place) => place.category !== 'bar').sort((a, b) => rank(a) - rank(b));
    }
    if (places.length) return places[0];
    return result?.loading ? { loading: true } : null;
  } catch (err) {
    logger.warn('assistant place search failed', { error: err.message });
    return { loading: true };
  }
}

const PLACES_LOADING = "Places near them aren't loading right now (the map's place search is slow or busy). Say so, and offer to try again in a minute, or link them to plan_new to pick the place themselves.";

// A plan's title and about show to everyone nearby; the place shows only to people who get in.
// The person may name the place when they ask ("pickleball at Crown Park"), so the assistant's
// draft must not copy it where everyone reads it.

// Street words as people shorten them. Public text and place names both go through plainWords,
// so "625 NE 4th Ave" matches a place at "625 Northeast 4th Avenue", and "Ln" a home's "Lane".
const SHORT_WORDS = {
  avenue: 'ave', street: 'st', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct', boulevard: 'blvd', place: 'pl',
  parkway: 'pkwy', highway: 'hwy', terrace: 'ter', circle: 'cir',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', north: 'n', south: 's', east: 'e', west: 'w',
};
const STREET_ENDINGS = new Set(['ave', 'st', 'rd', 'dr', 'ln', 'ct', 'blvd', 'pl', 'pkwy', 'hwy', 'ter', 'cir', 'way']);
const plainWords = (value) => String(value || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((word) => SHORT_WORDS[word] || word).join(' ');

/**
 * The ways a place can be named: its name and the park a court or playground is named after; its
 * street line (without a unit), that street without the number, and the number and street without
 * the "Ave" or "Ln".
 */
function placeNames(...places) {
  const names = [];
  for (const place of places) {
    if (!place) continue;
    const name = typeof place === 'string' ? place : place.name;
    names.push(name, planPlaces.parkNameOf(name));
    if (typeof place === 'string') continue;
    const street = plainWords(String(place.address || '').split(',')[0]
      .replace(/\s+(?:#|(?:apt|apartment|unit|suite|ste)\b).*$/i, ''));
    const words = street.split(' ');
    const numbered = words.length > 1 && /^\d+[a-z]?$/.test(words[0]);
    names.push(street, numbered ? words.slice(1).join(' ') : null);
    if (numbered && STREET_ENDINGS.has(words[words.length - 1])) names.push(words.slice(0, -1).join(' '));
  }
  return [...new Set(names.map(plainWords).filter((words) => words.length >= 5))];
}

/** The name or address in `names` that the public text gives away, or null. */
function placeGivenAway(texts, names) {
  const text = ` ${texts.map(plainWords).filter(Boolean).join(' ')} `;
  return names.find((words) => text.includes(` ${words} `)) || null;
}

const keepPlacePrivate = (named) => ({
  error: `The title and about are public: neighbors read them before they get in, and the place shows only to people who get in. Write them again without "${named}"; where exactly to meet goes in guest_note.`,
});

function detailsInput(kind, details) {
  const d = details || {};
  if (kind === 'pickup_game') return { sport: d.sport || undefined, level: d.level || undefined, extra_gear: d.extra_gear ?? undefined };
  if (kind === 'walk_coffee') return { walk_kind: d.walk_kind || undefined, pace: d.pace || undefined, dogs_welcome: d.dogs_welcome ?? undefined };
  if (kind === 'study_group') return { subject: d.subject || undefined, study_style: d.study_style || undefined };
  if (kind === 'watch_party') return d.game_label ? { game: { label: d.game_label } } : {};
  if (kind === 'playdate') return { kids_age_bands: d.kids_age_bands || undefined };
  return {};
}

/** A stored value as a card shows it: "stroller_walk" -> "Stroller walk". */
const shown = (value) => (value ? String(value).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : value);

function detailLines(kind, details) {
  const d = details || {};
  if (kind === 'pickup_game') return [line('Sport', shown(d.sport)), line('Level', shown(d.level)), d.extra_gear ? line('Gear', 'Extra gear to share') : null];
  // "Walk", not a second "Kind": the card's first row is already the plan's kind. A plain walk says nothing the kind
  // row hasn't ("Walk · Walk"), so only a dog walk, a stroller walk or coffee gets the row.
  if (kind === 'walk_coffee') return [line('Walk', d.walk_kind === 'walk' ? null : shown(d.walk_kind)), line('Pace', shown(d.pace)), d.dogs_welcome ? line('Dogs', 'Welcome') : null];
  if (kind === 'study_group') return [line('Subject', d.subject), line('Style', d.study_style === 'together' ? 'Working through it together' : 'Quiet study')];
  if (kind === 'watch_party') return [line('Watching', d.game?.label)];
  if (kind === 'playdate') return [line('Kids’ ages', agesText(d.kids_age_bands))];
  return [];
}

async function draftPlan(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  if (!rules.KINDS.includes(args.kind)) return { error: 'Choose one of the plan kinds.' };
  const viewer = await loadViewer(userFor(ctx));
  // A playdate needs plans_playdates (planActions checks it again, with the rest); anyone on Pantopus may host one.
  const playdate = args.kind === 'playdate';
  if (playdate && !viewer.playdatesFlag) return { error: 'Choose one of the plan kinds.' };
  if (playdate && !args.details?.kids_age_bands?.length) {
    return { error: "A playdate needs the ages of the kids it's for. Ask how old the kids are, in one short question." };
  }
  let game = null;
  if (args.game_id) {
    if (args.kind !== 'watch_party' || !viewer.sportsFlag) return { error: 'Game identity is available only for sports watch parties.' };
    const source = require('../plans/planGames');
    const listed = ctx.sportsGames?.get(args.game_id) || (await source.gamesForViewer(
      { ...viewer, sports: { ...viewer.sports, watch: 'on' } }, 'composer'
    )).games.find((candidate) => candidate.id === args.game_id);
    game = await source.resolveGame(args.game_id, listed?.team);
    if (!game || Date.parse(game.ends_at) - 30 * 60000 <= Date.now()) return { error: 'That game is no longer listed. Use find_games again.' };
  }
  const startsAt = game && args.override_game_times !== true ? game.starts_at : localToUtc(args.starts_local, ctx.timeZone);
  const endsAt = game && args.override_game_times !== true ? game.ends_at : localToUtc(args.ends_local, ctx.timeZone);
  if (!startsAt || !endsAt) return { error: 'Give the start and end as local times, YYYY-MM-DDTHH:MM.' };

  let place;
  if (args.at_home) {
    const home = viewer.homes.find((h) => h.trusted && h.point);
    if (!home) return { error: 'They have no home on Pantopus they can host at. Suggest a public place instead.' };
    place = { kind: 'home', home_id: home.id };
  } else {
    if (!args.place_name) return { error: 'A public place is needed. Ask where, or suggest a park, court, library or café near them.' };
    const found = await findPublicPlace(args.place_name, viewer.origin, args.kind);
    if (found?.loading) return { error: PLACES_LOADING };
    if (!found) return { error: `No public place called "${args.place_name}" was found near them. Ask for another place or a nearby landmark.` };
    place = { kind: 'public', name: found.name, address: found.address || null, latitude: found.latitude, longitude: found.longitude };
  }

  const who = WHO_GETS_IN[args.who_gets_in] || (place.kind === 'home' ? WHO_GETS_IN.host_approves : WHO_GETS_IN.verified_neighbors);
  const input = {
    kind: args.kind,
    title: args.title,
    about: args.about || null,
    guest_note: args.guest_note || null,
    starts_at: startsAt,
    ends_at: endsAt,
    spots: args.spots,
    place,
    auto_rules: who.rules,
    join_requirement: 'located',
    details: game ? { game } : detailsInput(args.kind, args.details),
  };

  let checked;
  try {
    checked = await planActions.previewPlan(userFor(ctx), input);
  } catch (err) {
    if (err instanceof planActions.PlanError) return { error: err.message };
    throw err;
  }
  const publicText = [checked.title, checked.about, args.details?.subject, args.details?.game_label];
  // At home, the home's address is what stays out; a place_name there would be words like "my place".
  const named = placeGivenAway(publicText, placeNames(checked.place, checked.place.kind === 'home' ? null : args.place_name));
  if (named) return keepPlacePrivate(named);
  const appliedWho = Object.values(WHO_GETS_IN).find((w) => w.rules.join() === checked.autoRules.join()) || WHO_GETS_IN.host_approves;
  const body = {
    kind: checked.kind,
    title: checked.title,
    about: checked.about || null,
    guest_note: checked.guestNote,
    starts_at: checked.startsAt,
    ends_at: checked.endsAt,
    spots: checked.spots,
    place: checked.place.kind === 'home'
      ? { kind: 'home', home_id: checked.place.home_id }
      : { kind: 'public', name: checked.place.name, address: checked.place.address, latitude: checked.place.latitude, longitude: checked.place.longitude },
    auto_rules: checked.autoRules,
    join_requirement: checked.joinRequirement,
    details: checked.details,
  };
  const where = checked.place.kind === 'home'
    ? 'Your place'
    : [checked.place.name, checked.place.address].filter(Boolean).join(', ');
  const draft = card('plan_create', {
    title: checked.title,
    lines: [
      line('Kind', KIND_LABELS[checked.kind]),
      line('When', whenLabel(checked.startsAt, checked.endsAt, checked.timezone)),
      line('Where', where),
      line(playdate ? 'Families' : 'Spots', `${checked.spots}`),
      line('Who gets in', playdate ? 'You approve each family' : appliedWho.text),
      ...detailLines(checked.kind, checked.details),
      line('About', checked.about),
      line(playdate ? 'Note for families' : 'Note for guests', checked.guestNote),
    ],
    warnings: playdate
      ? [
        'Until you accept a family, they see only the general area and the part of the day.',
        'Parents stay with their kids the whole time; only kids’ ages are shared, never names.',
      ]
      : [
        checked.place.kind === 'home'
          ? 'Others see the title and about. Only people you accept see your address.'
          : 'Others see the title, about and area; they see the exact place once they get in.',
      ],
    actions: [action('confirm', 'Post plan', { method: 'POST', path: '/api/plans', body },
      { label: 'Plan posted', link: linkFor('plan', '{{response.id}}') })],
    expiresAt: checked.startsAt,
  });
  return finished(draft, args.note, "Here's your plan. Check it, then tap Post plan.");
}

// ─── Plans from events ─────────────────────────────────────────────────────

// An event with no end uses this duration; listed sports games use their schedule instead.
const EVENT_PLAN_MINUTES = 90;
const MAX_PLAN_MS = rules.LIMITS.maxDurationMinutes * 60 * 1000;

/** The event post as the person can read it. Its venue is what the post shows everyone who reads it. */
async function readableEvent(postId, ctx) {
  if (!isUuid(postId)) return { error: 'That is not a post id. Use the post on screen or find_posts.' };
  const { data: post, error } = await supabaseAdmin.from('Post')
    .select(`${POST_READ_SELECT}, title, content, post_type, event_date, event_end_date, event_venue`)
    .eq('id', postId).maybeSingle();
  if (error) throw new Error(`Post read failed: ${error.message}`);
  if (!post || !(await canReadPost(post, ctx.userId))) return { error: "That post isn't available to them." };
  if (post.post_type !== 'event') return { error: "That post isn't an event. For a plan of their own, use draft_plan." };
  return { event: post };
}

/** The names a venue may be on the map by: before its first comma, as written, and the park it names. */
function venueNames(venue) {
  const text = clip(venue, 120);
  if (!text) return [];
  const first = text.split(',')[0].trim();
  return [...new Set([first, text, planPlaces.parkNameOf(first)].filter((name) => name && name.length >= 3))];
}

/**
 * An event time as the post page shows it: composers post the poster's wall clock labelled UTC
 * (iOS PulseComposeViewModel.isoDateTime, PulseEventDetails), so "10:00Z" is 10:00 where they are.
 * A plan's own post (post_metadata.plan, set by Plans) holds the real moment: pass the person's
 * `zone` to read it there.
 */
function eventWallClock(iso, zone = 'utc') {
  const at = DateTime.fromISO(String(iso || ''), { zone: 'utc' }).setZone(zone);
  return at.isValid ? at.toFormat("yyyy-LL-dd'T'HH:mm") : null;
}

/** The next quarter hour at least 5 minutes away: when a plan for an event under way starts. */
function nextQuarterHour() {
  const quarter = 15 * 60 * 1000;
  return new Date(Math.ceil((Date.now() + 5 * 60 * 1000) / quarter) * quarter).toISOString();
}

/**
 * A plan the person hosts around an event post they can see: the event's time and its place
 * (found by its venue's name among public places near them, as draft_plan finds one), checked
 * by draft_plan's own rules. The plan isn't linked to the post, and its poster isn't told.
 */
async function draftPlanFromEvent(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  if (args.kind === 'playdate') return { error: "Playdates aren't made from posts. Say so: a parent hosts one from the Plans tab." };
  if (!EVENT_PLAN_KINDS.includes(args.kind)) {
    return { error: 'Choose a watch party, a pickup game, a walk and coffee or a study group, or say this event is none of them.' };
  }
  const found = await readableEvent(args.post_id, ctx);
  if (found.error) return found;
  const { event } = found;

  // When: the event's own time, as its page shows it, unless they gave another.
  const now = Date.now();
  const eventZone = event.post_metadata?.plan === true ? zoneOr(ctx.timeZone) : 'utc';
  const eventStartLocal = eventWallClock(event.event_date, eventZone);
  const eventEndLocal = eventWallClock(event.event_end_date, eventZone);
  const eventStart = Date.parse(localToUtc(eventStartLocal, ctx.timeZone) || '');
  const eventEnd = Date.parse(localToUtc(eventEndLocal, ctx.timeZone) || '');
  if (Number.isFinite(eventEnd) && eventEnd <= now) return { error: 'This event is over, so there is nothing to plan around it. Say so.' };
  let startsLocal = args.starts_local || null;
  if (!startsLocal) {
    if (!Number.isFinite(eventStart)) return { error: "The event doesn't say when it is. Ask when they'd like to meet, in one short question." };
    if (eventStart > now) startsLocal = eventStartLocal;
    else if (Number.isFinite(eventEnd)) startsLocal = nextQuarterHour();
    else return { error: "The event has started and doesn't say when it ends. Ask when they'd like to meet, in one short question." };
  }
  let endsLocal = args.ends_local || null;
  if (!endsLocal) {
    const from = Date.parse(localToUtc(startsLocal, ctx.timeZone) || '');
    if (!Number.isFinite(from)) return { error: 'Give the start as a local time, YYYY-MM-DDTHH:MM.' };
    if (Number.isFinite(eventEnd) && eventEnd > from) {
      if (eventEnd - from > MAX_PLAN_MS) {
        return { error: `The event runs longer than a plan can (up to ${rules.LIMITS.maxDurationMinutes / 60} hours). Ask which part of it they'd like to meet for, or choose a sensible window and name it in the note.` };
      }
      endsLocal = eventEndLocal;
    } else {
      endsLocal = new Date(from + EVENT_PLAN_MINUTES * 60 * 1000).toISOString();
    }
  }

  // Where: the event's place as its post names it, when it is a public place near them.
  let placeName = args.at_home ? null : clip(args.place_name, 120);
  if (!args.at_home && !placeName) {
    const names = venueNames(event.event_venue);
    if (!names.length) return { error: "The event doesn't say where it is. Ask where they'd like to meet: a park, court, library or café near them." };
    const viewer = await loadViewer(userFor(ctx));
    for (const name of names) {
      const place = await findPublicPlace(name, viewer.origin, args.kind);
      if (place?.loading) return { error: PLACES_LOADING };
      if (place) {
        placeName = name;
        break;
      }
    }
    if (!placeName) {
      return { error: `No public place matching the event's venue ("${clip(event.event_venue, 80)}") was found within about 3 miles of them, and plans meet near where the host lives or is. Say so, and ask for a public place near them to meet before or after it.` };
    }
  }

  const drafted = await draftPlan({
    kind: args.kind,
    title: args.title,
    starts_local: startsLocal,
    ends_local: endsLocal,
    spots: args.spots,
    place_name: placeName,
    at_home: args.at_home || null,
    who_gets_in: args.who_gets_in || null,
    details: args.details || null,
    about: args.about || null,
    guest_note: args.guest_note || null,
    note: args.note,
  }, ctx);
  if (drafted.draftType !== 'action') return drafted;
  const { draft } = drafted;
  // The event's place stays out of the public text too, however its post names it.
  const { body } = draft.actions[0].request;
  if (body.place.kind === 'public') {
    const named = placeGivenAway([body.title, body.about, args.details?.subject, args.details?.game_label], placeNames(...venueNames(event.event_venue)));
    if (named) return keepPlacePrivate(named);
  }
  draft.lines = [line('Event', clip(event.title, 80) || clip(event.content, 80)), ...draft.lines].filter(Boolean);
  if (String(event.user_id) !== String(ctx.userId)) draft.warnings = [...draft.warnings, "It's your own plan: whoever posted the event isn't told."];
  return { ...drafted, closing: "Here's a plan for the event. Check it, then tap Post plan." };
}

// The entry rules a plan can use, as planActions keeps them (normalizeAutoRules): none for playdates,
// only "people I've hosted" at home, and "anyone nearby" only for pickup games and walks.
function entryRulesFor(kind, placeKind, requested) {
  if (kind === 'playdate') return [];
  return requested.filter((rule) => (placeKind === 'home' ? rule === 'hosted_before' : rule !== 'anyone_nearby' || ['pickup_game', 'walk_coffee'].includes(kind)));
}

async function draftPlanChange(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  const found = await planFor(args.plan_id, ctx);
  if (found.error) return found;
  const { body: plan, viewer } = found;
  if (plan.viewer.role !== 'host') return { error: 'Only the host can change this plan.' };
  if (plan.state === 'ended' || plan.state === 'cancelled') return { error: 'This plan is over.' };
  // Seats taken by people who are in (PlanCard going_count), as planActions.editPlan counts them.
  const going = plan.going_count || 0;

  const patch = {};
  const lines = [];
  const warnings = [];
  if (args.title) { patch.title = args.title; lines.push(line('Title', args.title)); }
  if (args.starts_local || args.ends_local) {
    const zone = plan.timezone || ctx.timeZone;
    const duration = new Date(plan.ends_at) - new Date(plan.starts_at);
    const startsAt = args.starts_local ? localToUtc(args.starts_local, zone) : plan.starts_at;
    let endsAt = args.ends_local ? localToUtc(args.ends_local, zone) : null;
    if (!startsAt) return { error: 'Give the new start as a local time, YYYY-MM-DDTHH:MM.' };
    if (!endsAt) endsAt = new Date(new Date(startsAt).getTime() + duration).toISOString();
    patch.starts_at = startsAt;
    patch.ends_at = endsAt;
    lines.push(line('When', whenLabel(startsAt, endsAt, zone)));
    if (Math.abs(new Date(startsAt) - new Date(plan.starts_at)) > 30 * 60 * 1000 && going > 0) {
      warnings.push('Everyone who is in will be asked "Still coming?".');
    }
  }
  if (Number.isInteger(args.spots)) {
    if (args.spots < going) return { error: `${going} ${going === 1 ? 'person is' : 'people are'} in, so spots can't go below that.` };
    patch.spots = args.spots;
    lines.push(line('Spots', `${args.spots}`));
  }
  if (args.place_name) {
    const place = await findPublicPlace(args.place_name, viewer.origin, plan.kind);
    if (place?.loading) return { error: PLACES_LOADING };
    if (!place) return { error: `No public place called "${args.place_name}" was found near them.` };
    patch.place = { kind: 'public', name: place.name, address: place.address || null, latitude: place.latitude, longitude: place.longitude };
    lines.push(line('Where', [place.name, place.address].filter(Boolean).join(', ')));
    if (going > 0) warnings.push('Everyone who is in will be asked "Still coming?".');
  }
  if (args.about) { patch.about = args.about; lines.push(line('About', args.about)); }
  if (args.guest_note) { patch.guest_note = args.guest_note; lines.push(line('Note for guests', args.guest_note)); }
  if (args.who_gets_in) {
    const who = WHO_GETS_IN[args.who_gets_in];
    if (!who) return { error: `who_gets_in must be one of ${Object.keys(WHO_GETS_IN).join(', ')}.` };
    const placeKind = patch.place ? 'public' : found.plan.place_kind;
    if (entryRulesFor(found.plan.kind, placeKind, who.rules).join() !== who.rules.join()) {
      if (found.plan.kind === 'playdate') return { error: "A playdate's host approves each family; nobody gets in on their own. Say so; no card." };
      if (placeKind === 'home') return { error: "At their home only people they've hosted before can get in on their own (hosted_before); everyone else waits for them. Say so, and offer that instead." };
      return { error: 'Anyone nearby can get in on their own only for pickup games and walks. Offer verified_neighbors or verified_and_hosted instead.' };
    }
    patch.auto_rules = who.rules;
    lines.push(line('Who gets in', who.text));
  }
  if (!Object.keys(patch).length) return { error: 'Nothing to change. Ask what they want to change.' };
  if (patch.title || patch.about) {
    const current = { name: found.plan.place_name, address: found.plan.place_address };
    const named = placeGivenAway([patch.title, patch.about], placeNames(current, patch.place, args.place_name));
    if (named) return keepPlacePrivate(named);
  }

  const draft = card('plan_edit', {
    title: `Change "${clip(plan.title, 60)}"`,
    lines,
    warnings: [...new Set(warnings)],
    actions: [action('confirm', 'Save changes', { method: 'PATCH', path: `/api/plans/${plan.id}`, body: patch },
      { label: 'Plan updated', link: linkFor('plan', plan.id) })],
    expiresAt: plan.ends_at,
  });
  return finished(draft, args.note, 'Here are the changes. Tap Save changes to update the plan.');
}

async function draftPlanCancel(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  const found = await planFor(args.plan_id, ctx);
  if (found.error) return found;
  const plan = found.body;
  if (plan.viewer.role !== 'host') return { error: 'Only the host can cancel this plan.' };
  if (plan.state === 'ended' || plan.state === 'cancelled') return { error: 'This plan is already over.' };
  const note = clip(args.cancel_note, 280);
  // The note also goes to people who asked and were never let in, who don't see the place.
  const named = note && placeGivenAway([note], placeNames({ name: found.plan.place_name, address: found.plan.place_address }));
  if (named) return { error: `People who asked but aren't in get this note too, and they don't see the place. Write it again without "${named}".` };
  const draft = card('plan_cancel', {
    title: `Cancel "${clip(plan.title, 60)}"`,
    lines: [line('When', whenLabel(plan.starts_at, plan.ends_at, plan.timezone || ctx.timeZone)), line('Note', note)],
    warnings: ['Everyone who asked or is in will be told, and the plan comes off the map.'],
    actions: [action('confirm', 'Cancel plan', { method: 'POST', path: `/api/plans/${plan.id}/cancel`, body: note ? { note } : {} },
      { label: 'Plan cancelled' }, { style: 'destructive' })],
    expiresAt: plan.ends_at,
  });
  return finished(draft, args.note, 'Tap Cancel plan if you want to call it off.');
}

async function showPlanRequests(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  const found = await planFor(args.plan_id, ctx);
  if (found.error) return found;
  const plan = found.body;
  if (plan.viewer.role !== 'host') return { error: 'Only the host sees who asked to join.' };
  const requests = await planActions.listRequests(userFor(ctx), plan.id);
  const waiting = [...requests.pending, ...requests.waitlisted];
  if (!waiting.length) return { message: 'Nobody is waiting to join this plan right now.' };

  let sharesAddress = false;
  if (found.plan?.place_kind === 'home') {
    const { count } = await supabaseAdmin.from('PlanRequest').select('id', { count: 'exact', head: true })
      .eq('post_id', plan.id).eq('decided_by', 'host').in('status', ['accepted', 'left', 'removed']);
    sharesAddress = !count;
  }
  const base = `/api/plans/${plan.id}/requests`;
  const items = waiting.slice(0, 10).map((r) => {
    const party = r.party_size > 1 ? ` + ${r.party_size - 1}` : '';
    // Who is said to be coming: changed before the host taps, nobody is let in (planActions.decide).
    const shown = plan.kind === 'playdate' ? { kids_count: r.kids_count || 1 } : { party_size: r.party_size };
    return {
      id: r.id,
      title: `${r.user.display_name}${party}`,
      lines: [
        line('Address', r.user.verified_address ? 'Verified' : 'Not verified'),
        line('Distance', distanceWords(r.user.distance_band)),
        line('Plans joined', `${r.user.plans_joined}`),
        r.user.mutual_connections ? line('Mutual connections', `${r.user.mutual_connections}`) : null,
        r.user.hosted_before ? line('Before', "You've hosted them") : null,
        r.user.new_to_pantopus ? line('New', 'New to Pantopus') : null,
        // A playdate's family: its kids and their ages (never names), as the app's requests screen.
        plan.kind === 'playdate'
          ? line('Kids', [`${r.kids_count || 1} ${(r.kids_count || 1) === 1 ? 'kid' : 'kids'}`, agesText(r.kids_age_bands)].filter(Boolean).join(' · '))
          : null,
        line('Their note', r.note),
        requests.waitlisted.includes(r) ? line('Status', 'On the waitlist') : null,
      ].filter(Boolean),
      actions: [
        action('accept', 'Accept', { method: 'POST', path: `${base}/${r.id}/accept`, body: { shown, ...(sharesAddress ? { confirm_shares_address: true } : {}) } }, { label: 'Accepted' }),
        action('decline', 'Decline', { method: 'POST', path: `${base}/${r.id}/decline`, body: {} }, { label: 'Declined' }, { style: 'secondary' }),
      ],
    };
  });
  const draft = card('plan_requests', {
    title: `Asking to join "${clip(plan.title, 50)}"`,
    lines: [line('Spots left', `${plan.spots_left} of ${plan.spots}`)],
    warnings: [sharesAddress ? 'Accepting someone shares your address with them.' : null],
    actions: [],
    items,
    expiresAt: plan.starts_at,
  });
  return finished(draft, args.note, waiting.length === 1 ? 'One person is waiting.' : `${waiting.length} people are waiting.`);
}

async function draftPlanAsk(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  const found = await planFor(args.plan_id, ctx);
  if (found.error) return found;
  const plan = found.body;
  if (plan.viewer.role === 'host') return { error: 'They host this plan.' };
  if (!plan.viewer.can_ask) {
    return { error: `They can't ask to join this plan (${plan.viewer.cannot_ask_reason || 'not available'}).` };
  }
  const askNote = clip(args.ask_note, 280);
  // A playdate is asked for by a family: its kids and their ages, with the parent staying (planActions.cleanAsk).
  const playdate = plan.kind === 'playdate';
  const kids = Number(args.kids_count);
  const ages = Array.isArray(args.kids_age_bands) ? rules.KIDS_AGE_BANDS.filter((band) => args.kids_age_bands.includes(band)) : [];
  if (playdate && (!Number.isInteger(kids) || kids < 1 || kids > 8 || !ages.length)) {
    return { error: 'Asking to join a playdate needs how many of their kids are coming (1 to 8) and their ages. Ask them in one short question.' };
  }
  const partySize = playdate ? 1 : Math.min(Math.max(Number(args.party_size) || 1, 1), 4);
  // `shown`: the time and place below. Moved before they tap, the ask is refused with the new ones (planActions.askToJoin).
  const shown = require('../plans/planService').shownTerms(plan);
  const body = playdate
    ? { party_size: 1, kids_count: kids, kids_age_bands: ages, stays_with_kids: true, shown, ...(askNote ? { note: askNote } : {}) }
    : { party_size: partySize, shown, ...(askNote ? { note: askNote } : {}) };
  const zone = plan.timezone || ctx.timeZone;
  const draft = card('plan_ask', {
    title: `Ask to join "${clip(plan.title, 60)}"`,
    lines: [
      // A playdate shows its time only to families who are in: the day and its part until then.
      line('When', plan.starts_at ? whenLabel(plan.starts_at, plan.ends_at, zone) : dayPartLabel(plan.starts_on, plan.day_part)),
      line('Where', plan.area?.label ? `Near ${plan.area.label}` : null),
      line('Host', plan.host?.display_name),
      line('Coming', playdate ? `You + ${kids} ${kids === 1 ? 'kid' : 'kids'}` : (partySize > 1 ? `You + ${partySize - 1}` : 'Just you')),
      playdate ? line('Kids’ ages', agesText(ages)) : null,
      line('Your note', askNote),
      line('Getting in', plan.viewer.auto_rule ? 'You get in right away' : 'The host decides'),
    ],
    warnings: playdate ? [
      'You stay with your kids the whole time.',
      `${firstNameOf({ display_name: plan.host?.display_name }) || 'The host'} sees your first name and last initial, your verified badge, about how far away you live and your kids’ ages, never their names.`,
    ] : [],
    actions: [action('confirm', 'Ask to join', {
      method: 'POST', path: `/api/plans/${plan.id}/requests`, body,
    }, { label: 'Asked', link: linkFor('plan', plan.id) })],
    expiresAt: plan.asking_closes_at || plan.starts_at || (plan.starts_on ? localToUtc(`${plan.starts_on}T23:59`, zone) : null),
  });
  return finished(draft, args.note, 'Tap Ask to join to send it.');
}

async function draftPlanMessage(args, ctx) {
  if (!(await plansOn(ctx))) return { error: "Plans aren't available for this person yet." };
  const found = await planFor(args.plan_id, ctx);
  if (found.error) return found;
  const plan = found.body;
  if (plan.viewer.role !== 'host' && plan.viewer.role !== 'guest') return { error: 'Only the host and people who are in can message this plan.' };
  if (!plan.chat_room_id || !plan.chat_open) return { error: "This plan's chat isn't open (it opens when the host lets the first person in, and closes a day after the plan)." };
  const text = clip(args.text, 2000);
  if (!text) return { error: 'The message is empty.' };
  // With `plan_messages` on, the people who find it in the chat; before that, everyone on the plan's list.
  const reached = await require('../plans/planTell').chatCount(ctx.userId, plan).catch(() => null);
  const draft = card('plan_message', {
    title: `Message "${clip(plan.title, 60)}"`,
    lines: [line('To', reached === null ? `Everyone in the plan (${(plan.people || []).length})` : `${reached} ${reached === 1 ? 'person' : 'people'} in the plan's chat`), line('Message', text)],
    actions: [],
    expiresAt: null,
  });
  draft.actions.push(action('confirm', 'Send', {
    method: 'POST', path: '/api/chat/messages',
    body: { roomId: plan.chat_room_id, messageText: text, messageType: 'text', clientMessageId: draft.id },
  }, { label: 'Sent', link: linkFor('chat', plan.chat_room_id) }));
  return finished(draft, args.note, 'Tap Send to post it in the plan chat.');
}

// ─── Posts ─────────────────────────────────────────────────────────────────

async function readablePost(postId, ctx) {
  if (!isUuid(postId)) return { error: 'That is not a post id.' };
  const { data: post, error } = await supabaseAdmin.from('Post')
    .select(`${POST_READ_SELECT}, title, content, post_type, state, created_at`)
    .eq('id', postId).maybeSingle();
  if (error) throw new Error(`Post read failed: ${error.message}`);
  if (!post || !(await canReadPost(post, ctx.userId))) return { error: "That post isn't available to them." };
  return { post };
}

async function draftPostReply(args, ctx) {
  const found = await readablePost(args.post_id, ctx);
  if (found.error) return found;
  const { post } = found;
  const text = clip(args.text, 2000);
  if (!text) return { error: 'The reply is empty.' };
  let replyingTo = clip(post.title, 80) || clip(post.content, 80);
  let parent = null;
  if (args.reply_to) {
    if (!isUuid(args.reply_to)) return { error: 'reply_to must be a reply_id from get_post.' };
    const { data: comment } = await supabaseAdmin.from('PostComment')
      .select('id, comment, post_id, is_deleted, user_id')
      .eq('id', args.reply_to).maybeSingle();
    if (!comment || comment.post_id !== post.id || comment.is_deleted) return { error: 'That reply is not on this post.' };
    parent = comment.id;
    const names = await localDisplayNames([comment.user_id]).catch(() => new Map());
    replyingTo = `${firstNameOf({ display_name: names.get(String(comment.user_id)) }) || 'Someone nearby'}: ${clip(comment.comment, 80)}`;
  }
  const draft = card('post_reply', {
    title: 'Reply',
    lines: [line('Replying to', replyingTo), line('Reply', text)],
    actions: [],
  });
  draft.actions.push(action('confirm', 'Reply', {
    method: 'POST', path: `/api/posts/${post.id}/comments`,
    body: { comment: text, ...(parent ? { parentCommentId: parent } : {}), clientRequestId: draft.id },
  }, { label: 'Replied', link: linkFor('post', post.id) }));
  return finished(draft, args.note, 'Tap Reply to post it.');
}

async function draftPostSolve(args, ctx) {
  const found = await readablePost(args.post_id, ctx);
  if (found.error) return found;
  const { post } = found;
  if (String(post.user_id) !== String(ctx.userId)) return { error: 'Only the person who asked can mark it solved.' };
  if (post.post_type !== 'ask_local') return { error: 'Only questions can be marked solved.' };
  if (post.state === 'solved') return { message: 'It is already marked solved.' };
  const draft = card('post_solve', {
    title: 'Mark solved',
    lines: [line('Question', clip(post.title, 120) || clip(post.content, 120))],
    actions: [action('confirm', 'Mark solved', { method: 'PATCH', path: `/api/posts/${post.id}/solve`, body: {} },
      { label: 'Marked solved', link: linkFor('post', post.id) })],
  });
  return finished(draft, args.note, 'Tap Mark solved to close the question.');
}

// ─── Home papers ───────────────────────────────────────────────────────────

// Account, policy and serial numbers stay out of cards, and so out of the stored conversation:
// a word with six or more digits in it looks like one (phone numbers and dates are written in parts).
const numberLike = (...texts) => texts.some((text) => typeof text === 'string'
  && text.split(/[^A-Za-z0-9]+/).some((word) => (word.match(/\d/g) || []).length >= 6));
const NO_NUMBERS = { error: 'Leave account, policy and serial numbers out of the card (write "the policy number on page 1" instead), then draft it again.' };

function isCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}
const longDay = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

/** "Water heater warranty, page 2": where a card's fact comes from. */
function sourceText(source) {
  const name = clip(source?.name, 80);
  if (!name) return null;
  return Number.isInteger(source.page) && source.page > 0 ? `${name}, page ${source.page}` : name;
}

// ─── Home tasks ────────────────────────────────────────────────────────────

const REPEAT_WORDS = { daily: ['day', 'DAILY'], weekly: ['week', 'WEEKLY'], monthly: ['month', 'MONTHLY'] };
const SEEN_BY = { managers: "The home's managers", sensitive: 'People who see private home records' };

// The model sometimes names a type outside the schema's list, and the database refuses it: "maintenance"
// made Add task fail with "Check the record details and try again." A card keeps only a type HomeTask
// takes, reading the usual words as the nearest one, and anything else as a reminder.
const TASK_TYPE_WORDS = { maintenance: 'repair', upkeep: 'repair', fix: 'repair', cleaning: 'chore', errand: 'shopping', groceries: 'shopping' };
function taskType(value) {
  const word = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return TASK_TYPES.includes(word) ? word : TASK_TYPE_WORDS[word] || 'reminder';
}

/** "Every month", "Every 3 months", "Every year" for a repeat ({ frequency, every }), or null. */
function repeatText(repeat) {
  if (!repeat || !REPEAT_WORDS[repeat.frequency]) return null;
  const every = Math.min(Math.max(Number(repeat.every) || 1, 1), 365);
  if (repeat.frequency === 'monthly' && every === 12) return 'Every year';
  return every === 1 ? `Every ${REPEAT_WORDS[repeat.frequency][0]}` : `Every ${every} ${REPEAT_WORDS[repeat.frequency][0]}s`;
}

/**
 * The action that adds a task: POST /api/homes/:id/tasks (with `requestId` as its request_id
 * and the session header, when the app sent one), then, for a repeating task, the request
 * that starts the repeat from the new task's id.
 */
function addTaskAction({ homeId, ctx, requestId, body, repeat = null, label = 'Add task' }) {
  const sessionScope = sessionHeaders(ctx);
  const then = repeat && REPEAT_WORDS[repeat.frequency] ? {
    request: {
      method: 'POST',
      path: `/api/homes/${homeId}/tasks/{{response.task.id}}/recurrence`,
      body: {
        request_id: crypto.randomUUID(),
        action: 'start',
        expected_revision: 0,
        expected_task_updated_at: '{{response.task.updated_at}}',
        frequency: REPEAT_WORDS[repeat.frequency][1],
        interval: Math.min(Math.max(Number(repeat.every) || 1, 1), 365),
        timezone: ctx.timeZone,
      },
      ...(sessionScope ? { headers: sessionScope } : {}),
    },
  } : null;
  return action('confirm', label, {
    method: 'POST',
    path: `/api/homes/${homeId}/tasks`,
    body: { ...(sessionScope ? { request_id: requestId } : {}), ...body },
    ...(sessionScope ? { headers: sessionScope } : {}),
  }, { label: 'Added', link: linkFor('home_tasks', homeId) }, { then });
}

/**
 * Who sees a new task: what the server gives one that names no visibility (mutate_home_record),
 * so the card can say it. That is the home's default when the person and the assignee can see
 * tasks at that level (managers rank 40 and up, or sensitive.view), else the household. A read
 * that fails stops the card rather than guess wider.
 */
async function newTaskVisibility(homeId, actorId, assigneeId) {
  const { data: home, error } = await supabaseAdmin.from('Home').select('default_visibility').eq('id', homeId).maybeSingle();
  if (error) throw new Error(`Home read failed: ${error.message}`);
  const steps = { sensitive: ['sensitive', 'managers'], managers: ['managers'] }[home?.default_visibility] || [];
  if (!steps.length) return 'members';
  const people = [...new Set([actorId, assigneeId].filter(Boolean))];
  const accesses = await Promise.all(people.map((id) => getUserAccess(homeId, id)));
  const sees = (access, step) => Boolean(access?.hasAccess && access.permissions.includes('tasks.view')
    && (step === 'sensitive' ? access.permissions.includes('sensitive.view')
      : (ROLE_RANK[access.effective_role_base] || 0) >= ROLE_RANK.manager));
  return steps.find((step) => accesses.every((access) => sees(access, step))) || 'members';
}

async function draftHomeTask(args, ctx) {
  const home = await chosenHome(ctx.userId, args.home_id);
  if (!home) return { error: 'They have no home in Pantopus yet. Tasks belong to a home; they can add one on the Place tab.' };
  const title = clip(args.title, 255);
  if (!title) return { error: 'The task needs a title.' };
  const paper = args.document || null;
  if (numberLike(args.title, args.description, paper?.name, paper?.insurer)) return NO_NUMBERS;
  // A policy's premium, and the term before when the same page prints it: typed amounts, kept only for a policy.
  const premium = homeInsuranceCheck.premiumOf(paper?.premium);
  const lastPremium = homeInsuranceCheck.premiumOf(paper?.last_premium);
  const insurer = paper?.kind === 'policy' ? clip(paper.insurer, 60) : null;
  if (paper) {
    if (!DOCUMENT_KINDS.includes(paper.kind)) return { error: 'document.kind must be warranty, policy or lease.' };
    if ((paper.premium || paper.last_premium) && paper.kind !== 'policy') return { error: 'document.premium is only for an insurance policy on the home. Leave it null.' };
    if ((paper.premium && !premium) || (paper.last_premium && !lastPremium)) {
      return { error: 'A premium is the amount for the term in cents (amount_cents, a whole number from 100 to 25000000) with its period: year, six_months or month.' };
    }
    if (lastPremium && !premium) return { error: 'document.last_premium goes with document.premium: this term first.' };
    if (paper.starts_on && (paper.kind !== 'policy' || !isCalendarDay(paper.starts_on) || paper.starts_on >= paper.ends_on)) {
      return { error: 'document.starts_on is the day an insurance policy term starts, YYYY-MM-DD, before the day it ends. Leave it null otherwise.' };
    }
    if (!isCalendarDay(paper.ends_on)) return { error: 'document.ends_on must be the day it ends, YYYY-MM-DD.' };
    if (paper.ends_on < todayIn(ctx.timeZone)) {
      return { error: `It ended on ${longDay(paper.ends_on)}. Tell them it has ended instead of drafting a reminder.` };
    }
  }

  const collection = await homeRecordService.listCollection({ homeId: home.id, actorId: ctx.userId, kind: 'task' })
    .catch(() => null);
  if (!collection) return { error: "They can't see this home's tasks." };
  if (!collection.can_create) return { error: "They can't add tasks in this home." };

  let assignee = null;
  if (args.assignee_user_id) {
    if (!isUuid(args.assignee_user_id)) return { error: 'assignee_user_id must come from get_household.' };
    const { occupants } = await homeDetailService.members(home.id, ctx.userId).catch(() => ({ occupants: [] }));
    const member = (occupants || []).find((o) => String(o.user_id) === args.assignee_user_id && o.is_active !== false);
    if (!member) return { error: "That person isn't in this household. Use get_household." };
    assignee = { id: member.user_id, name: firstNameOf({ name: member.display_name }) || 'Household member' };
  }

  const zone = ctx.timeZone;
  let dueAt = null;
  // A paper's reminder is due the day it ends, unless they asked for another day.
  const dueDate = args.due_date || paper?.ends_on || null;
  if (dueDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return { error: 'due_date must be YYYY-MM-DD.' };
    const time = args.due_time && HHMM.test(args.due_time) ? args.due_time : '09:00';
    dueAt = localToUtc(`${dueDate}T${time}`, zone);
    if (!dueAt) return { error: 'That due date is not a real date.' };
  }
  const repeat = args.repeat && REPEAT_WORDS[args.repeat.frequency] ? args.repeat : null;
  if (repeat && !dueAt) return { error: 'A repeating task needs its first due date.' };

  const visibility = await newTaskVisibility(home.id, ctx.userId, assignee?.id);
  const body = {
    task_type: taskType(args.task_type),
    title,
    ...(args.description ? { description: clip(args.description, 2000) } : {}),
    ...(assignee ? { assigned_to: assignee.id } : {}),
    ...(dueAt ? { due_at: dueAt } : {}),
    ...(TASK_PRIORITIES.includes(args.priority) ? { priority: args.priority } : {}),
    visibility,
    // How home_paperwork finds it, and what it calls it. The server keeps details.source for tasks made from mail.
    ...(paper ? {
      details: {
        origin: 'document', kind: paper.kind, ends_on: paper.ends_on, name: clip(paper.name, 80),
        // What the money page's Home insurance card reads.
        ...(paper.kind === 'policy' && paper.starts_on ? { starts_on: paper.starts_on } : {}),
        ...(insurer ? { insurer } : {}),
        ...(premium ? { premium } : {}),
        ...(lastPremium ? { last_premium: lastPremium } : {}),
      },
    } : {}),
  };
  const thisYear = todayIn(zone).slice(0, 4);
  const dueYear = dueAt ? dueDate.slice(0, 4) : null;
  const draft = card('home_task', {
    title,
    lines: [
      line('For', assignee ? assignee.name : 'Anyone at home'),
      line('Due', dueAt ? `${dayLabel(dueAt, zone)}${dueYear && dueYear !== thisYear ? `, ${dueYear}` : ''}${args.due_time ? '' : ', 9:00 AM'}` : 'No date'),
      line('Repeats', repeatText(repeat)),
      paper ? line({ warranty: 'Warranty ends', policy: 'Policy ends', lease: 'Lease ends' }[paper.kind], longDay(paper.ends_on)) : null,
      paper?.kind === 'policy' && paper.starts_on ? line('Term starts', longDay(paper.starts_on)) : null,
      line('Insurer', insurer),
      line('Premium', premium ? homeInsuranceCheck.premiumText(premium) : null),
      line('Premium the term before', lastPremium ? homeInsuranceCheck.premiumText(lastPremium) : null),
      line('From', sourceText(paper)),
      line('Seen by', SEEN_BY[visibility]),
      line('Home', [home.city, home.state].filter(Boolean).join(', ')),
      line('Details', args.description),
    ],
    warnings: assignee && String(assignee.id) !== String(ctx.userId) ? [`${assignee.name} gets a notification.`] : [],
    actions: [],
  });
  draft.actions.push(addTaskAction({ homeId: home.id, ctx, requestId: draft.id, body, repeat }));
  return finished(draft, args.note, 'Tap Add task to save it.');
}

/** The home's tasks as the person sees them, or null when they may not (a busy database throws, so it is retried, not refused). */
async function taskCollection(homeId, actorId) {
  try {
    return await homeRecordService.listCollection({ homeId, actorId, kind: 'task' });
  } catch (err) {
    if (err.statusCode === 403 || err.statusCode === 404) return null;
    throw err;
  }
}

/** Someone in the household, as get_household names them, or null. */
async function householdMember(homeId, userId, actorId) {
  const { occupants } = await homeDetailService.members(homeId, actorId).catch(() => ({ occupants: [] }));
  const member = (occupants || []).find((o) => String(o.user_id) === userId && o.is_active !== false);
  return member ? { id: member.user_id, name: firstNameOf({ name: member.display_name }) || 'Household member' } : null;
}

/**
 * A change to one task (PUT /api/homes/:id/tasks/:id, the generic record route): done, a new
 * due date or someone else to do it, sent with only what changes. The task is read as the
 * person sees it, with its own capabilities: can_complete to mark it done, can_edit for the rest.
 */
async function draftHomeTaskUpdate(args, ctx) {
  const home = await chosenHome(ctx.userId, args.home_id);
  if (!home) return { error: 'They have no home in Pantopus yet.' };
  if (!isUuid(args.task_id)) return { error: 'task_id must come from list_home_tasks.' };
  let task;
  try {
    task = (await homeRecordService.list({ homeId: home.id, actorId: ctx.userId, kind: 'task', recordId: args.task_id })).records[0];
  } catch (err) {
    if (err.statusCode === 403 || err.statusCode === 404) return { error: "That task isn't in this home, or they can't see it. Use list_home_tasks (it gives each task's home)." };
    throw err;
  }
  if (task.status === 'done' || task.status === 'canceled') return { error: `That task is already ${task.status === 'done' ? 'done' : 'canceled'}.` };
  const can = task.capabilities || {};
  const zone = ctx.timeZone;
  const patch = {};
  const lines = [line('Task', task.title)];
  if (args.done === true) {
    if (!can.can_complete) return { error: "They can't mark this task done (only the person who made it, the person it's for, or someone who manages tasks can)." };
    patch.status = 'done';
    lines.push(line('Change', 'Mark it done'));
  }
  if (args.due_date || args.assignee_user_id) {
    if (!can.can_edit) return { error: "They can't change this task's date or who it's for (only the person who made it or someone who manages tasks can). They can still mark it done if it's theirs." };
  }
  if (args.due_date) {
    if (!isCalendarDay(args.due_date)) return { error: 'due_date must be a day, YYYY-MM-DD.' };
    const time = args.due_time && HHMM.test(args.due_time) ? args.due_time : '09:00';
    patch.due_at = localToUtc(`${args.due_date}T${time}`, zone);
    if (!patch.due_at) return { error: 'That due date is not a real date.' };
    const year = args.due_date.slice(0, 4) !== todayIn(zone).slice(0, 4) ? `, ${args.due_date.slice(0, 4)}` : '';
    lines.push(line('Due', `${dayLabel(patch.due_at, zone)}${year}${args.due_time ? '' : ', 9:00 AM'}`));
  }
  let assignee = null;
  if (args.assignee_user_id) {
    if (!isUuid(args.assignee_user_id)) return { error: 'assignee_user_id must come from get_household.' };
    assignee = await householdMember(home.id, args.assignee_user_id, ctx.userId);
    if (!assignee) return { error: "That person isn't in this household. Use get_household." };
    if (String(task.assigned_to || '') !== String(assignee.id)) {
      patch.assigned_to = assignee.id;
      lines.push(line('For', assignee.name));
    }
  }
  if (!Object.keys(patch).length) return { error: 'Nothing to change. Ask what they want to change.' };
  const onlyDone = Object.keys(patch).length === 1 && patch.status === 'done';
  const sessionScope = sessionHeaders(ctx);
  const draft = card('home_task_update', {
    title: clip(task.title, 80),
    lines,
    actions: [action('confirm', onlyDone ? 'Mark done' : 'Save', {
      method: 'PUT', path: `/api/homes/${home.id}/tasks/${task.id}`, body: patch, ...(sessionScope ? { headers: sessionScope } : {}),
    }, { label: 'Updated', link: linkFor('home_task', task.id, { home: home.id }) })],
  });
  return finished(draft, args.note, onlyDone ? 'Tap Mark done to check it off.' : 'Tap Save to update the task.');
}

// ─── A year of upkeep ──────────────────────────────────────────────────────

const YEAR_ITEMS = 12;
// Checklist items that are reminders to look something up or to decorate, not upkeep.
const NOT_UPKEEP = new Set(['check_aqi_setup', 'pollen_forecast', 'light_installation', 'deep_clean', 'package_security']);
// When a system that is near or past its usual life is best looked at (months, 1-12; any
// month when empty), how, whether it is a yearly job, and the seasonal checklist's own item
// for the same job, which it replaces.
const YEARLY = { frequency: 'monthly', every: 12 };
const SYSTEM_CHECKS = {
  roof: { months: [8, 9, 10], title: 'Have the roof looked at', type: 'project', repeat: YEARLY, replaces: ['roof_inspection'] },
  hvac: { months: [9, 10], title: 'Have the heating and cooling serviced', type: 'repair', repeat: YEARLY, replaces: ['furnace_inspection', 'ac_service'] },
  water_heater: { months: [], title: 'Have the water heater checked', type: 'repair', repeat: null, replaces: [] },
  electrical_panel: { months: [], title: 'Have an electrician check the panel', type: 'repair', repeat: null, replaces: [] },
  sewer_septic: { months: [], title: 'Have the sewer line or septic checked', type: 'repair', repeat: null, replaces: [] },
  windows: { months: [9, 10, 11], title: 'Check window seals and caulking', type: 'chore', repeat: YEARLY, replaces: ['seal_windows'] },
};
// Months apart, around the year (December and January are one apart).
const monthsApart = (a, b) => Math.min(Math.abs(a - b), 12 - Math.abs(a - b));

/** The first Saturday on or after the later of `month`'s first day (1-12, this year or next) and two days from now. */
function firstSaturday(month, zone) {
  const today = DateTime.now().setZone(zoneOr(zone)).startOf('day');
  let start = month ? today.set({ month, day: 1 }) : today;
  if (start < today.startOf('month')) start = start.plus({ years: 1 });
  if (start < today.plus({ days: 2 })) start = today.plus({ days: 2 });
  return start.plus({ days: (6 - start.weekday + 7) % 7 }).toISODate();
}

/**
 * "Plan our year": up to 12 tasks, each with its own Add, from the home's systems record (the
 * systems near or past their usual life, as the Place screen shows them, and a yearly water
 * heater flush) and the region's seasonal checklist over the next 12 months
 * (seasonalChecklistService.yearAhead, which saves nothing). Tasks already open are left out.
 */
async function draftHomeYear(args, ctx) {
  const home = await chosenHome(ctx.userId, args.home_id);
  if (!home) return { error: 'They have no home in Pantopus yet. They can add one on the Place tab.' };
  const collection = await taskCollection(home.id, ctx.userId);
  if (!collection) return { error: "They can't see this home's tasks." };
  if (!collection.can_create) return { error: "They can't add tasks in this home." };
  let assignee = null;
  if (args.assignee_user_id) {
    if (!isUuid(args.assignee_user_id)) return { error: 'assignee_user_id must come from get_household.' };
    assignee = await householdMember(home.id, args.assignee_user_id, ctx.userId);
    if (!assignee) return { error: "That person isn't in this household. Use get_household." };
  }
  const zone = ctx.timeZone;
  const [intelligence, seasons] = await Promise.all([
    readSections(home.id, ctx.userId, ['home_systems'], ctx.user).catch(() => null),
    yearAhead(home.id),
  ]);
  const systems = (intelligence?.groups || []).flatMap((group) => group.sections || [])
    .find((section) => section.id === 'home_systems' && section.access === 'available')?.data?.systems || [];

  const plan = [];
  const replaced = new Set();
  const thisMonth = DateTime.now().setZone(zoneOr(zone)).month;
  for (const system of systems) {
    const check = SYSTEM_CHECKS[system.key];
    if (!check || !['aging', 'past_expected'].includes(system.status)) continue;
    const now = !check.months.length || check.months.includes(thisMonth);
    check.replaces.forEach((key) => replaced.add(key));
    plan.push({
      system: true,
      title: check.title,
      type: check.type,
      date: firstSaturday(now ? null : check.months[0], zone),
      repeat: check.repeat,
      why: `About ${system.age_years} years old${system.source === 'estimated' ? ' (estimated from the year built)' : ''}. ${system.note}`,
    });
  }
  if (systems.some((system) => system.key === 'water_heater')) {
    plan.push({ system: true, title: 'Flush the water heater', type: 'chore', date: firstSaturday(null, zone), repeat: YEARLY, why: 'A yearly flush clears the sediment that shortens a tank\'s life.' });
  }
  for (const item of seasons.items) {
    if (NOT_UPKEEP.has(item.item_key) || replaced.has(item.item_key)) continue;
    // A filter every 3 months; a job its checklist asks for twice a year, every 6.
    const twice = item.months.some((month) => monthsApart(month, item.month) >= 4);
    const every = item.item_key === 'hvac_filter' ? 3 : twice ? 6 : 12;
    plan.push({
      title: item.title,
      type: 'chore',
      date: firstSaturday(item.month, zone),
      repeat: { frequency: 'monthly', every },
      why: item.description || null,
    });
  }
  // Left out: what they named, and what is already on their list (an open task whose title
  // shares half its words with the job, as gig titles are compared).
  const skip = (args.leave_out || []).flatMap(normalizeTitle);
  const open = (collection.records || []).filter((task) => task.status === 'open' || task.status === 'in_progress')
    .map((task) => ({ title: task.title, words: normalizeTitle(task.title) }));
  // The open tasks that stood in for a job: the card names them, since only the server knows the list.
  const listed = new Set();
  const wanted = plan.filter((item) => {
    const words = normalizeTitle(item.title);
    if (skip.some((word) => words.some((w) => w.startsWith(word) || word.startsWith(w)))) return false;
    const match = open.find((task) => jaccardSimilarity(words, task.words) >= 0.5);
    if (match) listed.add(clip(match.title, 80));
    return !match;
  });
  // The systems' checks first, then the seasons' jobs soonest first, in date order.
  const byDate = (a, b) => a.date.localeCompare(b.date);
  const keep = [...wanted.filter((item) => item.system), ...wanted.filter((item) => !item.system).sort(byDate)]
    .slice(0, YEAR_ITEMS).sort(byDate);
  // One job a weekend: a Saturday already taken moves the next job a week on.
  const taken = new Set();
  for (const item of keep) {
    let date = DateTime.fromISO(item.date);
    while (taken.has(date.toISODate())) date = date.plus({ weeks: 1 });
    item.date = date.toISODate();
    taken.add(item.date);
  }
  if (!keep.length) {
    return { error: plan.length ? 'Everything a year plan would add is already on their list or left out.' : "Not enough is known about this home to plan its year (no climate region and no systems record). Offer reminders they name instead." };
  }

  const visibility = await newTaskVisibility(home.id, ctx.userId, assignee?.id);
  const items = keep.map((item) => {
    const id = crypto.randomUUID();
    const dueAt = localToUtc(`${item.date}T09:00`, zone);
    const body = {
      task_type: item.type,
      title: clip(item.title, 255),
      ...(item.why ? { description: clip(item.why, 2000) } : {}),
      ...(assignee ? { assigned_to: assignee.id } : {}),
      due_at: dueAt,
      visibility,
    };
    return {
      id,
      title: clip(item.title, 80),
      lines: [
        line('When', `${DateTime.fromISO(item.date).toFormat('ccc, LLL d')}${item.date.slice(0, 4) !== todayIn(zone).slice(0, 4) ? `, ${item.date.slice(0, 4)}` : ''}`),
        line('Repeats', repeatText(item.repeat)),
        line('For', assignee ? assignee.name : 'Anyone at home'),
        line('Why', item.why),
      ].filter(Boolean),
      actions: [addTaskAction({ homeId: home.id, ctx, requestId: id, body, repeat: item.repeat, label: 'Add' })],
    };
  });
  const draft = card('home_year', {
    title: 'A year of upkeep',
    lines: [
      line('Home', [home.city, home.state].filter(Boolean).join(', ')),
      line('From', [systems.length ? "Your home's systems record" : null, seasons.region_label ? `the ${seasons.region_label} seasonal checklist` : null].filter(Boolean).join(' and ')),
      line('Seen by', SEEN_BY[visibility]),
      line('Already on your list', [...listed].slice(0, 3).join(', ')),
    ],
    warnings: assignee && String(assignee.id) !== String(ctx.userId) ? [`${assignee.name} gets a notification for each task you add.`] : [],
    actions: [],
    items,
  });
  // The model writes its note before this runs, from the chat: a card drafted earlier may never
  // have been added. What is on the list is the line above's to say.
  const note = LIST_CLAIM.test(args.note || '') ? null : args.note;
  return finished(draft, note, `Here are ${items.length} tasks for the year. Tap Add on the ones you want.`);
}

// ─── Home systems ──────────────────────────────────────────────────────────

/**
 * The year a building system went in, for the Place tab's systems record (PUT
 * /api/homes/:id/systems/:key, the household's own correction). Offered where the person
 * may edit the home's details (home.edit, as the route checks) and the systems section is
 * open to them, as the Place screen shows it.
 */
async function draftHomeSystem(args, ctx) {
  const home = await chosenHome(ctx.userId, args.home_id);
  if (!home) return { error: 'They have no home in Pantopus yet. They can add one on the Place tab.' };
  const def = SYSTEM_DEFS.find((system) => system.key === args.system);
  if (!def) return { error: 'Choose one of the six systems.' };
  const year = Number(args.installed_year);
  if (!Number.isInteger(year) || year < 1900 || year > Number(todayIn(ctx.timeZone).slice(0, 4))) {
    return { error: `${args.installed_year} can't be the year it was installed. Ask them for the year.` };
  }
  if (numberLike(args.source?.name)) return NO_NUMBERS;
  const access = await checkHomePermission(home.id, ctx.userId, 'home.edit');
  if (!access.hasAccess) {
    return { error: "They can't change this home's systems record: it takes permission to edit the home's details, which the home's owner has. Tell them the year you found so they can pass it on." };
  }
  const intelligence = await readSections(home.id, ctx.userId, ['home_systems'], ctx.user);
  const section = (intelligence?.groups || []).flatMap((group) => group.sections || []).find((item) => item.id === 'home_systems');
  if (!section || section.access !== 'available' || !section.data) {
    return { error: `Their home's systems record isn't open to them yet${section?.unavailable_reason ? ` (${section.unavailable_reason})` : ''}.` };
  }
  const current = (section.data.systems || []).find((system) => system.key === def.key);
  if (current && current.source === 'resident' && current.installed_year === year) {
    return { message: `Their record already says the ${def.label.toLowerCase()} went in in ${year}.` };
  }
  const draft = card('home_system', {
    title: def.label,
    lines: [
      line('System', def.label),
      line('Installed', `${year}`),
      current?.installed_year ? line('On record now', `${current.installed_year} (${String(current.source_label || '').toLowerCase()})`) : null,
      line('From', sourceText(args.source)),
      line('Home', [home.city, home.state].filter(Boolean).join(', ')),
    ],
    warnings: current?.source === 'resident' ? [`This replaces ${current.installed_year}, the year your household entered.`] : [],
    actions: [action('confirm', 'Save', {
      method: 'PUT', path: `/api/homes/${home.id}/systems/${def.key}`, body: { installed_year: year },
    }, { label: 'Saved', link: linkFor('place_section', home.id, { section: 'your-home' }) })],
  });
  return finished(draft, args.note, 'Tap Save to put it on your home\'s record.');
}

// ─── Home records (appliances and other items) ─────────────────────────────

/**
 * An appliance or another item for the home's records (POST /api/homes/:id/assets, which
 * needs assets.manage and checks the fields with homeAssetFields, as this does first). Its
 * warranty date is what home_paperwork reminds the household about.
 */
async function draftHomeAsset(args, ctx) {
  const home = await chosenHome(ctx.userId, args.home_id);
  if (!home) return { error: 'They have no home in Pantopus yet. They can add one on the Place tab.' };
  if (numberLike(args.name, args.room, args.source?.name)) return NO_NUMBERS;
  const access = await checkHomePermission(home.id, ctx.userId, 'assets.manage');
  if (!access.hasAccess) {
    return { error: "They can't add items to this home's records: it takes permission to manage them, which the home's owner has. Tell them what you found so they can pass it on." };
  }
  const body = {
    category: ASSET_KINDS.includes(args.category) ? args.category : 'other',
    name: clip(args.name, 120),
    ...(clip(args.brand, 80) ? { brand: clip(args.brand, 80) } : {}),
    ...(clip(args.model, 80) ? { model: clip(args.model, 80) } : {}),
    ...(clip(args.room, 80) ? { room: clip(args.room, 80) } : {}),
    ...(args.purchase_date ? { purchase_date: args.purchase_date } : {}),
    ...(args.warranty_ends ? { warranty_expires_at: args.warranty_ends } : {}),
  };
  const { error } = createHomeAssetSchema.validate(body);
  if (error) return { error: `${error.details[0].message.replace(/"/g, '')}. Fix it and draft the card again.` };
  if (body.purchase_date && body.purchase_date > todayIn(ctx.timeZone)) return { error: 'purchase_date is in the future. Use the day it was bought.' };
  // The same item twice would remind them twice.
  const { data: existing } = await supabaseAdmin.from('HomeAsset').select('id, name, brand, model')
    .eq('home_id', home.id).ilike('name', escapeIlike(body.name)).limit(5);
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  if ((existing || []).some((item) => same(item.brand, body.brand) && same(item.model, body.model))) {
    return { message: `${body.name} is already in their home's records.` };
  }
  const draft = card('home_asset', {
    title: body.name,
    lines: [
      line('Kind', ASSET_KIND_LABELS[body.category]),
      line('Brand', body.brand),
      line('Model', body.model),
      line('Room', body.room),
      body.purchase_date ? line('Bought', longDay(body.purchase_date)) : null,
      body.warranty_expires_at ? line('Warranty until', longDay(body.warranty_expires_at)) : null,
      line('From', sourceText(args.source)),
      line('Home', [home.city, home.state].filter(Boolean).join(', ')),
    ],
    actions: [],
  });
  // The card's id as request_id: the route answers a second Add of this card with the item it added.
  draft.actions.push(action('confirm', 'Add', {
    method: 'POST', path: `/api/homes/${home.id}/assets`, body: { ...body, request_id: draft.id },
  }, { label: 'Added' }));
  return finished(draft, args.note, "Tap Add to put it in your home's records.");
}

// ─── Notification settings ─────────────────────────────────────────────────

function clock(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const hour = ((h + 11) % 12) + 1;
  return `${hour}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

async function draftNotificationSettings(args, ctx) {
  const body = {};
  const lines = [];
  const time = (value, label) => {
    if (value == null) return undefined;
    if (!HHMM.test(value)) throw Object.assign(new Error(`${label} must be HH:MM (24-hour).`), { userFacing: true });
    return value;
  };
  try {
    const start = time(args.quiet_hours_start, 'Quiet hours start');
    const end = time(args.quiet_hours_end, 'Quiet hours end');
    if (start !== undefined || end !== undefined) {
      if (start === undefined || end === undefined) return { error: 'Quiet hours need both a start and an end.' };
      body.quiet_hours_start_local = start;
      body.quiet_hours_end_local = end;
      lines.push(line('Quiet hours', `${clock(start)} – ${clock(end)}`));
    }
    const morningTime = time(args.morning_briefing_time, 'The morning briefing time');
    if (typeof args.morning_briefing === 'boolean') body.daily_briefing_enabled = args.morning_briefing;
    if (morningTime) body.daily_briefing_time_local = morningTime;
    if (typeof args.morning_briefing === 'boolean' || morningTime) {
      lines.push(line('Morning briefing', args.morning_briefing === false ? 'Off' : `On${morningTime ? ` at ${clock(morningTime)}` : ''}`));
    }
    const eveningTime = time(args.evening_briefing_time, 'The evening briefing time');
    if (typeof args.evening_briefing === 'boolean') body.evening_briefing_enabled = args.evening_briefing;
    if (eveningTime) body.evening_briefing_time_local = eveningTime;
    if (typeof args.evening_briefing === 'boolean' || eveningTime) {
      lines.push(line('Evening briefing', args.evening_briefing === false ? 'Off' : `On${eveningTime ? ` at ${clock(eveningTime)}` : ''}`));
    }
  } catch (err) {
    if (err.userFacing) return { error: err.message };
    throw err;
  }
  const toggles = [
    ['weather_alerts', 'weather_alerts_enabled', 'Weather alerts'],
    ['air_quality_alerts', 'aqi_alerts_enabled', 'Air quality alerts'],
    ['home_reminders', 'home_reminders_enabled', 'Home reminders'],
    ['suggestions_enabled', 'suggestions_enabled', 'Suggestions from Pantopus'],
  ];
  for (const [arg, field, label] of toggles) {
    if (typeof args[arg] === 'boolean') {
      body[field] = args[arg];
      lines.push(line(label, args[arg] ? 'On' : 'Off'));
    }
  }
  if (!Object.keys(body).length) return { error: 'Nothing to change. Ask what they want to change.' };
  body.expected_user_id = ctx.userId;
  const draft = card('notification_settings', {
    title: 'Notification settings',
    lines,
    actions: [action('confirm', 'Save', { method: 'PUT', path: '/api/hub/preferences', body },
      { label: 'Saved', link: linkFor('notification_settings') })],
  });
  return finished(draft, args.note, 'Tap Save to change your settings.');
}

async function draftSportsTeams(args, ctx) {
  const user = userFor(ctx);
  if (!(await plansOn(ctx)) || !(await isFeatureEnabled('plans_sports', user))) return { error: 'Sports teams are not available yet.' };
  const { teamById, mergeSports } = require('../plans/planTeams');
  const follow = args.follow || [], hide = args.hide || [];
  if (![follow, hide].every((ids) => Array.isArray(ids) && ids.length <= 40
    && ids.every((id) => typeof id === 'string' && teamById(id)?.id === id && ctx.sportsTeamIds?.has(id)))) {
    return { error: 'Use only team ids returned by find_teams in this turn.' };
  }
  if (!follow.length && !hide.length) return { error: 'Choose a team to follow or hide.' };
  if (follow.some((id) => hide.includes(id))) return { error: 'A team cannot be followed and hidden at the same time.' };
  const viewer = await loadViewer(user);
  const current = viewer.sports || {};
  const teams = [...new Set([...(current.teams || []).filter((id) => !hide.includes(id)), ...follow])];
  const hidden = [...new Set([...(current.hidden || []).filter((id) => !follow.includes(id)), ...hide])];
  const sports = mergeSports(current, { ...(follow.length ? { watch: 'on' } : {}), teams, hidden });
  const labels = (ids) => ids.map((id) => teamById(id).label).join(', ');
  const title = [follow.length && `Follow ${labels(follow)}`, hide.length && `Hide ${labels(hide)}`].filter(Boolean).join(' · ');
  return finished(card('sports_teams', {
    title,
    lines: [follow.length ? line('Follow', labels(follow)) : null, hide.length ? line('Hide', labels(hide)) : null],
    actions: [action('confirm', 'Save teams', { method: 'PUT', path: '/api/posts/feed-preferences',
      body: { sports, expected_sports: current, expected_user_id: ctx.userId } }, { label: 'Teams saved', link: linkFor('notification_settings') })],
  }), args.note, 'Tap Save teams to confirm your choices.');
}

// ─── Dispatch ──────────────────────────────────────────────────────────────

const CARD_EXECUTORS = {
  draft_sports_teams: draftSportsTeams,
  draft_plan: draftPlan,
  draft_plan_from_event: draftPlanFromEvent,
  draft_plan_change: draftPlanChange,
  draft_plan_cancel: draftPlanCancel,
  show_plan_requests: showPlanRequests,
  draft_plan_ask: draftPlanAsk,
  draft_plan_message: draftPlanMessage,
  draft_post_reply: draftPostReply,
  draft_post_solve: draftPostSolve,
  draft_home_task: draftHomeTask,
  draft_home_task_update: draftHomeTaskUpdate,
  draft_home_year: draftHomeYear,
  draft_home_system: draftHomeSystem,
  draft_home_asset: draftHomeAsset,
  draft_notification_settings: draftNotificationSettings,
};

async function runCardTool(name, args, ctx) {
  const executor = CARD_EXECUTORS[name];
  if (!executor) return null;
  try {
    return await executor(args || {}, ctx);
  } catch (err) {
    if (err instanceof planActions.PlanError) return { error: err.message };
    logger.warn('assistant card tool failed', { tool: name, userId: ctx.userId, error: err?.message });
    return { error: `That couldn't be drafted just now (${name}). Ask them to try again in a moment.` };
  }
}

module.exports = {
  draftPlanDefinition,
  actionCardDefinitions,
  playdateCardDefinitions,
  runCardTool,
  CARD_EXECUTORS,
  PLAN_CARD_TOOLS,
  KIND_LABELS,
  WHO_GETS_IN,
  // For the nudges (nudges/home.js, nudges/plans.js), tests and scripts.
  card,
  action,
  line,
  // For tasks made elsewhere (services/homeAsks.js).
  newTaskVisibility,
};
