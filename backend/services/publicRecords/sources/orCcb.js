'use strict';

/**
 * Oregon CCB active licences: one file, where a licence repeats once per extra endorsement or person (56,655 rows,
 * 45,797 licences on 2026-12-02). Each row is staged in a temporary table and the rows of one licence are folded into
 * one record with SQL: every endorsement a specialty, the earliest registration its start, the latest expiry its end,
 * the bond and the policy that run longest. The responsible managing individual's name goes to private_people; a
 * licence whose name is that person's own is individual.
 */

const config = require('../../../config/publicRecordSources');

const SOURCE = 'or_ccb';
const file = config.SOURCES[SOURCE].files.active;

const ROW_COLUMNS = `
  licence text, row_no int, name text, name_folded text, address text, city text, state text, zipcode text,
  address_hash varchar(64), phone_e164 text, endorsement text, since date, expires date, is_individual boolean,
  bond jsonb, bond_expires date, insurance jsonb, insurance_expires date, person text`;

module.exports = {
  key: SOURCE,

  files: () => [{ role: 'active', name: 'active.csv', url: file.url }],

  async stage(ctx) {
    const { normalize: n } = ctx;
    const rows = await ctx.table('or_rows', ROW_COLUMNS);
    const licences = new Set();
    let read = 0;
    for await (const row of ctx.csvRows(ctx.file('active'), {
      label: 'Oregon CCB file',
      columns: ['licensenumber', 'licensetype', 'licexpdate', 'origregisdate', 'bondcompany', 'bondamount', 'bondexpdate',
        'inscompany', 'insamount', 'insexpdate', 'fullname', 'address', 'city', 'state', 'zipcode', 'phonenumber', 'rminame',
        'endorsementtext'],
    })) {
      const licence = row.licensenumber.toUpperCase();
      if (!licence) continue;
      // --limit counts licences, as every other source counts records.
      if (!licences.has(licence)) {
        if (ctx.limit && licences.size >= ctx.limit) break;
        licences.add(licence);
      }
      read += 1;
      const record = ctx.makeRecord({ source_id: licence, kind: 'contractor_licence', name: row.fullname, address: row.address, city: row.city, state: row.state, zipcode: row.zipcode, phone: row.phonenumber });
      const bondExpires = n.isoDate(row.bondexpdate);
      const insuranceExpires = n.isoDate(row.insexpdate);
      const fact = (company, amount, expires) => (company || amount
        ? n.compact({ company: n.clean(company), amount_cents: n.cents(amount), status: expires && expires < ctx.today ? 'expired' : 'current', expires })
        : null);
      await rows.add({
        licence,
        row_no: read,
        name: record.name,
        name_folded: record.name_folded,
        address: record.address,
        city: record.city,
        state: record.state,
        zipcode: record.zipcode,
        address_hash: record.address_hash,
        phone_e164: record.phone_e164,
        endorsement: n.clean(row.endorsementtext) || n.clean(row.licensetype),
        since: n.isoDate(row.origregisdate),
        expires: n.isoDate(row.licexpdate),
        is_individual: Boolean(row.rminame) && n.nameFolded(row.rminame) === record.name_folded,
        bond: fact(row.bondcompany, row.bondamount, bondExpires),
        bond_expires: bondExpires,
        insurance: fact(row.inscompany, row.insamount, insuranceExpires),
        insurance_expires: insuranceExpires,
        person: n.clean(row.rminame),
      });
    }
    await rows.flush();
    ctx.rowsRead = licences.size;

    // One record per licence. Every contractor licence is home-like (a service-area trade; normalize.homeLike).
    await ctx.query(`
      INSERT INTO pg_temp.pbr_stage (source_id, kind, name, name_folded, address, city, state, zipcode, address_hash,
        phone_e164, status, valid_from, valid_until, is_individual, is_home_like, identifiers, facts, private_people)
      SELECT licence, 'contractor_licence',
             (array_agg(name ORDER BY row_no))[1], (array_agg(name_folded ORDER BY row_no))[1],
             (array_agg(address ORDER BY row_no))[1], (array_agg(city ORDER BY row_no))[1],
             (array_agg(state ORDER BY row_no))[1], (array_agg(zipcode ORDER BY row_no))[1],
             (array_agg(address_hash ORDER BY row_no))[1], (array_agg(phone_e164 ORDER BY row_no))[1],
             'ACTIVE', min(since), max(expires), bool_or(is_individual), true,
             jsonb_build_object('licence', licence),
             jsonb_strip_nulls(jsonb_build_object(
               'licence', jsonb_strip_nulls(jsonb_build_object(
                 'number', licence,
                 'type', (array_agg(endorsement ORDER BY row_no))[1],
                 'specialties', to_jsonb(array_agg(DISTINCT endorsement) FILTER (WHERE endorsement IS NOT NULL)),
                 'status', 'ACTIVE',
                 'since', min(since),
                 'expires', max(expires))),
               'bond', (array_agg(bond ORDER BY bond_expires DESC NULLS LAST) FILTER (WHERE bond IS NOT NULL))[1],
               'insurance', (array_agg(insurance ORDER BY insurance_expires DESC NULLS LAST) FILTER (WHERE insurance IS NOT NULL))[1])),
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('name', person, 'role', 'responsible_individual'))
               FILTER (WHERE person IS NOT NULL), '[]'::jsonb)
        FROM pg_temp.or_rows
       GROUP BY licence
      ON CONFLICT (source_id) DO NOTHING`);
  },
};
