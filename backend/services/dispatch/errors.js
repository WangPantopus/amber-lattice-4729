'use strict';

/**
 * Refusals of the dispatch engine (Real-World Dispatch, Stage 2). Every one carries an HTTP status, a code from the
 * contract's table and words that are safe to show. `dispatchId` asks the route to answer the dispatch as it is now.
 */

const fail = (statusCode, code, message, extra = {}) => Object.assign(new Error(message), { statusCode, code, ...extra });

const notFound = () => fail(404, 'NOT_FOUND', 'Not found');
const unavailable = (message = "We couldn't do that right now. Please try again.") => fail(503, 'UNAVAILABLE', message);
const invalidState = (dispatchId, message = "That can't be done from where this request is now.") => fail(409, 'INVALID_STATE', message, { dispatchId });
const notAvailable = (message = "That isn't available yet.") => fail(422, 'NOT_AVAILABLE', message);
const validation = (field, message) => fail(400, 'VALIDATION', message, { field });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => UUID.test(String(value || ''));
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

module.exports = { fail, notFound, unavailable, invalidState, notAvailable, validation, isUuid, same };
