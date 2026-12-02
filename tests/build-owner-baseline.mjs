// Build HEAD without a checkout, stash, dependency install or a copy of the vendor files.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
const dir = 'tests/output/owner-baseline';
mkdirSync(dir, { recursive: true });
const head = path => execFileSync('git', ['show', `HEAD:${path}`], { maxBuffer: 10_000_000 });
const plugin = { name: 'head-source', setup(b) {
  b.onLoad({ filter: /\.ts$/ }, args => {
    const file = relative(process.cwd(), args.path).replaceAll('\\', '/');
    if (!file.startsWith('src/')) return;
    return { contents: head(file).toString(), loader: 'ts' };
  });
} };
for (const [source, file] of [['src/main.ts', 'app.js'], ['src/workers/edit.worker.ts', 'edit.worker.js']]) {
  await build({ entryPoints: [source], outfile: `${dir}/${file}`, bundle: true, minify: true, format: 'esm', target: 'es2022', plugins: [plugin], logLevel: 'warning' });
}
for (const file of ['styles.css', 'features.css']) writeFileSync(`${dir}/${file}`, head(`public/${file}`));
console.log(`Baseline built in ${dir}. Use PDFY_WEB_OVERRIDE pointing to that directory.`);
