'use strict';

/**
 * A comma-separated file, row by row, holding one row at a time: quoted fields may hold commas, doubled quotes and line
 * breaks. Column names are folded (lowercase letters and digits only: "ContractorLicenseNumber", "contractor_license_number"
 * and "Contractor License Number" all read as "contractorlicensenumber"), so a portal renaming its header style doesn't
 * break a reader. A column a reader needs that the file lacks stops the read: the source changed.
 *
 * A file that ends inside a quoted field was cut short; the read then throws, so the load is quarantined.
 */

const fs = require('node:fs');

const foldColumn = (name) => String(name || '').replace(/^﻿/, '').toLowerCase().replace(/[^a-z0-9]/g, '');

class TruncatedFileError extends Error {}

async function* records(stream) {
  let row = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  let previous = '';
  for await (const chunk of stream) {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      const before = previous;
      previous = char;
      if (quoted) {
        if (char === '"') {
          field += text.slice(start, i);
          start = i + 1;
          quoted = false;
          afterQuote = true;
        }
        continue;
      }
      if (char === '"') {
        // A doubled quote inside a quoted field is one quote.
        field += text.slice(start, i) + (afterQuote ? '"' : '');
        start = i + 1;
        quoted = true;
        afterQuote = false;
        continue;
      }
      afterQuote = false;
      if (char === ',') {
        field += text.slice(start, i);
        row.push(field);
        field = '';
        start = i + 1;
      } else if (char === '\n' || char === '\r') {
        field += text.slice(start, i);
        start = i + 1;
        // A line ends in a line feed, a carriage return, or both.
        if (!(char === '\n' && before === '\r')) {
          row.push(field);
          field = '';
          yield row;
          row = [];
        }
      }
    }
    field += text.slice(start);
  }
  if (quoted) throw new TruncatedFileError('The file ends inside a quoted field');
  if (field !== '' || row.length) {
    row.push(field);
    yield row;
  }
}

/** One line of a file whose rows never hold a line break. A quote ends its field only before a comma or the line's end. */
function lineFields(line) {
  const out = [];
  let at = 0;
  while (at <= line.length) {
    if (line[at] !== '"') {
      const comma = line.indexOf(',', at);
      const end = comma < 0 ? line.length : comma;
      out.push(line.slice(at, end));
      at = end + 1;
      continue;
    }
    let field = '';
    at += 1;
    while (at < line.length && !(line[at] === '"' && (at + 1 === line.length || line[at + 1] === ','))) {
      field += line[at];
      at += line[at] === '"' && line[at + 1] === '"' ? 2 : 1;
    }
    out.push(field);
    at += 2;
  }
  return out;
}

/**
 * The rows of a file written one row to a line, by a publisher that doesn't double the quotes inside a field (Florida's
 * DBPR: `"VENKAT "REDDY KANDALA"`). Read as `records`, one such quote joins every row after it, or fails the file.
 */
async function* lineRecords(stream) {
  // Not node:readline: it stops with "readline was closed" when its input ends while the reader is still busy.
  let rest = '';
  for await (const chunk of stream) {
    const lines = (rest + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'))).split('\n');
    rest = lines.pop();
    for (const line of lines) if (line.trim()) yield lineFields(line.replace(/\r$/, ''));
  }
  if (rest.trim()) yield lineFields(rest.replace(/\r$/, ''));
}

/**
 * Rows of a CSV file as objects keyed by folded column name, holding only `columns` (folded names). `optional` columns
 * may be missing (they read as ''). Throws when a needed column is missing.
 * @param {string|import('node:stream').Readable} input  A path or a readable stream
 * @param {{ columns: string[], optional?: string[], label?: string, oneRowPerLine?: boolean }} options
 *   oneRowPerLine: read with `lineRecords`; a line with more or fewer fields than the header is left out
 */
async function* csvRows(input, { columns, optional = [], label = 'file', oneRowPerLine = false }) {
  const stream = typeof input === 'string' ? fs.createReadStream(input, { encoding: 'utf8', highWaterMark: 1 << 20 }) : input;
  let positions = null;
  let width = 0;
  const wanted = [...columns, ...optional];
  for await (const fields of (oneRowPerLine ? lineRecords(stream) : records(stream))) {
    if (!positions) {
      const header = fields.map(foldColumn);
      width = header.length;
      positions = wanted.map((column) => header.indexOf(column));
      const missing = columns.filter((_, i) => positions[i] < 0);
      if (missing.length) throw new Error(`The ${label} no longer has ${missing.join(', ')}`);
      continue;
    }
    // A blank line is not a row.
    if (fields.length === 1 && fields[0] === '') continue;
    if (oneRowPerLine && fields.length !== width) continue;
    const row = {};
    for (let i = 0; i < wanted.length; i += 1) {
      const at = positions[i];
      row[wanted[i]] = at >= 0 && at < fields.length ? fields[at].trim() : '';
    }
    yield row;
  }
  if (!positions) throw new TruncatedFileError(`The ${label} is empty`);
}

module.exports = { csvRows, records, lineRecords, foldColumn, TruncatedFileError };
