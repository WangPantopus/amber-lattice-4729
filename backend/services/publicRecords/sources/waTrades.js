'use strict';

/**
 * Washington trade licences (plan Layer B, wave 2): health care credentials, licensed childcare, and liquor and cannabis
 * licences. Each record carries facts.trade { kind, number, status, expires } (liquor: renewal_date instead) so the
 * trust lines and the business file read them alike.
 *
 *   wa_doh_health     data.wa.gov qxh8-f4bd: every health care credential (2.48 million rows, 567 thousand active on
 *                     2026-12-02). Every holder is a person: is_individual, found only by credential number. Birth year
 *                     and the "action taken" column are never read.
 *   wa_del_childcare  data.wa.gov was8-3ni8: licensed childcare centers and school-age programs (2,543). The contact
 *                     person goes to private_people; the contact email and the DCYF licensor's name are never read.
 *   wa_lcb_liquor     data.wa.gov 9dee-kzm5 (liquor) and brpd-b6zd (cannabis): the licences LCB sent to local
 *                     authorities for renewal. A rolling monthly list, not every licensee (LCB publishes no full list as
 *                     open data), so a licence missing from a read is not gone: this source never marks rows gone and
 *                     is never drop-guarded (reader.partial). Applicants and the designated signee go to private_people.
 */

const config = require('../../../config/publicRecordSources');

const LIVE_HEALTH = /^(active|active not renewable|retired active)$/i;
const titleCase = (text) => String(text || '').toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase());

