'use strict';

/**
 * A receipt, invoice or quote as a PDF (Phase A, PA-06), drawn with pdfkit from receiptData's document: one US-letter
 * page, more only when there are many lines, and a page of its own for each credit memo of a visit. Made when asked for and never kept.
 */

const PDFDocument = require('pdfkit');

const INK = '#111827';
const MUTED = '#6b7280';
const RULE = '#e5e7eb';
const BRAND = '#0284C7';
const STATE = { paid: ['PAID', '#047857'], partly_refunded: ['PARTLY REFUNDED', '#b45309'], refunded: ['REFUNDED', '#b45309'], due: ['NOT PAID YET', '#b45309'],
  cancelled: ['CANCELLED', '#6b7280'] };
const LEFT = 56;
const WIDTH = 612 - LEFT * 2;
const BOTTOM = 792 - 96;

/** The built-in fonts know Western letters only: an accent stays, what they can't draw (an emoji, another script) is "?". */
function plain(text) {
  return [...String(text ?? '').normalize('NFC').replace(/[\r\n\t  ]+/g, ' ').replace(/−/g, '-')]
    .map((c) => (/[\x20-\x7e¡-ÿ–—‘’“”•…€]/.test(c) ? c : '?')).join('').replace(/\?{2,}/g, '?').trim();
}

/** "Pantopus receipt - Sparkle Cleaning - 3FA94C12.pdf", letters a file name and a header can carry. */
function fileName(doc) {
  const name = plain(doc.seller.name).normalize('NFKD').replace(/[^A-Za-z0-9 .-]/g, '').trim().slice(0, 60) || 'business';
  return `Pantopus ${doc.document.toLowerCase()} - ${name} - ${doc.reference}.pdf`;
}

function draw(pdf, doc) {
  const font = (bold, size, color = INK) => pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const rule = (gap = 12) => {
    pdf.moveTo(LEFT, pdf.y + gap).lineTo(LEFT + WIDTH, pdf.y + gap).lineWidth(0.75).strokeColor(RULE).stroke();
    pdf.y += gap * 2;
  };
  /** A label on the left, its value on the right, on one page. */
  const row = (label, value, { bold = false, size = 10.5, color = INK } = {}) => {
    font(bold, size, color);
    const height = pdf.heightOfString(plain(label), { width: WIDTH * 0.7 });
    if (pdf.y + height > BOTTOM) pdf.addPage();
    const top = pdf.y;
    pdf.text(plain(label), LEFT, top, { width: WIDTH * 0.7 });
    pdf.text(plain(value), LEFT + WIDTH * 0.72, top, { width: WIDTH * 0.28, align: 'right', lineBreak: false });
    pdf.y = top + height + 6;
  };

  font(true, 13, BRAND).text('Pantopus', LEFT, 56);
  font(true, 22).text(doc.document, LEFT, 78);
  const [word, color] = STATE[doc.state] || [doc.state_text ? doc.state_text.toUpperCase() : null, MUTED];
  if (word) font(true, 10.5, color).text(plain(word), LEFT, 86, { width: WIDTH, align: 'right' });
  pdf.y = 116;

  font(true, 13).text(plain(doc.seller.name), LEFT, pdf.y, { width: WIDTH });
  for (const line of doc.seller.place) font(false, 10, MUTED).text(plain(line), { width: WIDTH });
  rule();

  if (doc.document === 'Quote') font(true, 12).text(plain(doc.title), LEFT, pdf.y, { width: WIDTH }).moveDown(0.5);
  else if (doc.title) row('Part of the job', doc.title);
  if (doc.payer) row(doc.paid ? 'Paid by' : 'For', doc.payer);
  row(doc.date_label, doc.date_text);
  if (doc.due_text) row('Due', doc.due_text);
  if (doc.when_text) row(`When: ${doc.when_text}`, '');
  if (doc.method) row('Paid with', doc.method);
  row('Reference', doc.reference);
  rule(8);

  for (const item of doc.items) row(item.text, item.amount);
  rule(8);
  for (const line of doc.lines) row(line.label, line.text, { bold: line.strong === true, size: line.strong ? 12 : 10.5 });
  if (doc.refunded_text) row(doc.refunded_text.split(':')[0], doc.refunded_text.split(': ')[1], { bold: true, color: '#b45309' });
  if (doc.returned_text) row(doc.returned_text.split(': ')[0], doc.returned_text.split(': ')[1], { bold: true, color: '#b45309' });

  for (const move of doc.visit?.moves || []) row(move.label, move.text, { color: MUTED });
  if (doc.visit?.left.length) {
    rule(8);
    for (const line of doc.visit.left) row(line.label, line.text, { bold: line.strong === true, size: line.strong ? 12 : 10.5 });
  }

  if (doc.note) {
    rule(8);
    if (pdf.y > BOTTOM - 40) pdf.addPage();
    font(false, 10, MUTED).text(plain(doc.note), LEFT, pdf.y, { width: WIDTH, lineGap: 2 });
  }
  const closing = doc.document === 'Receipt' ? `${doc.seller.name} is the seller. Pantopus took the payment for ${doc.seller.name}${doc.visit?.tax_collected ? ' and collected the sales tax' : ''}.`
    : doc.document === 'Invoice' ? `Pay it on Pantopus. ${doc.seller.name} is the seller; no fee is added.`
      : `Prices are ${doc.seller.name}'s.${doc.state === 'sent' ? ' Nothing is charged until you accept the quote on Pantopus.' : ''}`;
  if (pdf.y > BOTTOM - 30) pdf.addPage();
  font(false, 9, MUTED).text(plain(closing), LEFT, pdf.y + 24, { width: WIDTH });

  for (const credit of doc.visit?.credits || []) {
    pdf.addPage();
    font(true, 13, BRAND).text('Pantopus', LEFT, 56);
    font(true, 22, INK).text('Credit memo', LEFT, 78);
    pdf.y = 116;
    font(true, 13).text(plain(doc.seller.name), LEFT, pdf.y, { width: WIDTH });
    for (const line of doc.seller.place) font(false, 10, MUTED).text(plain(line), { width: WIDTH });
    rule();
    if (doc.payer) row('For', doc.payer);
    row('Refunded on', credit.date_text);
    row('Credit memo', credit.number);
    row('For receipt', credit.receipt);
    rule(8);
    for (const line of credit.lines) row(line.label, line.text, { bold: line.strong === true, size: line.strong ? 12 : 10.5 });
    if (credit.away_text) row(credit.away_text, '', { bold: true, color: '#b45309' });
    if (credit.left.length) rule(8);
    for (const line of credit.left) row(line.label, line.text, { bold: line.strong === true });
    if (doc.note) {
      rule(8);
      font(false, 10, MUTED).text(plain(doc.note), LEFT, pdf.y, { width: WIDTH, lineGap: 2 });
    }
    font(false, 9, MUTED).text(plain(`${doc.seller.name} is the seller. Pantopus sent the refund for ${doc.seller.name}.`), LEFT, pdf.y + 24, { width: WIDTH });
  }
}

/** The document as a PDF Buffer. */
function render(doc) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'LETTER', margins: { top: 56, bottom: 48, left: LEFT, right: LEFT },
      info: { Title: `${doc.document} from ${plain(doc.seller.name)}`, Author: 'Pantopus' } });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    draw(pdf, doc);
    pdf.end();
  });
}

module.exports = { render, fileName };
