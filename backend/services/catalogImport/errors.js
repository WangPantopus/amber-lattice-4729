'use strict';

/**
 * What can go wrong with an import, as the person reads it (Wave D wire contract §2, addendum I2). The same code and
 * sentence go out as an HTTP error when an import fails within the first seconds, and on the job when it fails later.
 */

const { SafeFetchError } = require('../../utils/safeFetch');
const { RobotsRefusal } = require('./site');
const { pausedWords } = require('../ai/businessPause');

const FAILURES = {
  ROBOTS_DISALLOWED: [422, "That website asks apps not to read it. Take a photo of your menu or price list, or upload a file instead.", ['photos', 'csv', 'template']],
  SITE_UNREACHABLE: [422, "We couldn't open that website. Check the address, or use a photo or a file instead.", ['photos', 'csv', 'template']],
  IMPORT_EMPTY: [422, "We couldn't find anything for sale there. Try another way to add your catalog.", ['photos', 'csv', 'template', 'url']],
  FILE_UNREADABLE: [422, "We couldn't read that file. Try another copy of it, or another way to add your catalog.", ['photos', 'csv', 'template']],
  AI_QUOTA_EXCEEDED: [429, "You've used today's photo and website readings. A CSV or a starter list still works now.", ['csv', 'template', 'pos']],
  AI_UNAVAILABLE: [503, "We can't read that right now. Try again in a few minutes, or use a CSV or a starter list.", ['csv', 'template', 'photos']],
  AI_PAUSED: [409, pausedWords('Use a CSV or a starter list, or add items yourself.'), ['csv', 'template', 'pos']],
  IMPORT_INTERRUPTED: [503, 'That import was interrupted. Please try again.', ['photos', 'csv', 'template']],
};
const LANE_OF = { url: 'url', photo_vision: 'photos', pdf: 'photos', csv: 'csv', template: 'template' };

/** An importer error that a route answers as it is. */
class ImportError extends Error {
  constructor(status, code, message, { field, details, lane = null, suggested = [] } = {}) {
    super(message);
    this.name = 'ImportError';
    this.status = status;
    this.code = code;
    this.field = field;
    this.details = details;
    this.suggested = suggested.filter((tile) => tile !== LANE_OF[lane]);
  }
}

/** One of the failures above, for a lane (its own tile is never suggested), with a more exact sentence when there is one. */
function failure(code, { lane = null, message = null, details } = {}) {
  const [status, sentence, suggested] = FAILURES[code];
  return new ImportError(status, code, message || sentence, { lane, details, suggested });
}
const invalid = (field, message, { status = 400, details } = {}) => new ImportError(status, 'VALIDATION', message, { field, details });

/** The tiles to offer after a failure a stored job carries. */
const suggestedFor = (code, lane) => (FAILURES[code] ? failure(code, { lane }).suggested : []);

const PDF_SENTENCES = {
  PDF_LOCKED: "That PDF is locked with a password. Save a copy without one, or take photos of it.",
  PDF_TOO_LONG: 'That PDF has more than 12 pages. Upload just the pages with your prices, or take photos of them.',
};

/** A thrown error as an importer failure. */
function asImportError(err, lane) {
  if (err instanceof ImportError) return err;
  if (err instanceof RobotsRefusal) return failure(err.unreachable ? 'SITE_UNREACHABLE' : 'ROBOTS_DISALLOWED', { lane });
  if (PDF_SENTENCES[err?.code]) return failure('FILE_UNREADABLE', { lane, message: PDF_SENTENCES[err.code] });
  if (['PDF_UNREADABLE', 'NOT_PDF'].includes(err?.code)) return failure('FILE_UNREADABLE', { lane });
  if (lane === 'url' && (err instanceof SafeFetchError || err?.name === 'AbortError' || err?.name === 'TimeoutError')) {
    return failure('SITE_UNREACHABLE', { lane });
  }
  return null;
}

module.exports = { ImportError, failure, invalid, asImportError, suggestedFor };
