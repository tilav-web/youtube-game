import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_ZIP = path.join(ROOT, 'dist-youtube-playable.zip');

const MAX_FILE_BYTES = 30 * 1024 * 1024; // 30 MiB hard limit
const MAX_INITIAL_BYTES = 15 * 1024 * 1024; // 15 MiB recommended limit

const ALLOWED_EXTERNAL_PREFIXES = [
  'https://www.youtube.com/game_api/v1',
  'http://www.w3.org/',
  'https://www.w3.org/',
];

// Precompute CRC32 table
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function walkFiles(dir, base = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full, rel));
    } else if (entry.isFile()) {
      files.push({ rel, full });
    }
  }
  return files;
}

function buildZip(fileEntries) {
  const localChunks = [];
  const centralChunks = [];
  const { dosTime, dosDate } = dosDateTime(new Date());
  const utf8Flags = 0x0800; // Language encoding flag (EFS) for UTF-8 filenames
  let offset = 0;

  for (const { rel, data } of fileEntries) {
    const nameBuf = Buffer.from(rel, 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(utf8Flags, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(utf8Flags, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(fileEntries.length, 8);
  eocd.writeUInt16LE(fileEntries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function verifyPlayablesCompliance(entries) {
  const urlRegex = /https?:\/\/[^\s"'`)<>]+/g;

  for (const { rel, data } of entries) {
    if (rel.endsWith('.map')) {
      console.error(`Error: Sourcemap ${rel} must not be included in YouTube Playables bundle.`);
      process.exit(1);
    }

    if (rel.endsWith('.html') || rel.endsWith('.js') || rel.endsWith('.css')) {
      const text = data.toString('utf8');
      if (rel.endsWith('.html') && (text.includes('src="/assets/') || text.includes('href="/assets/'))) {
        console.error(`Error: ${rel} uses absolute /assets/ paths instead of relative ./assets/ paths.`);
        process.exit(1);
      }

      const matches = text.match(urlRegex) ?? [];
      for (const rawUrl of matches) {
        const cleanUrl = rawUrl.replace(/[;,.)]+$/, '');
        const allowed = ALLOWED_EXTERNAL_PREFIXES.some((prefix) => cleanUrl.startsWith(prefix));
        if (!allowed) {
          console.error(`Error: Disallowed external URL "${cleanUrl}" found in ${rel}.`);
          process.exit(1);
        }
      }
    }
  }
}

if (!fs.existsSync(DIST_DIR)) {
  console.error('Error: dist/ folder not found. Run npm run build first.');
  process.exit(1);
}

const files = walkFiles(DIST_DIR);
const indexEntry = files.find((f) => f.rel === 'index.html');
if (!indexEntry) {
  console.error('Error: index.html must exist at the root of dist/.');
  process.exit(1);
}

const indexHtml = fs.readFileSync(indexEntry.full, 'utf8');
if (!indexHtml.includes('https://www.youtube.com/game_api/v1')) {
  console.error('Error: dist/index.html is missing the YouTube Playables SDK script tag.');
  process.exit(1);
}

let totalBytes = 0;
const loaded = files.map((f) => {
  const data = fs.readFileSync(f.full);
  if (data.length > MAX_FILE_BYTES) {
    console.error(`Error: File ${f.rel} exceeds 30 MiB YouTube Playables limit.`);
    process.exit(1);
  }
  totalBytes += data.length;
  return { rel: f.rel, data };
});

verifyPlayablesCompliance(loaded);

if (totalBytes > MAX_INITIAL_BYTES) {
  console.warn(`Warning: Total bundle size ${(totalBytes / 1024 / 1024).toFixed(2)} MiB exceeds 15 MiB recommended initial size.`);
}

const zipBuffer = buildZip(loaded);
fs.writeFileSync(OUT_ZIP, zipBuffer);

console.log(`YouTube Playables bundle verified & packed: ${path.basename(OUT_ZIP)}`);
console.log(`  Files: ${loaded.length}`);
console.log(`  Uncompressed total: ${(totalBytes / 1024).toFixed(1)} KiB (limit: 15,360 KiB)`);
console.log(`  ZIP archive size:   ${(zipBuffer.length / 1024).toFixed(1)} KiB`);
