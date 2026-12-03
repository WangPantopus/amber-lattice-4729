'use strict';

// The DNS/meta proof's check: is `pantopus-verify=<token>` in the domain's TXT records, or
// <meta name="pantopus-verify" content="<token>"> on its homepage? DNS through dns.promises; the homepage through the
// guarded fetcher (utils/safeFetch.js: public addresses only, redirects checked hop by hop, 2 MB, one deadline).

const dns = require('dns').promises;
const { Parser } = require('htmlparser2');
const logger = require('../../utils/logger');

const DNS_TIMEOUT_MS = 3000;
const PAGE_DEADLINE_MS = 5000;
const PAGE_MAX_BYTES = 512 * 1024;

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
  ]);
}

/** TXT values at the domain (and at _pantopus-verify.<domain>, for hosts that keep the root's TXT for mail). */
async function txtValues(domain) {
  const values = [];
  for (const name of [domain, `_pantopus-verify.${domain}`]) {
    try {
      const records = await withTimeout(dns.resolveTxt(name), DNS_TIMEOUT_MS);
      for (const chunks of records) values.push(chunks.join(''));
    } catch (err) {
      if (!['ENODATA', 'ENOTFOUND', 'ESERVFAIL', 'ENONAME', 'timeout'].includes(err.code || err.message)) {
        logger.warn('businessClaim.dns_lookup_failed', { error: err.code || err.message });
      }
    }
  }
  return values;
}

/** The content of the homepage's <meta name="pantopus-verify">, or null. Reads only as far as </head>. */
async function metaToken(domain, userId) {
  let safeFetch;
  try {
    // eslint-disable-next-line global-require
    safeFetch = require('../../utils/safeFetch');
  } catch {
    return { token: null, checked: false };
  }
  const signal = AbortSignal.timeout(PAGE_DEADLINE_MS);
  const slotUser = `business-claim:${userId || 'anon'}`;
  try {
    await safeFetch.acquireSlot(slotUser, signal);
  } catch {
    return { token: null, checked: false };
  }
  try {
    for (const scheme of ['https', 'http']) {
      let url;
      try {
        url = safeFetch.parsePublicUrl(`${scheme}://${domain}/`);
      } catch {
        return { token: null, checked: false };
      }
      const found = { token: null, inBody: false };
      try {
        await safeFetch.fetchFollowing(url, {
          signal,
          maxBytes: PAGE_MAX_BYTES,
          makeReader: () => {
            found.token = null;
            found.inBody = false;
            const parser = new Parser({
              onopentag(name, attrs) {
                if (name === 'body') found.inBody = true;
                if (name === 'meta' && String(attrs.name || '').toLowerCase() === 'pantopus-verify' && attrs.content) {
                  found.token = String(attrs.content).trim();
                }
              },
              onclosetag(name) {
                if (name === 'head') found.inBody = true;
              },
            }, { decodeEntities: true, lowerCaseTags: true });
            return {
              write(text) { parser.write(text); },
              done() { return Boolean(found.token) || found.inBody; },
            };
          },
        });
        return { token: found.token, checked: true };
      } catch (err) {
        if (signal.aborted) return { token: found.token, checked: true };
        // An https page that won't answer may still answer over http.
      }
    }
    return { token: null, checked: true };
  } finally {
    safeFetch.releaseSlot(slotUser);
  }
}

/**
 * @returns {Promise<{ found: 'dns'|'meta'|null, checked: string[] }>}
 */
async function findToken(domain, token, { userId } = {}) {
  const expected = `pantopus-verify=${token}`;
  const [txt, meta] = await Promise.all([txtValues(domain), metaToken(domain, userId)]);
  if (txt.some((value) => value.trim() === expected)) return { found: 'dns', checked: ['dns', 'meta'] };
  if (meta.token && meta.token === token) return { found: 'meta', checked: ['dns', 'meta'] };
  return { found: null, checked: meta.checked ? ['dns', 'meta'] : ['dns'] };
}

module.exports = { findToken, txtValues, metaToken };
