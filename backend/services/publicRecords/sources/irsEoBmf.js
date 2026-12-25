'use strict';

/**
 * IRS Exempt Organizations Business Master File extract: one row per EIN, published monthly as one file per state
 * (eo_wa.csv) or four region files that together cover every state and the international file. The scope's states
 * pick the files; the IRS file's own default is `ALL` (the founder's decision of 2026-12-03), which reads the four
 * region files and keeps the 50 states, DC, Puerto Rico and the US territories. Rows with no US state (international
 * organisations), a military-mail state (AA, AE, AP) or a freely associated state (FM, MH, PW) are skipped: none can be
 * a local business on Pantopus.
 *
 * The "in care of" name is usually a person (an officer or a preparer): private_people only. A nonprofit has no
 * public phone in this file.
 */

const config = require('../../../config/publicRecordSources');

const SOURCE = 'irs_eo_bmf';

const US_STATES = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM '
  + 'NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU MP AS').split(' '));
// Puerto Rico and the territories are in the fourth region's file; every state has one of its own.
const REGION_4 = new Set(['PR', 'VI', 'GU', 'MP', 'AS']);
const rolesOf = (states) => [...states.filter((st) => !REGION_4.has(st)), ...(states.some((st) => REGION_4.has(st)) ? ['region4'] : [])];
const template = config.SOURCES[SOURCE].files.by_state.url;

const regionFile = (region) => ({ role: `region${region}`, name: `eo${region}.csv`, url: template.replace('eo_{state}', `eo${region}`) });

// The IRS's exempt-organization status codes (EO-BMF information sheet).
const STATUS = {
  '01': 'Unconditional exemption',
  '02': 'Conditional exemption',
  12: 'Trust described in section 4947(a)(2)',
  25: 'Terminating private foundation status',
};

module.exports = {
  key: SOURCE,

  files(scope) {
    if (scope.states === 'ALL') {
      return [1, 2, 3, 4].map(regionFile);
    }
    return rolesOf(scope.states).map((st) => (st === 'region4' ? regionFile(4)
      : { role: st, name: `eo_${st.toLowerCase()}.csv`, url: template.replace('{state}', st.toLowerCase()) }));
  },

  async stage(ctx) {
    const { normalize: n } = ctx;
    const roles = ctx.scope.states === 'ALL' ? ['region1', 'region2', 'region3', 'region4'] : rolesOf(ctx.scope.states);
    const wanted = ctx.scope.states === 'ALL' ? US_STATES : new Set(ctx.scope.states);
    let read = 0;
    for (const role of roles) {
      const file = ctx.file(role);
      if (!file) continue;
      for await (const row of ctx.csvRows(file, {
        label: `IRS EO-BMF ${role} file`,
        columns: ['ein', 'name', 'ico', 'street', 'city', 'state', 'zip', 'subsection', 'affiliation', 'classification',
          'ruling', 'deductibility', 'foundation', 'organization', 'status', 'nteecd'],
      })) {
        const ein = row.ein.replace(/\D/g, '');
        if (ein.length !== 9) continue;
        if (!wanted.has(String(row.state).toUpperCase())) continue;
        read += 1;
        const ruling = n.isoMonth(row.ruling);
        const ico = n.clean(row.ico);
        const kept = await ctx.put({
          source_id: ein,
          kind: 'nonprofit',
          name: row.name,
          address: row.street,
          city: row.city,
          state: row.state,
          zipcode: row.zip,
          status: STATUS[row.status] || n.clean(row.status),
          valid_from: ruling ? `${ruling}-01` : null,
          identifiers: { ein },
          facts: {
            nonprofit: n.compact({
              subsection: n.clean(row.subsection),
              deductibility: n.clean(row.deductibility),
              ruling,
              ntee: n.clean(row.nteecd),
              foundation: n.clean(row.foundation),
              classification: n.clean(row.classification),
              affiliation: n.clean(row.affiliation),
              organization: n.clean(row.organization),
            }),
          },
          private_people: ico ? [{ name: ico.replace(/^%\s*/, ''), role: 'in_care_of' }] : [],
        });
        if (!kept) break;
      }
      if (ctx.full) break;
    }
    ctx.rowsRead = read;
  },
};
