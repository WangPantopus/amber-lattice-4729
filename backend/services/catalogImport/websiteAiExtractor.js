'use strict';

/**
 * Lane 1 when the site declares fewer than three items: Claude reads the text of the pages the crawl kept (and of the
 * PDF menus they link), at most 45 KB, fenced as data, a few thousand characters a call side by side.
 */

const { fence, readParts } = require('./aiReading');
const { pdfBlock } = require('../ai/photos');

const MAX_TEXT = 45_000;
const PART_CHARS = 9000;

/** Lines several pages repeat (a header, a banner) are read once. */
function pageTexts(pages) {
  const seen = new Set();
  const out = [];
  for (const page of pages) {
    const lines = page.content.text.split('\n').filter((line) => {
      if (line.startsWith('## ') || line.length < 4 || /\$?\d+(?:\.\d{2})?$/.test(line)) return true;
      if (seen.has(line)) return false;
      seen.add(line);
      return true;
    });
    const text = lines.join('\n');
    if (text.replace(/\[image[^\]]*\]/g, '').trim().length < 40) continue;
    out.push({ path: new URL(page.url).pathname, title: page.title || '', text, images: page.content.images });
  }
  return out;
}

// "Add grilled chicken", "Substitute gluten free bun": it belongs with the dish above it.
const ADD_ON = /^(?:## )?[\W\d]*(?:hh )?(?:add|sub|substitute|swap|upgrade|extra|make it|with)\b/i;

/**
 * A page cut into calls of a few thousand characters, where a reader would put the page down: at a new section, else
 * before a new thing, never between a dish and its add-ons. A part that starts inside a section starts with its heading.
 */
function cutText(text) {
  // A menu drawn without line breaks comes as one endless line: taken in pieces, at a space, rather than cut short.
  const lines = text.split('\n').flatMap((line) => (line.length > 2000 ? line.match(/[^]{1,1900}(?:\s|$)|[^]{1,1900}/g) : line));
  const heading = (i) => lines[i]?.startsWith('## ');
  // A heading with another right under it names a section; one with a price or words under it can be the thing itself.
  const section = (i) => heading(i) && heading(i + 1) && !ADD_ON.test(lines[i + 1]);
  const rank = (i) => (ADD_ON.test(lines[i]) ? 0 : section(i) ? 3 : heading(i) ? 2 : 1);
  const parts = [];
  let under = null;
  for (let start = 0; start < lines.length;) {
    let end = start;
    let size = 0;
    let cut = null;
    while (end < lines.length && (end === start || size + lines[end].length < PART_CHARS)) {
      if (end > start && size > PART_CHARS * 0.6 && (!cut || rank(end) >= cut.rank)) cut = { at: end, rank: rank(end) };
      size += lines[end].length + 1;
      end += 1;
    }
    if (end < lines.length && cut && rank(end) < cut.rank) end = cut.at;
    const part = lines.slice(start, end).join('\n');
    if (part.trim()) parts.push(under && !section(start) ? `${under}\n${part}` : part);
    for (let i = start; i < end; i += 1) if (section(i)) under = lines[i];
    start = end;
  }
  return parts;
}

const block = (text) => ({ type: 'text', text });

/**
 * @param {{ pages: object[], menus: { pages: string[][] }[], scans: Buffer[], userId: string, signal: AbortSignal }} p
 * @returns {Promise<{ lines: object[], tokens: number, partial: boolean, failure: string|null }|null>}  null: no text to
 *   read. `scans` is emptied: a PDF's bytes aren't held beside the request made of them.
 */
async function readPagesWithAi({ pages, menus, scans, userId, signal }) {
  const sources = [
    ...menus.map((menu, i) => ({ path: `/menu-${i + 1}.pdf`, title: 'PDF', text: menu.pages.map((lines) => lines.join('\n')).join('\n\n'), images: [] })),
    ...pageTexts(pages),
  ];
  const parts = [];
  let left = MAX_TEXT;
  for (const source of sources) {
    for (const text of cutText(source.text)) {
      if (left <= 0) break;
      const kept = text.slice(0, left);
      left -= kept.length;
      const { path, title, images } = source;
      // Short pages share a call.
      const last = parts[parts.length - 1];
      const page = `<page path="${fence(path).replace(/"/g, '')}">\n${fence(title).slice(0, 200)}\n${fence(kept)}\n</page>`;
      if (last && !last.images.length && !images.length && last.text.length + page.length <= PART_CHARS) last.text += `\n${page}`;
      else parts.push({ text: page, images });
    }
  }
  const calls = parts.map(({ text, images }) => ({ content: [block(`<website_pages>\n${text}\n</website_pages>`)], source: text, images }));
  // A menu that is a picture of a page is read as one.
  for (const bytes of scans.splice(0).slice(0, 1)) calls.push({ content: [pdfBlock(bytes), block('Read this menu or price list.')] });
  return calls.length ? readParts(calls, { userId, signal }) : null;
}

module.exports = { readPagesWithAi, cutText };
