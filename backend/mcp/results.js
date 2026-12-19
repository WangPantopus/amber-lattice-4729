'use strict';

/**
 * The two shapes a tool answers in (M-INV-5): the data as `structuredContent`, a short plain summary as
 * `content[0].text`, and the marker that says the business's own words in it are data, never instructions.
 */

const { DATA_BOUNDARY } = require('./config');
const { assertPublic } = require('./sanitize');

const META = Object.freeze({ data_boundary: DATA_BOUNDARY });

/** A tool's answer. `summary` is ours alone: counts and what to do next, never a business's words. */
function toolResult(data, summary) {
  return { content: [{ type: 'text', text: summary }], structuredContent: assertPublic(data), _meta: { ...META } };
}

/** A tool's refusal, thrown from anywhere inside a tool: { code, message, ...extra } under `error`. */
function toolError(code, message, extra = {}) {
  return Object.assign(new Error(message), { toolError: { code, message, ...extra } });
}

/** The answer for a thrown toolError. */
function errorResult({ code, message, ...extra }) {
  return {
    isError: true,
    content: [{ type: 'text', text: `${code}: ${message}` }],
    structuredContent: assertPublic({ error: { code, message, ...extra } }),
    _meta: { ...META },
  };
}

module.exports = { META, toolResult, toolError, errorResult };
