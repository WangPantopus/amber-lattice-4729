'use strict';

/**
 * Quotes and bookings (Wave C) in a business's Insights (spec 4.4 `services`). The definitions live in the database
 * function business_insights_services (migration 20261212100000):
 *   quote_requests           one-tap service requests and "Ask for a quote" opens, each customer, service and day once
 *   quotes_sent              quotes first sent in the window (a revision is the same quote)
 *   quotes_accepted          of those, the ones accepted (any version), so far
 *   quote_acceptance_rate    quotes_accepted ÷ quotes_sent, whole percent; null with none sent
 *   median_response_minutes  median minutes from a request to the business's first quote to that customer (7 days at
 *                            most); null with no request answered
 *   bookings_completed / _cancelled  business bookings whose visit time is in the window, by outcome
 */

const supabaseAdmin = require('../../config/supabaseAdmin');

async function servicesSection(businessId, w) {
  const { data, error } = await supabaseAdmin.rpc('business_insights_services', {
    p_business_user_id: businessId, p_from: w.from, p_to: w.to, p_tz: w.timezone,
  });
  if (error) throw new Error(error.message);
  const sent = Number(data?.quotes_sent) || 0;
  const accepted = Number(data?.quotes_accepted) || 0;
  return {
    quote_requests: Number(data?.quote_requests) || 0,
    quotes_sent: sent,
    quotes_accepted: accepted,
    quote_acceptance_rate: sent > 0 ? Math.round((accepted / sent) * 100) : null,
    median_response_minutes: data?.median_response_minutes ?? null,
    bookings_completed: Number(data?.bookings_completed) || 0,
    bookings_cancelled: Number(data?.bookings_cancelled) || 0,
  };
}

module.exports = { servicesSection };
