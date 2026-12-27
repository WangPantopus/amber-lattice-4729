/**
 * Reads one page of a business's website as it streams (htmlparser2), keeping only what the website reader uses:
 * the JSON-LD blocks, the head's meta tags, the canonical and icon links, the page's links (tel:, mailto:, socials,
 * same-site pages), microdata opening hours, and the visible text (for the optional Claude draft). Every part has
 * its own ceiling, so a hostile page can't make it keep much.
 */

const { Parser } = require('htmlparser2');

const MAX_JSONLD_CHARS = 600 * 1024;
const MAX_TEXT_CHARS = 64 * 1024;
const MAX_LINKS = 600;
const MAX_ANCHOR_TEXT = 120;
const META_KEYS = new Set([
  'og:title', 'og:description', 'og:site_name', 'og:image', 'og:image:url', 'og:image:secure_url', 'og:url',
  'description', 'twitter:image', 'twitter:description', 'application-name',
]);
const SKIP_TEXT = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'select']);
const BLOCK_TAGS = new Set([
  'p', 'div', 'li', 'ul', 'ol', 'br', 'tr', 'td', 'th', 'table', 'section', 'article', 'header', 'footer', 'main',
  'nav', 'aside', 'address', 'dt', 'dd', 'dl', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'figcaption',
  'form', 'label', 'button', 'hr', 'pre',
]);

function absolute(href, base) {
  try {
    const url = new URL(String(href || '').trim(), base);
    return url;
  } catch { return null; }
}

/** A reader for fetchOnce/fetchFollowing; `result()` gives what it kept. `baseUrl` is the page's URL. */
function pageReader(baseUrl) {
  let base = baseUrl;
  const meta = new Map();
  const icons = [];
  const links = [];
  const jsonLd = [];
  const microHours = [];
  let jsonLdChars = 0;
  let canonical = null;
  let title = null;
  let titleText = null;
  let scriptText = null; // inside an ld+json script
  let anchor = null; // the <a> being read: { url, text }
  const skipStack = [];
  let svgDepth = 0;
  let text = '';
  let textFull = false;

  // Blank space isn't kept (it would fill the ceiling: one builder's page has 64 KB of it before its address), only
  // whether there was any, and whether it had a line break.
  const addText = (value) => {
    if (textFull) return;
    let squeezed = value.replace(/\s+/g, (blank) => (blank.includes('\n') ? '\n' : ' '));
    if (text.endsWith('\n')) squeezed = squeezed.trimStart();
    text += squeezed;
    if (text.length >= MAX_TEXT_CHARS) {
      text = text.slice(0, MAX_TEXT_CHARS);
      textFull = true;
    }
  };

  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'svg') svgDepth += 1;
      if (SKIP_TEXT.has(name)) skipStack.push(name);
      if (BLOCK_TAGS.has(name)) addText('\n');
      if (name === 'base' && attrs.href && !links.length) {
        const url = absolute(attrs.href, baseUrl);
        if (url && /^https?:$/.test(url.protocol)) base = url;
      } else if (name === 'title' && title === null && titleText === null && !svgDepth) {
        titleText = '';
      } else if (name === 'script' && /application\/ld\+json/i.test(attrs.type || '')) {
        scriptText = '';
      } else if (name === 'meta') {
        const content = String(attrs.content || '').trim();
        for (const key of [attrs.property, attrs.name, attrs.itemprop]) {
          const tag = String(key || '').trim().toLowerCase();
          if (content && META_KEYS.has(tag) && !meta.has(tag)) meta.set(tag, content.slice(0, 2000));
        }
      } else if (name === 'link') {
        const rel = String(attrs.rel || '').toLowerCase().split(/\s+/);
        const url = attrs.href ? absolute(attrs.href, base) : null;
        if (url && /^https?:$/.test(url.protocol)) {
          if (rel.includes('canonical') && !canonical) canonical = url.href;
          if (rel.includes('icon') || rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) {
            const size = parseInt(String(attrs.sizes || '').split('x')[0], 10) || 0;
            icons.push({ url: url.href, apple: rel.some((r) => r.startsWith('apple-touch-icon')), size });
          }
        }
      } else if (name === 'a' && attrs.href && links.length < MAX_LINKS) {
        const href = String(attrs.href).trim();
        if (/^(tel|mailto|sms):/i.test(href)) {
          links.push({ href, url: null, text: '' });
        } else {
          const url = absolute(href, base);
          if (url && /^https?:$/.test(url.protocol)) {
            url.hash = '';
            anchor = { href, url, text: '' };
            links.push(anchor);
          }
        }
      }
      // Microdata hours: <time itemprop="openingHours" datetime="Mo-Fr 09:00-17:00"> or a meta with content.
      if (String(attrs.itemprop || '').toLowerCase() === 'openinghours') {
        const value = String(attrs.content || attrs.datetime || '').trim();
        if (value && microHours.length < 30) microHours.push(value.slice(0, 200));
      }
    },
    ontext(value) {
      if (titleText !== null && titleText.length < 1000) titleText += value;
      if (scriptText !== null) {
        if (jsonLdChars < MAX_JSONLD_CHARS) {
          const kept = value.slice(0, MAX_JSONLD_CHARS - jsonLdChars);
          scriptText += kept;
          jsonLdChars += kept.length;
        }
        return;
      }
      if (skipStack.length || svgDepth) return;
      if (anchor && anchor.text.length < MAX_ANCHOR_TEXT) anchor.text += value;
      addText(value);
    },
    onclosetag(name) {
      if (name === 'svg' && svgDepth) svgDepth -= 1;
      if (SKIP_TEXT.has(name) && skipStack[skipStack.length - 1] === name) skipStack.pop();
      if (BLOCK_TAGS.has(name)) addText('\n');
      if (name === 'title' && titleText !== null) {
        title = titleText.replace(/\s+/g, ' ').trim().slice(0, 300) || null;
        titleText = null;
      } else if (name === 'script' && scriptText !== null) {
        if (scriptText.trim()) jsonLd.push(scriptText);
        scriptText = null;
      } else if (name === 'a' && anchor) {
        anchor.text = anchor.text.replace(/\s+/g, ' ').trim().slice(0, MAX_ANCHOR_TEXT);
        anchor = null;
      }
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });

  return {
    write: (chunk) => parser.write(chunk),
    // The whole page is read (up to the byte ceiling): hours and links are often in the footer.
    done: () => false,
    result() {
      parser.end();
      const lines = [];
      const seen = new Set();
      for (const raw of text.split('\n')) {
        const line = raw.replace(/\s+/g, ' ').trim();
        if (!line) continue;
        if (seen.has(line) && line.length < 80) continue;
        seen.add(line);
        lines.push(line);
      }
      return {
        url: baseUrl.href,
        title: title || (titleText ? titleText.trim().slice(0, 300) : null),
        meta: Object.fromEntries(meta),
        canonical,
        icons,
        links: links.map(({ href, url, text: anchorText }) => ({ href, url: url ? url.href : null, text: anchorText })),
        jsonLd,
        microHours,
        text: lines.join('\n'),
      };
    },
  };
}

module.exports = { pageReader };
