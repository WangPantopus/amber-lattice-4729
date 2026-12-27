'use strict';

const supabaseAdmin = require('../../config/supabaseAdmin');

/**
 * A database function of the storefront's, asked again when a row it needs was locked a moment too long (lock timeout,
 * 55P03): a busy item, an order two people tapped at once or a gift card spent in two places is a wait, never an error.
 * Answers { data, error } as the client does.
 */
async function patientRpc(name, args) {
  let answer;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    answer = await supabaseAdmin.rpc(name, args);
    if (answer.error?.code !== '55P03') return answer;
    await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
  }
  return answer;
}

module.exports = { patientRpc };
