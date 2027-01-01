'use strict';

/**
 * Washington L&I contractor licences: four whole files joined by licence number.
 *   general     one row per licence (161,470 on 2026-12-02, every status) → the record
 *   principals  owner and principal names → private_people only (RCW 42.56.070(8))
 *   bond        every bond ever filed per licence → facts.bond: the one in force, else the latest
 *   insurance   every policy per licence → facts.insurance: the one in force, else the latest
 * The three side files are staged in temporary tables and folded in with SQL, so no file is held in memory.
 * A licence of business type "I" (Individual) is held in a person's own name: is_individual.
 */

const config = require('../../../config/publicRecordSources');

const SOURCE = 'wa_lni_contractor';
const files = config.SOURCES[SOURCE].files;

const titleCase = (text) => (text ? text.toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase()) : null);

/** The SQL that picks one bond or policy per licence: in force first (not cancelled, not ended), then the newest. */
const pickCurrent = (table, today) => `
  SELECT DISTINCT ON (licence) licence, jsonb_strip_nulls(jsonb_build_object(
      'company', company,
      'amount_cents', amount_cents,
      'status', CASE
        WHEN cancelled IS NOT NULL AND cancelled <= DATE '${today}' THEN 'cancelled'
        WHEN impaired IS NOT NULL THEN 'impaired'
        WHEN expires IS NOT NULL AND expires < DATE '${today}' THEN 'expired'
        ELSE 'current' END,
      'effective', effective,
      'expires', expires,
      'cancelled', cancelled,
      'impaired', impaired)) AS fact
    FROM pg_temp.${table}
   ORDER BY licence,
            (cancelled IS NULL OR cancelled > DATE '${today}') AND impaired IS NULL
              AND (expires IS NULL OR expires >= DATE '${today}') DESC,
            effective DESC NULLS LAST, expires DESC NULLS FIRST`;

function bondStatus(row, today) {
  if (row.cancelled && row.cancelled <= today) return 'cancelled';
  if (row.impaired) return 'impaired';
  if (row.expires && row.expires < today) return 'expired';
  return 'current';
}

function betterSideFact(a, b, today) {
  const inForce = (x) => (!x.cancelled || x.cancelled > today) && !x.impaired && (!x.expires || x.expires >= today);
  const ia = inForce(a) ? 1 : 0;
  const ib = inForce(b) ? 1 : 0;
  if (ia !== ib) return ia > ib;
  const ea = a.effective || '';
  const eb = b.effective || '';
  if (ea !== eb) return ea > eb;
  const xa = a.expires || '9999-99-99';
  const xb = b.expires || '9999-99-99';
  return xa > xb;
}

