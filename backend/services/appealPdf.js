'use strict';

/**
 * The paper both kinds of appeal packet are drawn on (services/appealPacket.js and services/appealWorksheet.js): one letter-size
 * document with their headings, tables and page numbers. It holds no words of its own but "Pantopus" and "Page 1 of 5".
 */

const PDFDocument = require('pdfkit');

const INK = '#111827';
const MUTED = '#4B5563';
const FAINT = '#6B7280';
const BRAND = '#0B5C8A';
const RULE = '#D1D5DB';
const SHADE = '#E8EDF3';
const PAGE = { size: 'LETTER', margin: 60 };
const ROW_HEIGHT = 22;

/**
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.subject
 * @param {string} options.footer  At the foot of every page
 * @returns {object}  The document, and the pens to write on it; `finish()` resolves to the file
 */
function paper({ title, subject, footer }) {
  const doc = new PDFDocument({ ...PAGE, bufferPages: true, info: { Title: title, Author: 'Pantopus', Subject: subject } });
  // A page that is handed on to a board has words of its own at its foot: page index to words.
  const footers = new Map();
  const file = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  const newPage = () => { doc.addPage(); doc.y = doc.page.margins.top - 14; };
  const heading = (words) => {
    if (doc.y > doc.page.height - 190) doc.addPage();
    doc.moveDown(1.1);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text(words, left, doc.y, { width });
    doc.moveDown(0.35);
  };
  const para = (words, { color = INK, size = 10.5 } = {}) => {
    doc.font('Helvetica').fontSize(size).fillColor(color).text(words, left, doc.y, { width, lineGap: 2.5 });
    doc.moveDown(0.5);
  };
  const table = (rows) => {
    for (const [label, value] of rows) {
      const top = doc.y;
      doc.font('Helvetica').fontSize(10.5).fillColor(MUTED).text(label, left, top, { width: width * 0.58 });
      const after = doc.y;
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(value, left + width * 0.6, top, { width: width * 0.4, align: 'right' });
      doc.y = Math.max(after, doc.y) + 4;
      doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.5).strokeColor(RULE).stroke();
      doc.y += 5;
    }
    doc.moveDown(0.3);
  };
  /** A heading, its words (`words` points high) and a whole grid of `rows` stay together: on a new page when this one hasn't the room. */
  const together = (rows, words) => { if (doc.y > doc.page.height - 60 - (rows + 1) * ROW_HEIGHT - words) newPage(); };
  const grid = (columns, lines) => {
    const cell = width / columns.length;
    const top = doc.y + 4;
    columns.forEach((name, index) => {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text(name, left + index * cell + 4, top + 7, { width: cell - 8, lineBreak: false });
    });
    lines.forEach((line, row) => {
      line.forEach((value, index) => {
        doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(value, left + index * cell + 4, top + (row + 1) * ROW_HEIGHT + 6, { width: cell - 8, lineBreak: false });
      });
    });
    for (let row = 0; row <= lines.length + 1; row += 1) {
      doc.moveTo(left, top + row * ROW_HEIGHT).lineTo(left + width, top + row * ROW_HEIGHT).lineWidth(0.6).strokeColor(RULE).stroke();
    }
    for (let column = 0; column <= columns.length; column += 1) {
      doc.moveTo(left + column * cell, top).lineTo(left + column * cell, top + (lines.length + 1) * ROW_HEIGHT).lineWidth(0.6).strokeColor(RULE).stroke();
    }
    doc.y = top + (lines.length + 1) * ROW_HEIGHT + 12;
  };
  /** Rows of cells whose words wrap, in columns of the shares given; a row never breaks across pages. The first row is the heading. */
  const lines = (shares, rows, { size = 9.5 } = {}) => {
    const at = shares.map((_, index) => left + width * shares.slice(0, index).reduce((sum, share) => sum + share, 0));
    rows.forEach((row, index) => {
      const font = (column) => doc.font(index === 0 || (column === 0 && shares.length === 2) ? 'Helvetica-Bold' : 'Helvetica').fontSize(index === 0 ? 8.5 : size);
      const high = Math.max(...row.map((words, column) => font(column).heightOfString(words || ' ', { width: width * shares[column] - 10, lineGap: 1.5 }))) + 9;
      if (doc.y + high > doc.page.height - 62) newPage();
      const top = doc.y;
      row.forEach((words, column) => {
        font(column).fillColor(index === 0 ? MUTED : INK).text(words || '', at[column] + 5, top + 5, { width: width * shares[column] - 10, lineGap: 1.5 });
      });
      doc.moveTo(left, top + high).lineTo(left + width, top + high).lineWidth(0.6).strokeColor(RULE).stroke();
      doc.y = top + high;
    });
    doc.y += 8;
  };
  /** Words set apart in a box, to be copied. */
  const box = (words, { size = 10 } = {}) => {
    doc.font('Helvetica').fontSize(size);
    const high = doc.heightOfString(words, { width: width - 24, lineGap: 2.5 }) + 20;
    if (doc.y + high > doc.page.height - 60) newPage();
    const top = doc.y;
    doc.roundedRect(left, top, width, high, 5).lineWidth(0.8).strokeColor(RULE).stroke();
    doc.fillColor(INK).text(words, left + 12, top + 10, { width: width - 24, lineGap: 2.5 });
    doc.y = top + high + 9;
  };
  const numbered = (steps) => steps.forEach((step, index) => {
    doc.font('Helvetica').fontSize(10.5);
    if (doc.y + doc.heightOfString(step, { width: width - 18, lineGap: 2.5 }) > doc.page.height - 60) newPage();
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(`${index + 1}.`, left, doc.y, { width: 16, continued: false });
    doc.moveUp();
    doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(step, left + 18, doc.y, { width: width - 18, lineGap: 2.5 });
    doc.moveDown(0.35);
  });
  const official = (words, { name, url }) => {
    doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(words ? `${words}: ${name}` : name, left, doc.y, { width });
    doc.font('Helvetica').fontSize(10.5).fillColor(BRAND).text(url, left, doc.y + 1, { width, link: url, underline: true });
    doc.moveDown(0.5);
  };
  /** The top of the first page: what it is, when, and whose home. */
  const cover = ({ prepared, address }) => {
    doc.font('Helvetica-Bold').fontSize(16).fillColor(BRAND).text('Pantopus', left, 56);
    doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text(title, left, 84, { width });
    doc.font('Helvetica').fontSize(10.5).fillColor(MUTED).text(`Prepared ${prepared} for the owner of`, left, doc.y + 6, { width });
    doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(address, left, doc.y + 2, { width });
    doc.moveDown(0.8);
  };
  const finish = () => {
    const pages = doc.bufferedPageRange();
    for (let index = 0; index < pages.count; index += 1) {
      doc.switchToPage(pages.start + index);
      // Below the bottom margin, so the footer never starts a page of its own.
      const bottom = doc.page.height - 44;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor(FAINT)
        .text(footers.get(index) || footer, left, bottom, { width: width - 60, lineBreak: false })
        .text(`Page ${index + 1} of ${pages.count}`, left, bottom, { width, align: 'right', lineBreak: false });
    }
    doc.end();
    return file;
  };
  /** The words at the foot of the page being written, in place of the usual ones. */
  const footHere = (words) => { const { start, count } = doc.bufferedPageRange(); footers.set(start + count - 1, words); };
  return { doc, left, width, footHere, newPage, heading, para, table, together, grid, lines, box, numbered, official, cover, finish };
}

module.exports = { paper, INK, MUTED, FAINT, BRAND, RULE, SHADE };
