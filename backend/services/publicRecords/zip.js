'use strict';

/**
 * One file inside a zip archive on disk, as a text stream, without unpacking the archive (NPPES ships one ~10 GB CSV
 * inside a ~1.1 GB zip). Reads the central directory at the end (zip64 included), finds the entry, then inflates only
 * that entry's bytes as they are read. Handles stored (0) and deflated (8) entries.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const zlib = require('node:zlib');

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

const big = (buffer, offset) => Number(buffer.readBigUInt64LE(offset));

/** The archive's entries: [{ name, method, compressedSize, size, localOffset }]. */
async function entries(file) {
  const handle = await fsp.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const tailLength = Math.min(size, 65557);
    const tail = await readAt(handle, size - tailLength, tailLength);
    let at = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === EOCD) { at = i; break; }
    }
    if (at < 0) throw new Error('Not a zip file (no end of central directory)');
    let count = tail.readUInt16LE(at + 10);
    let directorySize = tail.readUInt32LE(at + 12);
    let directoryOffset = tail.readUInt32LE(at + 16);
    const locatorAt = at - 20;
    if (locatorAt >= 0 && tail.readUInt32LE(locatorAt) === ZIP64_LOCATOR) {
      const record = await readAt(handle, big(tail, locatorAt + 8), 56);
      if (record.readUInt32LE(0) !== ZIP64_EOCD) throw new Error('Bad zip64 end record');
      count = big(record, 32);
      directorySize = big(record, 40);
      directoryOffset = big(record, 48);
    }
    const directory = await readAt(handle, directoryOffset, directorySize);
    const out = [];
    let p = 0;
    for (let n = 0; n < count; n += 1) {
      if (directory.readUInt32LE(p) !== CENTRAL) throw new Error('Bad central directory entry');
      const method = directory.readUInt16LE(p + 10);
      let compressedSize = directory.readUInt32LE(p + 20);
      let entrySize = directory.readUInt32LE(p + 24);
      const nameLength = directory.readUInt16LE(p + 28);
      const extraLength = directory.readUInt16LE(p + 30);
      const commentLength = directory.readUInt16LE(p + 32);
      let localOffset = directory.readUInt32LE(p + 42);
      const name = directory.subarray(p + 46, p + 46 + nameLength).toString('utf8');
      // Zip64 sizes and offset, in that order, for the fields that overflowed.
      let extra = p + 46 + nameLength;
      const extraEnd = extra + extraLength;
      while (extra + 4 <= extraEnd) {
        const id = directory.readUInt16LE(extra);
        const length = directory.readUInt16LE(extra + 2);
        if (id === 0x0001) {
          let q = extra + 4;
          if (entrySize === 0xffffffff) { entrySize = big(directory, q); q += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = big(directory, q); q += 8; }
          if (localOffset === 0xffffffff) { localOffset = big(directory, q); }
        }
        extra += 4 + length;
      }
      out.push({ name, method, compressedSize, size: entrySize, localOffset });
      p = extraEnd + commentLength;
    }
    return out;
  } finally {
    await handle.close();
  }
}

/** A UTF-8 text stream of the first entry whose name matches `pattern`, or null when none does. */
async function entryStream(file, pattern) {
  const entry = (await entries(file)).find((item) => pattern.test(item.name));
  if (!entry) return null;
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`Zip entry ${entry.name} uses method ${entry.method}`);
  const handle = await fsp.open(file, 'r');
  let header;
  try {
    header = await readAt(handle, entry.localOffset, 30);
  } finally {
    await handle.close();
  }
  if (header.readUInt32LE(0) !== LOCAL) throw new Error('Bad local file header');
  const start = entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  const raw = fs.createReadStream(file, { start, end: start + entry.compressedSize - 1, highWaterMark: 1 << 20 });
  const text = entry.method === 8 ? raw.pipe(zlib.createInflateRaw()) : raw;
  if (entry.method === 8) raw.on('error', (error) => text.destroy(error));
  text.setEncoding('utf8');
  text.entryName = entry.name;
  text.entrySize = entry.size;
  return text;
}

module.exports = { entries, entryStream };
