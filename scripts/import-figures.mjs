// Import only local Excalidraw libraries. No notes, plugin code or Obsidian settings.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const source = process.argv[2];
if (!source) throw new Error('Pass a folder containing .excalidrawlib files.');
const dest = process.argv[3] ?? 'dist/figures';
await mkdir(dest, { recursive: true });
const catalog = [], ids = new Set();
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
const files = await readdir(source, { recursive: true, withFileTypes: true });
for (const entry of files) {
  if (!entry.isFile() || !entry.name.endsWith('.excalidrawlib')) continue;
  const file = join(entry.parentPath, entry.name);
  const data = JSON.parse(await readFile(file, 'utf8'));
  const rows = data.libraryItems ?? data.library;
  if (data.type !== 'excalidrawlib' || !Array.isArray(rows) || !rows.length) throw new Error('Invalid library ' + entry.name);
  const stem = basename(entry.name, '.excalidrawlib');
  const id = relative(source, file).replace(/\.excalidrawlib$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  if (!id || ids.has(id)) throw new Error('Duplicate library id ' + id);
  ids.add(id);
  const title = clean(stem.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, l => l.toUpperCase()));
  const names = rows.map((r, i) => {
    const elements = Array.isArray(r) ? r : r.elements;
    return clean(r.name) || clean(elements.filter(e => e.type === 'text' && !e.isDeleted).map(e => e.text).join(' ')) || title + ' ' + (i + 1);
  });
  const packed = id + '.bin';
  await writeFile(join(dest, packed), gzipSync(JSON.stringify(data)));
  catalog.push({ id, title, file: packed, count: rows.length, names });
}
catalog.sort((a,b) => a.title.localeCompare(b.title));
await writeFile(join(dest,'index.json'), JSON.stringify(catalog));
console.log(catalog.length, 'libraries,', catalog.reduce((n,c) => n + c.count, 0), 'figures');
