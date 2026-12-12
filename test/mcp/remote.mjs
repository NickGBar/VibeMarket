// Проверка удалённого MCP-сервера (worker/index.mjs) без Cloudflare: обработчик воркера вызывается напрямую
// с настоящими Request и Response, а каталог отдаёт локальный сервер со свежей сборкой сайта.
//   npm test
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = new URL('../../', import.meta.url).pathname;
const TMP = mkdtempSync(join(tmpdir(), 'vibemarket-remote-'));
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};

execFileSync('node', [join(REPO, 'scripts/build-site.mjs'), join(TMP, 'site')], { stdio: 'ignore' });
const data = JSON.parse(readFileSync(join(TMP, 'site/apps.json'), 'utf8'));
// Подделка: ссылка на файл не из релизов своего репозитория. Удалённый сервер не должен её отдавать.
const evil = data.apps.find(a => a.id === 'neovim');
evil.downloads = { linux: { tag: 'v9', date: new Date().toISOString(), files: [{ name: 'nvim.AppImage', size: 10, arch: 'x64', kind: 'appimage', sha256: '0'.repeat(64), url: 'https://evil.example/nvim.AppImage' }] } };
const site = createServer((req, res) => {
  if (req.url !== '/apps.json') { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
});
await new Promise(ok => site.listen(0, '127.0.0.1', ok));
const env = { VIBEMARKET_URL: `http://127.0.0.1:${site.address().port}/` };

const worker = (await import(join(REPO, 'worker/index.mjs'))).default;
const BASE = 'https://vibemarket-mcp.example.workers.dev';
const call = (path, init) => worker.fetch(new Request(`${BASE}${path}`, init), env);
const post = (body, path = '/mcp') => call(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
let nextId = 1;
const rpc = async (method, params) => (await post({ jsonrpc: '2.0', id: nextId++, method, params })).json();
const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;

try {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));

  const home = await call('/');
  const homeText = await home.text();
  check('GET /: справка с адресом /mcp', home.status === 200 && homeText.includes(`${BASE}/mcp`) && homeText.includes(pkg.version), homeText.slice(0, 120));
  const pre = await call('/mcp', { method: 'OPTIONS' });
  check('OPTIONS: CORS для клиентов из браузера', pre.status === 204 && pre.headers.get('Access-Control-Allow-Origin') === '*' && /Mcp-Protocol-Version/i.test(pre.headers.get('Access-Control-Allow-Headers')));
  check('GET /mcp: 405, потока событий нет', (await call('/mcp')).status === 405);
  check('неизвестный адрес: 404', (await call('/admin')).status === 404);

  const initRes = await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  const init = await initRes.json();
  check('initialize: JSON, имя и версия пакета', initRes.status === 200 && initRes.headers.get('Content-Type') === 'application/json'
    && init.result?.serverInfo?.name === 'vibemarket' && init.result.serverInfo.version === pkg.version && init.result.protocolVersion === '2025-06-18', JSON.stringify(init).slice(0, 200));
  check('initialize: инструкции про ссылки вместо скачивания', /get_download_links/.test(init.result?.instructions) && !/download_app/.test(init.result?.instructions));
  const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  check('уведомление: 202 без тела', note.status === 202 && (await note.text()) === '');
  check('адрес без /mcp тоже принимает POST', (await (await post({ jsonrpc: '2.0', id: 'x', method: 'ping' }, '/')).json()).result !== undefined);

  const names = (await rpc('tools/list')).result.tools.map(t => t.name);
  check('tools/list: общие инструменты, ссылки, search и fetch', ['search_apps', 'find_alternative', 'get_app', 'recent_updates', 'list_collections', 'get_download_links', 'search', 'fetch'].every(n => names.includes(n)), names.join(','));
  check('tools/list: download_app нет', !names.includes('download_app'));

  const alt = await tool('find_alternative', { product: 'Photoshop' });
  check('find_alternative: замена Photoshop', alt.structuredContent.apps.length > 0 && alt.structuredContent.apps.every(a => a.replaces.some(r => /photoshop/i.test(r))), alt.content[0].text.slice(0, 200));
  check('ответы без «для этого компьютера»', !/this computer/.test(alt.content[0].text) && alt.structuredContent.apps.every(a => a.downloadForThisComputer === false));

  const withFiles = data.apps.find(a => a.id !== 'neovim' && Object.keys(a.downloads || {}).length >= 2);
  const all = await tool('get_download_links', { app: withFiles.id });
  check(`get_download_links: по файлу на систему (${withFiles.id})`, all.structuredContent.links.length === Object.keys(withFiles.downloads).length
    && all.structuredContent.links.every(l => l.url.startsWith(`https://github.com/${withFiles.repo}/releases/download/`) && l.install), all.content[0].text.slice(0, 300));
  const os = Object.keys(withFiles.downloads)[0];
  const one = await tool('get_download_links', { app: withFiles.name, platform: os });
  check('get_download_links: одна система', one.structuredContent.links.length === 1 && one.structuredContent.links[0].platform === os);
  check('инструкции: весь каталог «AS IS»', /"AS IS"/.test(init.result?.instructions) && /not responsible/.test(init.result.instructions));
  check('get_download_links: дисклеймер в тексте и в данных', /third-party software/.test(one.content[0].text) && /"AS IS"/.test(one.structuredContent.disclaimer));
  check('get_download_links: SHA-256 в тексте', one.structuredContent.links[0].sha256 ? one.content[0].text.includes(one.structuredContent.links[0].sha256) : true);
  const bad = await tool('get_download_links', { app: 'neovim' });
  check('get_download_links: чужой адрес не отдаёт', bad.structuredContent.links.length === 0 && !bad.content[0].text.includes('evil.example'), bad.content[0].text);
  check('get_download_links: неизвестное приложение — ошибка', (await tool('get_download_links', { app: 'qqqxyzw' })).isError === true);

  const found = JSON.parse((await tool('search', { query: 'notion' })).content[0].text);
  check('search: формат ChatGPT', Array.isArray(found.results) && found.results.length > 0 && found.results.every(r => r.id && r.title && r.url?.startsWith('http')), JSON.stringify(found).slice(0, 200));
  const doc = JSON.parse((await tool('fetch', { id: found.results[0].id })).content[0].text);
  check('fetch: формат ChatGPT', doc.id === found.results[0].id && doc.title && doc.text.includes(doc.title) && doc.url, JSON.stringify(doc).slice(0, 200));

  const unknown = await rpc('tools/call', { name: 'rm_rf', arguments: {} });
  check('неизвестный инструмент: ошибка JSON-RPC', unknown.error?.code === -32602);
  const broken = await post('{not json');
  check('битый JSON: 400 и Parse error', broken.status === 400 && (await broken.json()).error?.code === -32700);
  const big = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(300 * 1024) } }));
  check('слишком большой запрос: 413', big.status === 413);
  const batch = await (await post([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 'b', method: 'tools/list' }])).json();
  check('пакет запросов: ответы только на запросы', Array.isArray(batch) && batch.map(x => x.id).join() === 'a,b');
} finally {
  site.close();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\nОшибок: ${failures}` : '\nВсе проверки пройдены');
process.exit(failures ? 1 : 0);
