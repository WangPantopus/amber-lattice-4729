'use strict';

/**
 * FMCSA Company Census (data.transportation.gov az4n-8mr2): every USDOT-registered motor carrier, monthly. 4.54 million
 * rows on 2026-12-02 (2.25 million active). For the scope's states (PUBLIC_RECORDS_STATES, default WA and OR) the
 * reader pages the dataset's query API for those states' rows and the columns it reads only; `ALL` reads the whole
 * export.
 *
 * A carrier's business name is its DBA when it has one, else its legal name. One whose organisation is INDIVIDUAL, or
 * whose legal name is its own officer's, is a person: when it trades under a DBA the DBA is the searchable name and the
 * person's legal name goes to private_people; with no DBA the record is individual (found only by USDOT or phone).
 * Officers go to private_people; the email and cell phone columns are never read.
 */

const config = require('../../../config/publicRecordSources');
const { downloadToFile, socrataQueryToFile } = require('../download');

const SOURCE = 'fmcsa';
const census = config.SOURCES[SOURCE].files.census;

const COLUMNS = ['dot_number', 'legal_name', 'dba_name', 'phy_street', 'phy_city', 'phy_state', 'phy_zip', 'phone',
  'status_code', 'business_org_desc', 'company_officer_1', 'company_officer_2', 'power_units', 'total_drivers',
  'safety_rating', 'safety_rating_date', 'mcs150_date', 'add_date', 'classdef', 'carrier_operation', 'docket1prefix',
  'docket1', 'hm_ind'];
const STATUS = { A: 'ACTIVE', I: 'INACTIVE', P: 'PENDING' };
const RATING = { S: 'Satisfactory', C: 'Conditional', U: 'Unsatisfactory' };
const OPERATION = { A: 'Interstate', B: 'Intrastate hazmat', C: 'Intrastate non-hazmat' };

module.exports = {
  key: SOURCE,

  files(scope, { given } = {}) {
    if ((given && given.census) || scope.states === 'ALL') return [{ role: 'census', name: 'census.csv', url: census.url }];
    const states = scope.states.map((st) => `'${st.replace(/[^A-Z]/g, '')}'`).join(',');
    const where = `phy_state in(${states})${scope.activeOnly ? " AND status_code='A'" : ''}`;
    return [{
      role: 'census',
      name: `census-${scope.states.join('-')}.csv`,
      fetch: async (dest) => {
        try {
          return await socrataQueryToFile({ endpoint: census.api.replace(/\.json$/, '.csv'), select: COLUMNS, where, dest, label: 'FMCSA census' });
        } catch (error) {
          if (error.status !== 403 && error.status !== 429) throw error;
          // data.transportation.gov throttles unauthenticated SODA2 queries; SODA3 export.csv serves the full file without a token.
          return downloadToFile(census.url, dest, { label: 'FMCSA census', timeoutMs: 30 * 60 * 1000 });
        }
      },
    }];
  },

  async stage(ctx) {
    const { normalize: n, scope } = ctx;
    const states = scope.states === 'ALL' ? null : new Set(scope.states);
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('census'), {
      label: 'FMCSA census',
      columns: COLUMNS.map((column) => column.replace(/_/g, '')),
    })) {
      const usdot = row.dotnumber.replace(/\D/g, '');
      if (!usdot) continue;
      const st = String(row.phystate || '').toUpperCase();
      if (states && !states.has(st)) continue;
      const status = STATUS[row.statuscode] || n.clean(row.statuscode);
      if (scope.activeOnly && row.statuscode !== 'A') continue;
      const legal = n.clean(row.legalname);
      const dba = n.clean(row.dbaname);
      const officers = [row.companyofficer1, row.companyofficer2].map(n.clean).filter(Boolean);
      const person = row.businessorgdesc === 'INDIVIDUAL'
        || officers.some((officer) => n.nameFolded(officer) === n.nameFolded(legal || ''));
      const people = officers.map((name) => ({ name, role: 'officer' }));
      if (person && dba && legal) people.push({ name: legal, role: 'legal_name' });
      const authority = n.clean(String(row.classdef || '').split(';')[0]);
      const mc = /^MC$/i.test(row.docket1prefix) && row.docket1 ? row.docket1 : null;
      const more = await ctx.put({
        source_id: usdot,
        kind: 'carrier',
        name: dba || legal,
        address: row.phystreet,
        city: row.phycity,
        state: st,
        zipcode: row.phyzip,
        phone: row.phone,
        status,
        valid_from: n.isoDate(row.adddate),
        is_individual: person && !dba,
        identifiers: { usdot },
        facts: {
          carrier: n.compact({
            usdot,
            mc,
            authority,
            power_units: n.toInt(row.powerunits),
            drivers: n.toInt(row.totaldrivers),
            safety_rating: RATING[row.safetyrating] || null,
            safety_rating_date: RATING[row.safetyrating] ? n.isoDate(row.safetyratingdate) : null,
            mcs150_date: n.isoDate(row.mcs150date),
            operation: OPERATION[row.carrieroperation] || null,
            hazmat: row.hmind === 'Y' ? true : null,
          }),
        },
        private_people: people,
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};