module.exports = {
  key: SOURCE,

  files: (_scope, { skipPrincipals = false } = {}) => Object.entries(files)
    .filter(([role]) => !(skipPrincipals && role === 'principals'))
    .map(([role, file]) => ({ role, name: `${role}.csv`, url: file.url })),

  async stage(ctx) {
    const { normalize: n } = ctx;
    const parseBond = (row) => ({
      company: n.clean(row.bondfirmname),
      amount_cents: n.cents(row.bondamt),
      effective: n.isoDate(row.bondeffectivedate),
      // "Until Canceled" reads as no end date.
      expires: n.isoDate(row.bondexpirationdate),
      cancelled: n.isoDate(row.bondcanceldate),
      impaired: row.bondimpaired === 'Y' ? (n.isoDate(row.bondimpaireddate) || ctx.today) : null,
    });
    const parseInsurance = (row) => ({
      company: n.clean(row.insurancecompany),
      amount_cents: n.cents(row.insuranceamt),
      effective: n.isoDate(row.effectivedate),
      expires: n.isoDate(row.expirationdate),
      cancelled: n.isoDate(row.canceldate),
      impaired: null,
    });

    // Non-Postgres path (e.g. monthly catalog build): fold bond/insurance in memory, skip principals (never stored in catalog).
    let bondsByLicence = null;
    let insByLicence = null;
    if (!ctx.table) {
      const readSideMap = async (role, columns, parse) => {
        const file = ctx.file(role);
        if (!file) return new Map();
        const best = new Map();
        for await (const row of ctx.csvRows(file, { label: `WA L&I ${role} file`, columns })) {
          if (!row.contractorlicensenumber) continue;
          const licence = row.contractorlicensenumber.toUpperCase();
          const item = parse(row);
          const prev = best.get(licence);
          if (!prev || betterSideFact(item, prev, ctx.today)) best.set(licence, item);
        }
        const out = new Map();
        for (const [licence, item] of best) {
          out.set(licence, n.compact({
            company: item.company,
            amount_cents: item.amount_cents,
            status: bondStatus(item, ctx.today),
            effective: item.effective,
            expires: item.expires,
            cancelled: item.cancelled,
            impaired: item.impaired,
          }));
        }
        return out;
      };
      bondsByLicence = await readSideMap('bond',
        ['contractorlicensenumber', 'bondfirmname', 'bondamt', 'bondeffectivedate', 'bondexpirationdate', 'bondcanceldate', 'bondimpaired', 'bondimpaireddate'],
        parseBond);
      insByLicence = await readSideMap('insurance',
        ['contractorlicensenumber', 'insurancecompany', 'insuranceamt', 'effectivedate', 'expirationdate', 'canceldate'],
        parseInsurance);
    }

    let read = 0;
    for await (const row of ctx.csvRows(ctx.file('general'), {
      label: 'WA L&I general file',
      columns: ['businessname', 'contractorlicensenumber', 'contractorlicensetypecodedesc', 'address1', 'address2', 'city',
        'state', 'zip', 'phonenumber', 'licenseeffectivedate', 'licenseexpirationdate', 'businesstypecode', 'specialtycode1desc',
        'specialtycode2desc', 'ubi', 'primaryprincipalname', 'contractorlicensestatus', 'contractorlicensesuspenddate'],
    })) {
      const licence = row.contractorlicensenumber.toUpperCase();
      if (!licence) continue;
      read += 1;
      const status = n.clean(row.contractorlicensestatus);
      const suspended = n.isoDate(row.contractorlicensesuspenddate);
      const since = n.isoDate(row.licenseeffectivedate);
      const expires = n.isoDate(row.licenseexpirationdate);
      const ubi = row.ubi.replace(/\D/g, '') || null;
      const facts = {
        licence: n.compact({
          number: licence,
          type: titleCase(row.contractorlicensetypecodedesc),
          specialties: [row.specialtycode1desc, row.specialtycode2desc].map(n.clean).filter(Boolean),
          status,
          since,
          expires,
          suspended: status === 'SUSPENDED' && suspended ? { from: suspended } : null,
        }),
      };
      if (bondsByLicence && bondsByLicence.has(licence)) facts.bond = bondsByLicence.get(licence);
      if (insByLicence && insByLicence.has(licence)) facts.insurance = insByLicence.get(licence);
      const kept = await ctx.put({
        source_id: licence,
        kind: 'contractor_licence',
        name: row.businessname,
        address: row.address1,
        address2: row.address2,
        city: row.city,
        state: row.state,
        zipcode: row.zip,
        phone: row.phonenumber,
        status,
        status_at: status === 'SUSPENDED' ? suspended : null,
        valid_from: since,
        valid_until: expires,
        is_individual: row.businesstypecode === 'I',
        identifiers: { licence, ubi },
        facts,
        private_people: [{ name: row.primaryprincipalname, role: 'principal' }],
      });
      if (!kept) break;
    }
    if (ctx.flush) await ctx.flush();
    ctx.rowsRead = read;
    if (!ctx.table) return;

    // Principals: names only, the ones still in office.
    const principals = await ctx.table('wa_principals', 'licence text, name text, ended date');
    for await (const row of ctx.csvRows(ctx.file('principals'), {
      label: 'WA L&I principals file', columns: ['contractorlicensenumber', 'principalname', 'enddate'],
    })) {
      if (!row.contractorlicensenumber || !row.principalname) continue;
      await principals.add({ licence: row.contractorlicensenumber.toUpperCase(), name: n.clean(row.principalname), ended: n.isoDate(row.enddate) });
    }
    await principals.flush();
    await ctx.query(`
      UPDATE pg_temp.pbr_stage s SET private_people = p.people
        FROM (SELECT licence, jsonb_agg(jsonb_build_object('name', name, 'role', 'principal') ORDER BY name) AS people
                FROM (SELECT staged.source_id AS licence, e->>'name' AS name
                        FROM pg_temp.pbr_stage staged, jsonb_array_elements(staged.private_people) e
                      UNION
                      SELECT w.licence, w.name FROM pg_temp.wa_principals w
                       WHERE w.ended IS NULL OR w.ended > DATE '${ctx.today}') names
               WHERE name IS NOT NULL
               GROUP BY licence) p
       WHERE s.source_id = p.licence`);

    // Bonds and insurance: one fact per licence.
    const sideFile = async (role, table, columns, toRow) => {
      const writer = await ctx.table(table, 'licence text, company text, amount_cents bigint, effective date, expires date, cancelled date, impaired date');
      for await (const row of ctx.csvRows(ctx.file(role), { label: `WA L&I ${role} file`, columns })) {
        if (!row.contractorlicensenumber) continue;
        await writer.add({ licence: row.contractorlicensenumber.toUpperCase(), ...toRow(row) });
      }
      await writer.flush();
      await ctx.query(`
        UPDATE pg_temp.pbr_stage s SET facts = s.facts || jsonb_build_object('${role}', b.fact)
          FROM (${pickCurrent(table, ctx.today)}) b
         WHERE s.source_id = b.licence`);
    };
    await sideFile('bond', 'wa_bond',
      ['contractorlicensenumber', 'bondfirmname', 'bondamt', 'bondeffectivedate', 'bondexpirationdate', 'bondcanceldate', 'bondimpaired', 'bondimpaireddate'],
      parseBond);
    await sideFile('insurance', 'wa_insurance',
      ['contractorlicensenumber', 'insurancecompany', 'insuranceamt', 'effectivedate', 'expirationdate', 'canceldate'],
      parseInsurance);
  },
};
