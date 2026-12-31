// The Meletiq connector without the app: an MCP server over standard input and output that makes new PDFs
// in memory with the app's own code, and saves them only as new files in one folder.
//   node scripts/offline-mcp/server.mjs --output-dir <folder> [--figures-dir <folder>]
import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { problem, toolList } from './schemas.mjs';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_LINE = 4 * 1024 * 1024;
const USAGE = 'Usage: node scripts/offline-mcp/server.mjs [--output-dir <existing folder>] [--figures-dir <folder>]';

// Standard output carries the protocol, so anything the libraries print goes to standard error.
for (const name of ['log', 'info', 'debug']) console[name] = console.error;

function options() {
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, 'figures-dir': { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) { console.error(USAGE); process.exit(0); }
  const folder = name => {
    if (values[name] === undefined) return undefined;
    const path = realpathSync(resolve(values[name]));
    if (!statSync(path).isDirectory()) throw new Error(`--${name} is not a folder: ${path}`);
    return path;
  };
  return { outputDir: folder('output-dir'), figuresDir: folder('figures-dir') };
}

let settings;
try { settings = options(); }
catch (err) { console.error(`${err.message}\n${USAGE}`); process.exit(2); }

const tools = toolList(!!settings.outputDir);
const INSTRUCTIONS = 'Makes new PDFs with the Meletiq PDF editor, without its window. Start with create_document and use its document_id. '
  + 'Page numbers start at 1. Positions are in PDF points from the bottom left. Everything drawn stays editable in Meletiq PDF. '
  + 'For a diagram, use one draw_elements call with refs, groups and connected arrows, or insert_excalidraw. '
  + 'For ready-made pictures use search_figures, preview_figure and insert_figure. animate_annotations sets what appears step by step when the PDF is presented in the app. '
  + 'Check your work with render_page. Documents live in memory until the connector stops'
  + (settings.outputDir ? '; save_document_as writes a new file to the output folder and never replaces one.' : ', and saving is off because no output folder was given.');

const write = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const fail = (id, code, message) => write({ id, error: { code, message } });
const answer = (content, isError = false) => ({ content: [content], isError });

// Loading takes a moment, so it starts now and the first call waits for it.
const runtime = import('./runtime.mjs').then(m => m.startOffline(settings));
runtime.catch(() => {});

async function callTool(id, params, client) {
  const tool = tools.find(t => t.name === params?.name);
  if (!tool) { fail(id, -32602, `Unknown tool: ${params?.name}`); return; }
  try {
    const args = params.arguments ?? {}, wrong = problem(tool.inputSchema, args);
    if (wrong) throw new Error(wrong);
    const result = await (await runtime).call(tool.name, args, client);
    write({ id, result: answer(['render_page', 'preview_figure', 'preview_lesson'].includes(tool.name) ? { type: 'image', data: result.data, mimeType: 'image/jpeg' } : { type: 'text', text: JSON.stringify(result) }) });
  } catch (err) { write({ id, result: answer({ type: 'text', text: err?.message ?? String(err) }, true) }); }
}

let client = 'MCP client';
const running = new Set();

function receive(line) {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { fail(null, -32700, 'Parse error'); return; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) { fail(null, -32600, 'Invalid request'); return; }
  const { id, method, params } = m;
  if (id === undefined) return; // A notification needs no reply.
  if (typeof id !== 'string' && typeof id !== 'number') { fail(null, -32600, 'Invalid request id'); return; }
  if (m.jsonrpc !== '2.0' || typeof method !== 'string') { fail(id, -32600, 'Invalid request'); return; }
  if (method === 'initialize') {
    if (typeof params?.clientInfo?.name === 'string') client = params.clientInfo.name;
    write({ id, result: {
      protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
      capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'meletiq-pdf-offline', version: '1.0.0' }, instructions: INSTRUCTIONS,
    } });
  } else if (method === 'ping') write({ id, result: {} });
  else if (method === 'tools/list') write({ id, result: { tools } });
  else if (method === 'tools/call') { const job = callTool(id, params, client).finally(() => running.delete(job)); running.add(job); }
  else fail(id, -32601, `Method not found: ${method}`);
}

/** Finishes the calls already asked for, sends what is left to send, and stops. */
async function finish(code) {
  await Promise.all(running);
  process.stdout.write('', () => process.exit(code));
}

let waiting = '';
process.stdout.on('error', () => process.exit(0));
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  const lines = (waiting + chunk).split('\n');
  waiting = lines.pop();
  for (const line of lines) receive(line);
  if (waiting.length > MAX_LINE) { fail(null, -32700, 'Request is too large.'); process.stdin.destroy(); void finish(1); }
});
process.stdin.on('end', () => { receive(waiting); void finish(0); });
