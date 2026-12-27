'use strict';
// A county can publish where a home is twice: in its address columns and in its own address line, and the two can disagree. A person
// who writes the line would get whatever record sits there, a neighbor's or the house beside a mobile home: the worst answer there is.
// So a home is also filed at its own line. Alone there, it's found; beside another home, the identity contract asks which one.

const { parse, sortKey } = require('../../../backend/services/propertyRecords/addressKey');
const { resolve } = require('../../../backend/services/propertyRecords/identity');

const published = ({ facts }) => (facts.address_on_record ? parse(facts.address_on_record) : null);

/**
 * The extra records: each home its own line finds nothing for, or finds another record for, filed again at that line. With
 * `onlyWrong`, only a home whose own line finds another home's record (the worst answer); a line that finds nothing or a building
 * is left as it is. `read` gives a record's own line as the app reads it, where the county publishes none.
 */
function alsoAtOwnLine(records, { onlyWrong = false, read = published } = {}) {
  const byKey = new Map();
  for (const record of records) {
    const key = sortKey(record.address);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(record);
  }
  const twins = [];
  for (const record of records) {
    if ((record.kind !== 'property' && record.kind !== 'unit') || record.restricted) continue;
    const own = read(record);
    if (!own) continue;
    const answer = resolve({ ...own, zip: record.address.zip, city: record.address.city }, byKey.get(sortKey(own)) || []);
    // Found, or already asked which home: nothing to add.
    if ((answer.match === 'exact' && answer.record.id === record.id) || answer.match === 'ambiguous') continue;
    if (onlyWrong && answer.match !== 'exact') continue;
    delete own.form;
    twins.push({ ...record, address: { ...own, city: record.address.city, zip: record.address.zip } });
  }
  return twins;
}

module.exports = { alsoAtOwnLine };