const waDohHealth = {
  key: 'wa_doh_health',
  files: () => [{ role: 'credentials', name: 'wa-doh-credentials.csv', url: config.SOURCES.wa_doh_health.files.credentials.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('credentials'), {
      label: 'WA DOH credential file',
      columns: ['credentialnumber', 'lastname', 'firstname', 'middlename', 'credentialtype', 'status', 'firstissuedate', 'expirationdate'],
    })) {
      const number = row.credentialnumber.toUpperCase().replace(/\s/g, '');
      if (!number) continue;
      const status = n.clean(row.status);
      if (ctx.scope.activeOnly && !LIVE_HEALTH.test(status || '')) continue;
      const expires = n.isoDate(row.expirationdate);
      const more = await ctx.put({
        source_id: number,
        kind: 'health_credential',
        name: [row.firstname, row.middlename, row.lastname].map(n.clean).filter(Boolean).join(' ') || number,
        state: 'WA',
        status: status ? status.toUpperCase() : null,
        valid_from: n.isoDate(row.firstissuedate),
        valid_until: expires,
        is_individual: true,
        identifiers: { licence: number },
        facts: {
          health: { credential: n.clean(row.credentialtype) },
          trade: n.compact({ kind: 'health', number, status, expires }),
        },
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

const waDelChildcare = {
  key: 'wa_del_childcare',
  files: () => [{ role: 'providers', name: 'wa-dcyf-providers.csv', url: config.SOURCES.wa_del_childcare.files.providers.url }],
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for await (const row of ctx.csvRows(ctx.file('providers'), {
      label: 'WA DCYF provider file',
      columns: ['wacompassid', 'providername', 'doingbusinessas', 'facilitytypegeneric', 'latestoperatingstatus',
        'licensecertificatetypedesc', 'initiallicensedate', 'licenseexpirationdate', 'licensecapacity', 'startingage', 'endingage',
        'primarycontactpersonname', 'primarycontactphonenumber', 'physicalstreetaddress', 'physicalcity', 'physicalstate', 'physicalzip'],
    })) {
      const number = row.wacompassid.toUpperCase().replace(/\s/g, '');
      if (!number) continue;
      const status = n.clean(row.latestoperatingstatus);
      if (ctx.scope.activeOnly && status !== 'Active') continue;
      const expires = n.isoDate(row.licenseexpirationdate);
      const home = /family home/i.test(row.facilitytypegeneric);
      const more = await ctx.put({
        source_id: number,
        kind: 'childcare_licence',
        name: n.clean(row.doingbusinessas) || row.providername,
        address: row.physicalstreetaddress,
        city: row.physicalcity,
        state: row.physicalstate || 'WA',
        zipcode: row.physicalzip,
        // The contact's phone column sometimes holds an email; normalizePhone keeps only a real number.
        phone: row.primarycontactphonenumber,
        status: status ? status.toUpperCase() : null,
        valid_from: n.isoDate(row.initiallicensedate),
        valid_until: expires,
        is_home_like: home || undefined,
        identifiers: { licence: number },
        facts: {
          trade: n.compact({
            kind: 'childcare',
            number,
            status,
            expires,
            facility: titleCase(row.facilitytypegeneric),
            licence_type: titleCase(row.licensecertificatetypedesc),
            capacity: n.toInt(row.licensecapacity),
          }),
        },
        private_people: [{ name: row.primarycontactpersonname, role: 'contact' }],
      });
      if (!more) break;
      kept += 1;
    }
    ctx.rowsRead = kept;
  },
};

const PRIVILEGES = ['privdesc01', 'privdesc02', 'privdesc03', 'privdesc04', 'privdesc05', 'privdesc06', 'privdesc07', 'privdesc08'];

const waLcbLiquor = {
  key: 'wa_lcb_liquor',
  partial: true,
  files: () => Object.entries(config.SOURCES.wa_lcb_liquor.files).map(([role, file]) => ({ role, name: `wa-lcb-${role}.csv`, url: file.url })),
  async stage(ctx) {
    const { normalize: n } = ctx;
    let kept = 0;
    for (const role of ['liquor', 'cannabis']) {
      const file = ctx.file(role);
      if (!file) continue;
      for await (const row of ctx.csvRows(file, {
        label: `WA LCB ${role} file`,
        columns: ['license', 'ubi', 'designatedsignee', 'dayphone', 'tradename', 'streetaddress', 'roomnumber', 'city', 'state',
          'zipcode', ...PRIVILEGES, 'applicants', 'renewaldate'],
      })) {
        const number = row.license.replace(/\s/g, '');
        if (!number) continue;
        const renews = n.isoDate(row.renewaldate);
        // The UBI here carries the 9-digit business number and a 7-digit location suffix.
        const ubi = row.ubi.replace(/\D/g, '').slice(0, 9) || null;
        const people = [{ name: row.designatedsignee, role: 'signee' }];
        for (const name of String(row.applicants || '').split(/;|\n/)) people.push({ name, role: 'applicant' });
        const more = await ctx.put({
          source_id: `${role}:${number}`,
          kind: 'liquor_licence',
          name: row.tradename,
          // A place whose licence ran out since the list was made makes no pin on the map (federalLists.js: `permit`).
          permit: role === 'liquor' && renews && renews >= ctx.today ? { types: PRIVILEGES.map((column) => row[column]) } : null,
          address: row.streetaddress,
          address2: row.roomnumber,
          city: row.city,
          state: row.state,
          zipcode: row.zipcode,
          phone: row.dayphone,
          // A renewal notice is not a standing: the list can be months old (the liquor list was last updated
          // 2026-04-04), so neither "active" nor an end date is claimed, and no trust line is drawn from it.
          status: 'RENEWAL NOTICED',
          identifiers: { licence: number, ubi },
          facts: {
            trade: n.compact({
              kind: role,
              number,
              renewal_date: renews,
              privileges: PRIVILEGES.map((column) => n.clean(row[column])).filter(Boolean),
            }),
          },
          private_people: people,
        });
        if (!more) break;
        kept += 1;
      }
      if (ctx.full) break;
    }
    ctx.rowsRead = kept;
  },
};

module.exports = { wa_doh_health: waDohHealth, wa_del_childcare: waDelChildcare, wa_lcb_liquor: waLcbLiquor };
