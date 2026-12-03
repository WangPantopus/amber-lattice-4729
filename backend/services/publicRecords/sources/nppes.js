'use strict';

/**
 * NPPES (CMS): every National Provider Identifier, monthly. One ~1.1 GB zip holding one ~11.8 GB CSV (330 columns,
 * about 9.4 million rows on 2026-11-02); the CSV is inflated and read as it streams, never unpacked to disk.
 *
 * Kept: the scope's states (by practice location; PUBLIC_RECORDS_STATES, default WA and OR), the scope's entity types
 * (PUBLIC_RECORDS_NPPES_TYPES: organization = type 2, individual = type 1), and active NPIs only unless the scope says
 * otherwise (a deactivated NPI with no reactivation is dropped).
 *
 * An individual provider (type 1) is a person: is_individual, found only by NPI or phone, and home-like. An
 * organization's authorized official goes to private_people. NPPES's own warning stands: an NPI does not show a
 * licence, so the record is a registration of a provider (trust line text says so). Taxonomy labels need the NUCC code
 * set, whose terms are not read yet: only codes are kept.
 */

const config = require('../../../config/publicRecordSources');
const { entryStream } = require('../zip');
const { USER_AGENT } = require('../download');

const SOURCE = 'nppes';
const PAGE = config.SOURCES[SOURCE].files.monthly.page;
const TAXONOMY_SLOTS = 15;

/** The monthly V2 zip's address, read from CMS's download page (its name carries the month). */
async function monthlyUrl() {
  const response = await fetch(PAGE, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(60 * 1000) });
  if (!response.ok) throw new Error(`The NPPES page answered ${response.status}`);
  const html = await response.text();
  const match = html.match(/NPPES_Data_Dissemination_([A-Z][a-z]+)_(\d{4})_V2\.zip/);
  if (!match) throw new Error('The NPPES page no longer links a monthly V2 file');
  return new URL(match[0], PAGE).toString();
}

module.exports = {
  key: SOURCE,

  async files(_scope, { given } = {}) {
    if (given && given.monthly) return [{ role: 'monthly', name: 'nppes-monthly.zip' }];
    return [{ role: 'monthly', name: 'nppes-monthly.zip', url: await monthlyUrl() }];
  },

  async stage(ctx) {
    const { normalize: n, scope } = ctx;
    const stream = await entryStream(ctx.file('monthly'), /^npidata_pfile_\d+-\d+\.csv$/i);
    if (!stream) throw new Error('The NPPES zip no longer has its npidata file');
    const states = scope.states === 'ALL' ? null : new Set(scope.states);
    const wantOrganizations = scope.types.includes('organization');
    const wantIndividuals = scope.types.includes('individual');
    const taxonomyColumns = [];
    for (let i = 1; i <= TAXONOMY_SLOTS; i += 1) taxonomyColumns.push(`healthcareprovidertaxonomycode${i}`, `healthcareproviderprimarytaxonomyswitch${i}`);
    let read = 0;
    let kept = 0;
    try {
      for await (const row of ctx.csvRows(stream, {
        label: 'NPPES file',
        columns: ['npi', 'entitytypecode', 'providerorganizationnamelegalbusinessname', 'providerlastnamelegalname',
          'providerfirstname', 'providermiddlename', 'providercredentialtext', 'providerfirstlinebusinesspracticelocationaddress',
          'providersecondlinebusinesspracticelocationaddress', 'providerbusinesspracticelocationaddresscityname',
          'providerbusinesspracticelocationaddressstatename', 'providerbusinesspracticelocationaddresspostalcode',
          'providerbusinesspracticelocationaddresstelephonenumber', 'providerenumerationdate', 'lastupdatedate',
          'npideactivationdate', 'npireactivationdate', 'authorizedofficiallastname', 'authorizedofficialfirstname',
          'issoleproprietor', ...taxonomyColumns],
      })) {
        read += 1;
        const type = row.entitytypecode;
        if (type === '2' ? !wantOrganizations : type === '1' ? !wantIndividuals : true) continue;
        const st = String(row.providerbusinesspracticelocationaddressstatename || '').toUpperCase();
        if (states && !states.has(st)) continue;
        const deactivated = n.isoDate(row.npideactivationdate);
        const reactivated = n.isoDate(row.npireactivationdate);
        const inactive = Boolean(deactivated) && !(reactivated && reactivated >= deactivated);
        if (inactive && scope.activeOnly) continue;
        const npi = row.npi.replace(/\D/g, '');
        if (npi.length !== 10) continue;
        const individual = type === '1';
        const taxonomies = [];
        for (let i = 1; i <= TAXONOMY_SLOTS; i += 1) {
          const code = n.clean(row[`healthcareprovidertaxonomycode${i}`]);
          if (code) taxonomies.push(row[`healthcareproviderprimarytaxonomyswitch${i}`] === 'Y' ? { code, primary: true } : { code });
        }
        const official = [row.authorizedofficialfirstname, row.authorizedofficiallastname].map(n.clean).filter(Boolean).join(' ');
        const more = await ctx.put({
          source_id: npi,
          kind: 'health_credential',
          name: individual
            ? [row.providerfirstname, row.providermiddlename, row.providerlastnamelegalname].map(n.clean).filter(Boolean).join(' ')
            : row.providerorganizationnamelegalbusinessname,
          address: row.providerfirstlinebusinesspracticelocationaddress,
          address2: row.providersecondlinebusinesspracticelocationaddress,
          city: row.providerbusinesspracticelocationaddresscityname,
          state: st,
          zipcode: row.providerbusinesspracticelocationaddresspostalcode,
          phone: row.providerbusinesspracticelocationaddresstelephonenumber,
          status: inactive ? 'DEACTIVATED' : 'ACTIVE',
          status_at: inactive ? deactivated : null,
          valid_from: n.isoDate(row.providerenumerationdate),
          is_individual: individual,
          identifiers: { npi },
          facts: {
            health: n.compact({
              taxonomies,
              credential: individual ? n.clean(row.providercredentialtext) : null,
              sole_proprietor: individual && row.issoleproprietor === 'Y' ? true : null,
            }),
          },
          private_people: !individual && official ? [{ name: official, role: 'authorized_official' }] : [],
          source_updated_at: n.isoDate(row.lastupdatedate),
        });
        if (!more) break;
        kept += 1;
      }
    } finally {
      stream.destroy();
    }
    ctx.rowsRead = kept;
    ctx.scanned = read;
  },
};
