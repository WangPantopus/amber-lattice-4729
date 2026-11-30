'use strict';

// "Set your Home once" (founder, 2026-11-30). Someone with no home can post from anywhere, and a post made at their
// house shows where it was taken. The first time they post again near where they posted before (where they spend time),
// the apps offer to set their Home: from then on, what they post there floats over the town (momentPlace.isAtHome) and
// never shows the house. This file only says when; each app shows the offer once per account.

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { householdHomeIds } = require('../../utils/homeMailAccess');
const { haversineMeters } = require('../../utils/trustState');

// "Near where they posted before": within this many metres of one of their own posts of the last DAYS days.
const NEAR_M = 400;
const DAYS = 60;
const MAX_ROWS = 200;

/**
 * Whether to offer "Set your Home" after `postId`, posted by `userId` at its exact point: they have no home they live at,
 * and they posted near here before. Never throws; a failed read answers false.
 */
async function offerHome(userId, { postId, latitude, longitude }) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  try {
    if ((await householdHomeIds(userId)).length) return false;
    const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin.from('Post').select('id, latitude, longitude')
      .eq('user_id', userId)
      .neq('id', postId)
      .gte('created_at', since)
      .not('latitude', 'is', null)
      .not('longitude', 'is', null)
      .order('created_at', { ascending: false })
      .limit(MAX_ROWS);
    if (error) throw error;
    return (data || []).some((row) => haversineMeters(latitude, longitude, Number(row.latitude), Number(row.longitude)) <= NEAR_M);
  } catch (error) {
    logger.warn('pulse.home_prompt_failed', { error: error.message });
    return false;
  }
}

module.exports = { offerHome, NEAR_M, DAYS };
