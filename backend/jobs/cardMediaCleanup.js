// ============================================================
// CARD MEDIA CLEANUP (memories contract section 11)
// A card's own photo or voice that no card took within seven days of being added, or whose card is gone or was
// withdrawn (taken back, or by a block), is removed: its private S3 object, then its File row. So is a stored object
// no row names any more, and a picture on a card made without an account once that card no longer opens
// (services/guestCardPhoto). Never a file on a card someone can still read. Server-only; nothing waits on it.
// Runs daily at 4:50 AM UTC (after the mail purge).
// ============================================================

const logger = require('../utils/logger');
const cardMedia = require('../services/holidayCardMedia');
const guestCardPhoto = require('../services/guestCardPhoto');

async function cardMediaCleanup() {
  const { removed, orphans } = await cardMedia.cleanup();
  if (removed || orphans) logger.info('[cardMediaCleanup] done', { removed, orphans });
  const guest = await guestCardPhoto.cleanup();
  if (guest) logger.info('[cardMediaCleanup] pictures of cards made without an account', { removed: guest });
}

module.exports = cardMediaCleanup;
