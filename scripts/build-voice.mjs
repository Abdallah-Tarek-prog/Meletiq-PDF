// Packs the pronunciation data for Read aloud's natural voice into vendor-voice/.
// Sources (all Apache 2.0): misaki's us_gold.json and us_silver.json, and PeterReid/graphemes_to_phonemes_en_us.
// Usage: node scripts/build-voice.mjs <folder with us_gold.json, us_silver.json, bart.safetensors, bart.json>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const from = process.argv[2];
if (!from) { console.error('Give the folder with the source files.'); process.exit(1); }
mkdirSync('vendor-voice', { recursive: true });
const read = f => JSON.parse(readFileSync(join(from, f), 'utf8'));
const save = (name, data) => { const z = gzipSync(data, { level: 9 }); writeFileSync(join('vendor-voice', name), z); console.log(name, `${(z.length / 1024).toFixed(0)} KB`); };
save('words.json.gz', JSON.stringify({ gold: read('us_gold.json'), silver: read('us_silver.json') }));

const b = readFileSync(join(from, 'bart.safetensors'));
const n = Number(b.readBigUInt64LE(0)), head = JSON.parse(b.subarray(8, 8 + n));
const toHalf = v => {
  const f = new Float32Array([v]), bits = new Uint32Array(f.buffer)[0], sign = (bits >>> 16) & 0x8000, a = Math.abs(v);
  if (a < 2 ** -24) return sign;
  if (a < 2 ** -14) return sign | Math.round(a / 2 ** -24);
  const e = Math.floor(Math.log2(a)); return sign | (((e + 15) << 10) + Math.round((a / 2 ** e - 1) * 1024));
};
const index = [], half = [];
for (const [name, t] of Object.entries(head)) {
  if (name === '__metadata__') continue;
  const bytes = b.subarray(8 + n + t.data_offsets[0], 8 + n + t.data_offsets[1]);
  const f = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  index.push([name, half.length, f.length]);
  for (const v of f) half.push(toHalf(v));
}
const json = Buffer.from(JSON.stringify(index));
const size = Buffer.alloc(4); size.writeUInt32LE(json.length);
save('names.bin.gz', Buffer.concat([size, json, Buffer.from(new Uint16Array(half).buffer)]));
