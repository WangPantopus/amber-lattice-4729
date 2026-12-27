'use strict';

// BusinessProfile.attributes keys that only the server writes (fast business onboarding): the proved catalog ids, the
// proof itself and the owner's business-file answers. A client's PATCH never sets or clears them, and no public answer
// shows them (a hidden line's earlier value and who answered live in file_overrides).

const SERVER_ATTRIBUTE_KEYS = ['catalog_ids', 'claim', 'file_overrides'];

/** The attributes without the server's keys (for public answers, and for what a client sent). */
function withoutServerKeys(attributes) {
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) return attributes;
  const out = { ...attributes };
  for (const key of SERVER_ATTRIBUTE_KEYS) delete out[key];
  return out;
}

/** The attributes for the business's own team: of the server's keys, only whether a business-file line is hidden. */
function teamAttributes(attributes) {
  const out = withoutServerKeys(attributes);
  const lines = attributes?.file_overrides;
  if (lines && typeof lines === 'object') {
    out.file_overrides = Object.fromEntries(Object.entries(lines).map(([key, line]) => [key, { state: line?.state }]));
  }
  return out;
}

/** What a PATCH may store: the client's attributes, with the server's keys as the server last wrote them. */
function keepServerKeys(current, incoming) {
  const out = withoutServerKeys(incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {});
  for (const key of SERVER_ATTRIBUTE_KEYS) {
    if (current && current[key] !== undefined) out[key] = current[key];
  }
  return out;
}

module.exports = { SERVER_ATTRIBUTE_KEYS, withoutServerKeys, teamAttributes, keepServerKeys };
