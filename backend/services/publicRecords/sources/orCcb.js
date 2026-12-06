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
    const rows = ctx.table ? await ctx.table('or_rows', ROW_COLUMNS) : null;
    const folded = rows ? null : new Map();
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
      const endorsement = n.clean(row.endorsementtext) || n.clean(row.licensetype);
      const since = n.isoDate(row.origregisdate);
      const expires = n.isoDate(row.licexpdate);
      const isIndividual = Boolean(row.rminame) && n.nameFolded(row.rminame) === record.name_folded;
      const bond = fact(row.bondcompany, row.bondamount, bondExpires);
      const insurance = fact(row.inscompany, row.insamount, insuranceExpires);
      const person = n.clean(row.rminame);
      if (rows) {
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
          endorsement,
          since,
          expires,
          is_individual: isIndividual,
          bond,
          bond_expires: bondExpires,
          insurance,
          insurance_expires: insuranceExpires,
          person,
        });
      } else {
        const cur = folded.get(licence);
        if (!cur) {
          folded.set(licence, {
            licence,
            name: record.name,
            address: record.address,
            city: record.city,
            state: record.state,
            zipcode: record.zipcode,
            phone: record.phone_e164,
            type: endorsement,
            specialties: endorsement ? new Set([endorsement]) : new Set(),
            since,
            expires,
            is_individual: isIndividual,
            bond,
            bond_expires: bondExpires,
            insurance,
            insurance_expires: insuranceExpires,
          });
        } else {
          if (endorsement) cur.specialties.add(endorsement);
          if (since && (!cur.since || since < cur.since)) cur.since = since;
          if (expires && (!cur.expires || expires > cur.expires)) cur.expires = expires;
          if (isIndividual) cur.is_individual = true;
          if (bond && (!cur.bond || (bondExpires || '') > (cur.bond_expires || ''))) {
            cur.bond = bond;
            cur.bond_expires = bondExpires;
          }
          if (insurance && (!cur.insurance || (insuranceExpires || '') > (cur.insurance_expires || ''))) {
            cur.insurance = insurance;
            cur.insurance_expires = insuranceExpires;
          }
        }
      }
    }
    ctx.rowsRead = licences.size;
    if (!rows) {
      for (const item of folded.values()) {
        const specs = [...item.specialties];
        const kept = await ctx.put({
          source_id: item.licence,
          kind: 'contractor_licence',
          name: item.name,
          address: item.address,
          city: item.city,
          state: item.state,
          zipcode: item.zipcode,
          phone: item.phone,
          status: 'ACTIVE',
          valid_from: item.since,
          valid_until: item.expires,
          is_individual: item.is_individual,
          is_home_like: true,
          identifiers: { licence: item.licence },
          facts: n.compact({
            licence: n.compact({
              number: item.licence,
              type: item.type,
              specialties: specs,
              status: 'ACTIVE',
              since: item.since,
              expires: item.expires,
            }),
            bond: item.bond,
            insurance: item.insurance,
          }),
          private_people: [],
        });
        if (!kept) break;
      }
      return;
    }
    await rows.flush();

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
