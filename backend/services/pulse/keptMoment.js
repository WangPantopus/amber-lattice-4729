'use strict';

// Pulse, reinvented: one kept Moment by its id (coord CONTRACT 11d). A tap on a kept Moment's pin shows the kept Moment,
// never "Moment ended" (today's single-Moment read answers 410 for any ended Moment, and stays as it is). The answer is
// the item the map's `kept` carries (6b, 11c), for a Moment its author kept as a post that stays, live or ended, that
// this reader may see by the map's own rules (momentStore.shownKept). Anything else is the same 404, which never says why.

const store = require('../moments/momentStore');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line global-require
const map = () => require('./map');

function notFound() {
  return store.fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
}

/** GET /kept/:id for `viewerId`: { kept: { id, latitude, longitude, moment, preview } }, or a 404. */
async function keptMomentFor(viewerId, id) {
  if (!UUID.test(String(id || ''))) throw notFound();
  const row = await store.loadMoment(id);
  // The map's own read of kept Moments (shownKept): a live row, not archived, kept as a post that stays.
  if (!row || row.archived_at || row.moderation_state !== 'live' || !store.meta(row).kept_post_at) throw notFound();
  await store.markOwn([row], viewerId);
  const [ctx, reported] = await Promise.all([store.viewerContext(viewerId, [row.user_id], null, [row]), store.reportedIds(viewerId)]);
  if (!store.canSee(row, ctx) || reported.has(row.id) || !store.listedFor(row, viewerId)) throw notFound();
  // Never another person's Moment before its picture check passed or its "Share later" time came.
  if (!store.isOwn(row, viewerId) && !store.isPublished(row)) throw notFound();
  const point = store.displayedPoint(row);
  const key = store.meta(row).media?.thumb_key || null;
  const [moments, thumbs] = await Promise.all([
    store.serializeMoments([row], viewerId, { keptPosts: true }),
    map().keptThumbs([key]),
  ]);
  const moment = moments[0];
  if (!moment) throw notFound();
  return {
    kept: { id: moment.id, latitude: point.latitude, longitude: point.longitude, moment, preview: map().keptPreview(moment, key, thumbs) },
  };
}

module.exports = { keptMomentFor };
