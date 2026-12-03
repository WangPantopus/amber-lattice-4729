// A letter's mail.json (POST /api/mailbox/send) is stored in the private Home documents bucket under mail-objects/,
// keyed by its MailObject id and content hash: never by who sent it, and never at a public URL. The API reads it for
// the people who may open the letter, and clients never see where it is stored (clientFields). Older letters sit in
// the public uploads bucket under mailbox-objects/ (storage_provider 's3') and are still read from there.
const crypto = require('crypto');
const { Parser } = require('htmlparser2');
const db = require('../config/supabaseAdmin');
const s3 = require('./s3Service');
const holidayCards = require('./holidayCards');
const mailPrivateMedia = require('./mailPrivateMedia');

const PROVIDER = 'supabase-storage';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(message) { return Object.assign(new Error(message), { status: 503, statusCode: 503 }); }

function objectKey(id, sha256) {
  if (typeof id !== 'string' || !UUID.test(id) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw failure('Invalid letter storage reference.');
  }
  return `mail-objects/${id.toLowerCase()}/${sha256}`;
}

// A public bucket would serve every letter to anyone with its address.
async function privateBucket() {
  const name = (process.env.HOME_DOCUMENTS_BUCKET || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(name)) throw failure('Private letter storage is not configured.');
  let result;
  try { result = await db.storage.getBucket(name); } catch (_) { result = null; }
  if (!result || result.error || result.data?.public !== false) throw failure('Private letter storage is unavailable.');
  return name;
}

// Stores the letter for MailObject `id` and returns the row's storage columns.
async function store(id, buffer, sha256) {
  const key = objectKey(id, sha256);
  const bucket = await privateBucket();
  let result;
  try {
    result = await db.storage.from(bucket).upload(key, buffer,
      { contentType: 'application/json', cacheControl: '0', upsert: false });
  } catch (_) { result = null; }
  if (!result || result.error) throw failure('The letter could not be stored.');
  return { storage_provider: PROVIDER, bucket_name: bucket, object_key: key };
}

// Best effort, for a letter whose MailObject row was never saved.
async function remove(stored) {
  try { await db.storage.from(stored.bucket_name).remove([stored.object_key]); } catch (_) { /* private; nothing links to it */ }
}

// The stored letter's text. A private object must be the one its row names, byte for byte.
async function readText(row) {
  if (row.storage_provider !== PROVIDER) return s3.getObjectAsString(row.object_key, row.bucket_name || undefined);
  if (row.object_key !== objectKey(row.id, row.sha256)) throw failure('Letter storage could not be verified.');
  const { data, error } = await db.storage.from(row.bucket_name).download(row.object_key);
  if (error || !data) throw failure('The letter could not be read.');
  const bytes = Buffer.from(await data.arrayBuffer());
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
    throw failure('Letter storage could not be verified.');
  }
  return bytes.toString('utf8');
}

// What a client may see of a MailObject row: not where it is stored, nor its hash (an older letter sent as a business
// stored the staff member's id in its copy, so the hash would confirm a guess).
function clientFields(row) {
  if (!row || typeof row !== 'object') return row;
  const { id, created_by_user_id, format, mime_type, size_bytes, status, created_at, uploaded_at } = row;
  return { id, created_by_user_id, format, mime_type, size_bytes, status, created_at, uploaded_at };
}

// The piece's mail_extracted, read when the caller didn't select it. A failed read doesn't open the letter.
async function extractedOf(mail) {
  if (mail.mail_extracted !== undefined) return mail.mail_extracted;
  if (!mail.id) return null;
  const { data, error } = await db.from('Mail').select('mail_extracted').eq('id', mail.id).maybeSingle();
  if (error) throw failure('The letter could not be read.');
  return data?.mail_extracted || null;
}

