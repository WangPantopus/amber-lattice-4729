// ============================================================
// JOB: Assistant record purge
// The assistant's tool and push steps (AgentStep rows of type tool and
// notify) are kept 90 days (docs/product/ai-assistant-phase3-contract-
// 2026-10-22.md §3.6). This deletes older ones, then chat-turn requests
// older than 90 days that have no steps left. Cards (proposal steps) and
// the requests that hold them live as long as their conversation, which
// deletes them by cascade. A standing rule's runs (origin rule, with their
// action steps) are its history and are kept a year (§18.2). Your week and the
// requests sent to someone at home (docs/product/autopilot-v2/12-your-week-
// contract.md, section 9) are kept 90 days, and so is another time proposed for
// a business's visit (services/ai/visitProposals.js). A refund asked for on an order
// (14-ordering-contract.md, section 11) is kept a year, and a table asked for
// (15-friends-and-plans-contract.md, section 8) 90 days after its day. What was
// done on "Home while you're away" goes 30 days after the trip (services/away,
// its own hourly job, since the travel dates say when that is). An answer to
// "Would you choose this again?" is kept a year. What somebody told Pantopus
// for a deal (a limit, a minimum, travel numbers, what they looked for) goes
// 30 days after the deal is over, when it leaves Taken care of; the rest of its
// row goes with its history, after a year. Runs daily.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const RULE_RUNS_KEEP_MS = 365 * 24 * 60 * 60 * 1000;
const BATCH = 500;
// A day's run stops here; the next run picks up the rest.
const MAX_BATCHES = 40;

async function purgeSteps(cutoff) {
  let removed = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    // Rule runs' action steps go with their runs, after a year.
    const { data, error } = await supabaseAdmin.from('AgentStep')
      .select('id')
      .neq('type', 'proposal')
      .neq('type', 'action')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true })
      .limit(BATCH);
    if (error) throw new Error(`Old assistant steps read failed: ${error.message}`);
    if (!data || !data.length) break;
    const { error: deleteError } = await supabaseAdmin.from('AgentStep').delete().in('id', data.map((row) => row.id));
    if (deleteError) throw new Error(`Old assistant steps delete failed: ${deleteError.message}`);
    removed += data.length;
    if (data.length < BATCH) break;
  }
  return removed;
}

async function purgeEmptyChatRequests(cutoff) {
  let removed = 0;
  // Requests that still hold a card stay, so the scan moves on past them.
  let after = null;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    let query = supabaseAdmin.from('AgentRequest')
      .select('id, created_at')
      .eq('origin', 'chat')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true })
      .limit(BATCH);
    if (after) query = query.gt('created_at', after);
    const { data: requests, error } = await query;
    if (error) throw new Error(`Old assistant requests read failed: ${error.message}`);
    if (!requests || !requests.length) break;
    const ids = requests.map((row) => row.id);
    const { data: steps, error: stepsError } = await supabaseAdmin.from('AgentStep').select('request_id').in('request_id', ids);
    if (stepsError) throw new Error(`Old assistant request steps read failed: ${stepsError.message}`);
    const kept = new Set((steps || []).map((row) => row.request_id));
    const empty = ids.filter((id) => !kept.has(id));
    if (empty.length) {
      const { error: deleteError } = await supabaseAdmin.from('AgentRequest').delete().in('id', empty).eq('origin', 'chat');
      if (deleteError) throw new Error(`Old assistant requests delete failed: ${deleteError.message}`);
      removed += empty.length;
    }
    after = requests[requests.length - 1].created_at;
    if (requests.length < BATCH) break;
  }
  return removed;
}

// A deal's preview (services/deals/instructions.js) holds what the person typed, a private limit too, and is good for half an hour.
async function purgeDealPreviews(cutoff) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').delete().eq('origin', 'chat').eq('kind', 'deal_preview').lt('created_at', cutoff).select('id');
  if (error) throw new Error(`Old deal previews delete failed: ${error.message}`);
  return (data || []).length;
}

