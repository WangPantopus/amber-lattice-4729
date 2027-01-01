// ============================================================
// JOB: Catalog import cleanup (Wave D)
// What an import read (a business's items, waiting for its review) is kept seven days. This clears the items of every
// import past that and marks the unpublished ones expired; the import's own line stays (what it read from, when, how
// many were published). Uploads are never stored, so there is nothing else to remove. Daily, one server at a time.
// ============================================================

const logger = require('../utils/logger');
const { withJobLock } = require('./jobLock');
const { clearExpired } = require('../services/catalogImport');

async function catalogImportCleanup() {
  return withJobLock('catalogImportCleanup', 600, async () => {
    const result = await clearExpired();
    if (result.expired || result.cleared) logger.info('[catalogImportCleanup] Cleared imports past seven days', result);
    return result;
  });
}

module.exports = catalogImportCleanup;