// A stored letter is the source of its body; older Mail.content rows contain only a preview.
// Fail visibly when storage cannot be read instead of presenting that preview as the whole letter.
async function readPayload(objectId) {
  const { data: row, error } = await db.from('MailObject').select('*').eq('id', objectId).single();
  if (error || !row?.object_key) throw failure('The letter could not be read.');
  return payloadOf(row);
}

// A MailObject row's stored letter, as readPayload answers it.
async function payloadOf(row) {
  const text = await readText(row);
  let payload;
  try { payload = JSON.parse(text); } catch (_) { payload = { body: { content: text } }; }
  return { metadata: clientFields(row), payload };
}

/**
 * Several stored letters at once (a list's photo cards, holidayCardMedia.frontThumbs): their rows in one read, then
 * their letters side by side. A Map of each MailObject id to what readPayload answers; one that can't be read is left
 * out. Throws when the rows can't be read.
 */
async function readPayloads(objectIds) {
  const ids = [...new Set((objectIds || []).filter((id) => UUID.test(String(id || ''))).map(String))];
  const found = new Map();
  if (!ids.length) return found;
  const { data, error } = await db.from('MailObject').select('*').in('id', ids);
  if (error) throw failure('The letters could not be read.');
  await Promise.all((data || []).filter((row) => row?.object_key).map(async (row) => {
    try {
      found.set(String(row.id), await payloadOf(row));
    } catch (_) { /* left out: that card draws as before */ }
  }));
  return found;
}

// A letter with no stored copy keeps its whole body in Mail.content, which has no format column: tags mean HTML.
function storedFormat(content) {
  return typeof content === 'string' && /<\/?[a-z][a-z0-9]*(\s[^>]*)?\/?>/i.test(content) ? 'html' : 'plain_text';
}

async function hydrateMail(mail) {
  if (!mail) return mail;
  // A Christmas card sealed until Christmas morning keeps its note here until then (services/holidayCards).
  if (mail.object_id && holidayCards.isSealed({ mail_extracted: await extractedOf(mail) })) {
    return holidayCards.sealedView(mail);
  }
  if (!mail.object_id) {
    const format = mail.content_format || storedFormat(mail.content);
    return { ...mail, content_format: format, content_text: textContent(mail.content, format) };
  }
  const { metadata, payload } = await readPayload(mail.object_id);
  // A private voice postscript is handed out as a signed link (services/mailPrivateMedia).
  await mailPrivateMedia.signLetterVoice(payload);
  const content = payload?.body?.content ?? payload?.content;
  const attachments = payload?.envelope?.attachments ?? payload?.attachments;
  const format = [payload?.body?.payload?.bodyFormat, payload?.objectFormat, metadata?.format]
    .find((value) => ['plain_text', 'markdown', 'html'].includes(value)) || 'plain_text';
  return { ...mail, object: metadata, object_payload: payload, content_format: format,
    ...(typeof content === 'string' ? { content } : {}),
    content_text: textContent(typeof content === 'string' ? content : mail.content, format),
    ...(!mail.attachments?.length && Array.isArray(attachments) ? { attachments } : {}) };
}

// The native paper reader displays text, never a web page. Decode HTML without loading images, links or scripts.
function textContent(content, format) {
  if (typeof content !== 'string' || format !== 'html') return content;
  const blocks = new Set(['p', 'div', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'tr']);
  const hidden = new Set(['script', 'style', 'head']);
  let text = ''; let hiddenDepth = 0;
  const parser = new Parser({
    onopentag(name) {
      if (hidden.has(name)) hiddenDepth += 1;
      if (!hiddenDepth && (name === 'br' || blocks.has(name))) text += '\n';
    },
    ontext(value) { if (!hiddenDepth) text += value; },
    onclosetag(name) {
      if (hidden.has(name)) hiddenDepth = Math.max(0, hiddenDepth - 1);
      if (!hiddenDepth && blocks.has(name)) text += '\n\n';
    },
  }, { decodeEntities: true });
  parser.end(content);
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = { PROVIDER, store, remove, readText, clientFields, readPayload, readPayloads, hydrateMail, storedFormat, textContent };
