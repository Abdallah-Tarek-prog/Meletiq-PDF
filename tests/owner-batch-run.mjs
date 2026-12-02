// Sequential runners keep browser memory/disk bounded and each profile is removed by browser-run.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const fixtures = process.argv.slice(2);
const suites = fixtures.length ? fixtures : [
  'browser-tests.js', 'owner-batch-tests.js', 'agent-connector-tests.js', 'checker-regression-tests.js', 'new-features-tests.js', 'update-tests.js', 'split-view-tests.js',
  'tab-state-tests.js', 'session-review-tests.js', 'tool-review-tests.js', 'editing-save-review-tests.js',
  'markdown-editor-tests.js', 'markdown-colour-tests.js', 'input-review-tests.js', 'ui-tests.js',
  'command-tests.js', 'study-tests.js', 'recovery-review-tests.js', 'page-menu-review-tests.js',
];
const report = process.env.PDFY_WEB_OVERRIDE ? 'tests/output/owner-baseline-results.json' : 'tests/output/owner-batch-results.json';
const all = [];
for (const path of process.env.PDFY_WEB_OVERRIDE ? [report] : ['tests/output/owner-first-pass.json', report]) {
  if (!existsSync(path)) continue;
  for (const record of JSON.parse(readFileSync(path, 'utf8'))) {
    const index = all.findIndex(r => r.fixture === record.fixture);
    if (index < 0) all.push(record); else all[index] = record;
  }
}
for (const fixture of suites) {
  console.log(`Starting ${fixture}`);
  let output = '';
  const child = spawn(process.execPath, ['tests/browser-run.mjs', '--fixture', fixture], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  child.stdout.on('data', b => { output += b; }); child.stderr.on('data', b => { output += b; });
  const code = await new Promise(resolve => child.on('exit', resolve));
  let result; try { result = JSON.parse(readFileSync('tests/output/test-progress.json', 'utf8')); } catch { result = null; }
  const record = { fixture, code, result, output };
  const index = all.findIndex(r => r.fixture === fixture);
  if (index < 0) all.push(record); else all[index] = record;
  writeFileSync(report, JSON.stringify(all, null, 2));
  console.log(`${fixture}: ${result?.passed ?? '?'} / ${result?.done ?? '?'} passed, exit ${code}`);
  for (const t of result?.results ?? []) if (!t.ok) console.log(`FAIL ${t.name}: ${t.error}`);
  console.log(output.split('\n').find(l => l.startsWith('Removed test profile')) ?? output.slice(-500));
}
process.exitCode = all.some(r => r.code !== 0) ? 1 : 0;