// A discussion of terms (services/deals/talk) goes 90 days after it ended; one that led to a booking after a year, and never while its
// payment is disputed. What was claimed or noted of a booking goes after a year.
const TALKS_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
// A discussion that ended is over for good for those two and that task or item, so it is kept as long as that is open: without it, the same two could
// begin again with four new turns.
async function purgeEndedTalks(cutoff) {
  let removed = 0;
  for (let after = null, batch = 0; batch < MAX_BATCHES; batch++) {
    let query = supabaseAdmin.from('DealThread').select('id, subject_kind, subject_id').in('state', ['passed', 'expired', 'closed']).lt('updated_at', cutoff).order('id', { ascending: true }).limit(BATCH);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Old discussions read failed: ${error.message}`);
    if (!data || !data.length) break;
    const about = (kind) => [...new Set(data.filter((row) => row.subject_kind === kind).map((row) => row.subject_id))];
    const [gigs, items] = await Promise.all([
      about('gig').length ? supabaseAdmin.from('Gig').select('id').in('id', about('gig')).eq('status', 'open') : { data: [] },
      about('listing').length ? supabaseAdmin.from('Listing').select('id').in('id', about('listing')).in('status', ['active', 'pending_pickup']) : { data: [] },
    ]);
    if (gigs.error || items.error) throw new Error(`Open tasks and items read failed: ${(gigs.error || items.error).message}`);
    const open = new Set([...gigs.data, ...items.data].map((row) => row.id));
    const ids = data.filter((row) => !open.has(row.subject_id)).map((row) => row.id);
    if (ids.length) {
      const { error: deleteError } = await supabaseAdmin.from('DealThread').delete().in('id', ids);
      if (deleteError) throw new Error(`Old discussions delete failed: ${deleteError.message}`);
      removed += ids.length;
    }
    if (data.length < BATCH) break;
    after = data[data.length - 1].id;
  }
  return removed;
}

async function purgeTalks(now) {
  const [recent, year] = [TALKS_KEEP_MS, RULE_RUNS_KEEP_MS].map((ms) => new Date(now - ms).toISOString());
  const ended = await purgeEndedTalks(recent);
  const { data: booked, error: bookedError } = await supabaseAdmin.from('DealThread').select('id, subject_id').eq('state', 'committed').lt('updated_at', year).order('updated_at', { ascending: true }).limit(500);
  if (bookedError) throw new Error(`Old discussions read failed: ${bookedError.message}`);
  const { data: disputed, error: disputeError } = booked?.length
    ? await supabaseAdmin.from('Payment').select('gig_id').in('gig_id', [...new Set(booked.map((row) => row.subject_id))]).eq('payment_status', 'disputed') : { data: [] };
  if (disputeError) throw new Error(`Disputes read failed: ${disputeError.message}`);
  // The sale of an item has its dispute on its offer.
  const { data: sales, error: salesError } = booked?.length
    ? await supabaseAdmin.from('ListingOffer').select('listing_id').in('listing_id', [...new Set(booked.map((row) => row.subject_id))]).eq('reversal', 'disputed') : { data: [] };
  if (salesError) throw new Error(`Disputed sales read failed: ${salesError.message}`);
  const held = new Set([...(disputed || []).map((row) => row.gig_id), ...(sales || []).map((row) => row.listing_id)]);
  const ids = (booked || []).filter((row) => !held.has(row.subject_id)).map((row) => row.id);
  if (ids.length) {
    const { error: deleteError } = await supabaseAdmin.from('DealThread').delete().in('id', ids);
    if (deleteError) throw new Error(`Old discussions delete failed: ${deleteError.message}`);
  }
  // Nothing is held for a year: a claim that old is a job or a sale that is long over.
  const { error: claimError } = await supabaseAdmin.from('DealClaim').delete().in('state', ['released', 'firm']).lt('updated_at', year);
  if (claimError) throw new Error(`Old claims delete failed: ${claimError.message}`);
  return ended + ids.length;
}

// What stays of a deal that is over, for its history and for what its owner lets Pantopus learn from: no amount, no words, no place.
const DEAL_KEEPS = ['role', 'level', 'kind', 'category', 'categories', 'gig_id', 'listing_id', 'private_id', 'zone', 'handoff', 'prefer', 'learned', 'repeat_id', 'period', 'let_go', 'found', 'booked_ids', 'agreed_in'];
async function purgeDealTerms(now) {
  const [month, year] = [30 * 24 * 60 * 60 * 1000, RULE_RUNS_KEEP_MS].map((ms) => new Date(now - ms).toISOString());
  let emptied = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { data, error } = await supabaseAdmin.from('AgentRule').select('id, kind, config, updated_at').in('kind', ['deal', 'deal_repeat']).lt('updated_at', month)
      .or(`ends_at.lt.${month},paused_reason.in.(ended,fulfilled,closed)`).is('config->>emptied', null).order('id', { ascending: true }).limit(BATCH);
    if (error) throw new Error(`Old deals read failed: ${error.message}`);
    if (!data || !data.length) break;
    for (const row of data) {
      const kept = Object.fromEntries(DEAL_KEEPS.filter((key) => row.config[key] !== undefined).map((key) => [key, row.config[key]]));
      const repeat = row.kind === 'deal_repeat' ? { repeat: { every: row.config.repeat?.every, until: row.config.repeat?.until, zone: row.config.repeat?.zone } } : {};
      const { error: writeError } = await supabaseAdmin.from('AgentRule').update({ config: { ...kept, ...repeat, emptied: true }, enabled: false }).eq('id', row.id).eq('updated_at', row.updated_at);
      if (writeError) throw new Error(`Old deal not emptied: ${writeError.message}`);
    }
    emptied += data.length;
    if (data.length < BATCH) break;
  }
  const { error } = await supabaseAdmin.from('AgentRule').delete().in('kind', ['deal', 'deal_repeat']).eq('config->>emptied', 'true').lt('ends_at', year).lt('updated_at', year);
  if (error) throw new Error(`Old deals delete failed: ${error.message}`);
  return emptied;
}

// A rule's runs older than a year; their action steps go with them (cascade).
async function purgeRuleRuns(cutoff) {
  let removed = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { data, error } = await supabaseAdmin.from('AgentRequest')
      .select('id')
      .eq('origin', 'rule')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true })
      .limit(BATCH);
    if (error) throw new Error(`Old rule runs read failed: ${error.message}`);
    if (!data || !data.length) break;
    const { error: deleteError } = await supabaseAdmin.from('AgentRequest').delete().in('id', data.map((row) => row.id)).eq('origin', 'rule');
    if (deleteError) throw new Error(`Old rule runs delete failed: ${deleteError.message}`);
    removed += data.length;
    if (data.length < BATCH) break;
  }
  return removed;
}

// Your weeks, requests to someone at home and reminders to order again older than 90 days, and refunds asked for after a year. One still open is closed
// first (services/homeAsks.js, services/businessCommerce/orderHelp.js).
// `at`: what counts instead of when it was made: the day a table is for.
async function purgeKinds(kinds, cutoff, at = 'created_at') {
  let removed = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { data, error } = await supabaseAdmin.from('AgentRequest').select('id').in('kind', kinds).neq('status', 'waiting')
      .lt(at, cutoff).order('created_at', { ascending: true }).limit(BATCH);
    if (error) throw new Error(`Old requests read failed: ${error.message}`);
    if (!data || !data.length) break;
    const { error: deleteError } = await supabaseAdmin.from('AgentRequest').delete().in('id', data.map((row) => row.id)).neq('status', 'waiting');
    if (deleteError) throw new Error(`Old requests delete failed: ${deleteError.message}`);
    removed += data.length;
    if (data.length < BATCH) break;
  }
  return removed;
}

async function assistantAgentPurge({ now = Date.now() } = {}) {
  const cutoff = new Date(now - KEEP_MS).toISOString();
  const steps = await purgeSteps(cutoff);
  const requests = await purgeEmptyChatRequests(cutoff);
  const ruleRuns = await purgeRuleRuns(new Date(now - RULE_RUNS_KEEP_MS).toISOString());
  const weeks = await purgeKinds(['your_week', 'house_job', 'home_ask', 'order_reminder', 'visit_time'], cutoff);
  const answers = await purgeKinds(['deal_again'], new Date(now - RULE_RUNS_KEEP_MS).toISOString());
  const refunds = await purgeKinds(['refund_ask', 'order_return'], new Date(now - RULE_RUNS_KEEP_MS).toISOString());
  const tables = await purgeKinds(['table_ask'], cutoff, 'outcome->>at');
  const dealPreviews = await purgeDealPreviews(new Date(now - 24 * 60 * 60 * 1000).toISOString());
  const talks = await purgeTalks(now);
  const deals = await purgeDealTerms(now);
  if (steps || requests || ruleRuns || weeks || answers || refunds || tables || dealPreviews || talks || deals) logger.info('[assistantAgentPurge] Deleted old assistant records', { steps, requests, ruleRuns, weeks, answers, refunds, tables, dealPreviews, talks });
  return { steps, requests, ruleRuns, weeks, answers, refunds, tables, dealPreviews, talks, deals };
}

module.exports = assistantAgentPurge;
