'use strict';

/**
 * What two devices on a call say to each other to connect: a description (SDP) and network addresses (ICE). They pass
 * through and are never kept or logged. Between two backend processes they travel in a NOTIFY, so they are sealed first:
 * the database and its logs see only noise.
 */

const crypto = require('crypto');
const zlib = require('zlib');
const { policy } = require('./iceServers');

const MAX_SDP = 20_000;
const MAX_CANDIDATES = 40;
const MAX_CANDIDATE = 1000;
/** NOTIFY carries at most 8,000 bytes, and publishChatSignal 7,500 with the fields around this. */
const MAX_SEALED = 7000;

/** One candidate line as the other person may see it, or null: only the relay's address, without the one behind it. */
function cleanCandidate(line) {
  if (policy() !== 'relay') return line;
  if (!/ typ relay( |$)/i.test(line)) return null;
  return line.replace(/ raddr \S+/i, ' raddr 0.0.0.0').replace(/ rport \d+/i, ' rport 0');
}

function cleanDescription(sdp) {
  if (typeof sdp !== 'string' || !sdp.startsWith('v=0') || sdp.length > MAX_SDP) return null;
  const lines = sdp.split(/\r?\n/).filter(Boolean);
  const media = lines.filter((line) => line.startsWith('m='));
  // Voice only, for now.
  if (media.length !== 1 || !media[0].startsWith('m=audio ')) return null;
  const out = [];
  for (const line of lines) {
    if (!line.startsWith('a=candidate:')) {
      // The addresses outside the candidates: nobody connects to them, so none is passed on.
      out.push(policy() === 'relay' ? line.replace(/^(c=IN IP[46]|a=rtcp:\d+ IN IP[46]) \S+/, (_, head) => `${head} ${head.endsWith('6') ? '::' : '0.0.0.0'}`) : line);
      continue;
    }
    const kept = cleanCandidate(line);
    if (kept) out.push(kept);
  }
  return `${out.join('\r\n')}\r\n`;
}

/** The part of a device's message that may reach the other device, or null when it isn't one. */
function clean(data) {
  if (!data || typeof data !== 'object') return null;
  const round = Number.isInteger(data.round) && data.round >= 0 && data.round < 10_000 ? data.round : 0;
  switch (data.kind) {
    case 'offer':
    case 'answer': {
      const sdp = cleanDescription(data.sdp);
      return sdp && { kind: data.kind, round, sdp };
    }
    case 'ice': {
      if (!Array.isArray(data.candidates) || data.candidates.length > MAX_CANDIDATES) return null;
      const candidates = [];
      for (const item of data.candidates) {
        if (typeof item?.candidate !== 'string' || item.candidate.length > MAX_CANDIDATE || /[\r\n]/.test(item.candidate)) return null;
        const candidate = item.candidate && cleanCandidate(item.candidate);
        if (!candidate) continue;
        candidates.push({ candidate, sdpMid: String(item.sdpMid ?? '0').slice(0, 16),
          sdpMLineIndex: Number.isInteger(item.sdpMLineIndex) ? item.sdpMLineIndex : 0 });
      }
      return { kind: 'ice', round, candidates };
    }
    // "Send me a new offer": the person called noticed the sound stop first.
    case 'restart': return { kind: 'restart', round };
    default: return null;
  }
}

let sealKey = null;
function key() {
  if (!sealKey) {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.JWT_SECRET;
    if (!secret) return null;
    sealKey = Buffer.from(crypto.hkdfSync('sha256', secret, '', 'pantopus voice call signal', 32));
  }
  return sealKey;
}

/** Sealed for another backend process, or null when it is too long to send. `scope` ties it to its call and device. */
function seal(data, scope) {
  if (!key()) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(scope));
  const body = Buffer.concat([cipher.update(zlib.deflateRawSync(Buffer.from(JSON.stringify(data)))), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  return sealed.length <= MAX_SEALED ? sealed : null;
}

function open(sealed, scope) {
  try {
    const bytes = Buffer.from(String(sealed), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(scope));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const body = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    return JSON.parse(zlib.inflateRawSync(body, { maxOutputLength: 64 * 1024 }).toString());
  } catch {
    return null;
  }
}

module.exports = { clean, seal, open };
