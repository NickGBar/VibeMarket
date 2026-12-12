// Удалённый MCP-сервер VibeMarket для Cloudflare Workers: его подключают по адресу ChatGPT, claude.ai и другие
// клиенты, которые не запускают программы на компьютере пользователя.
//
//   POST /mcp   MCP поверх Streamable HTTP, без сессий: каждый запрос отвечает сам за себя (JSON)
//   GET  /      короткая справка: что это и как подключить
//
// Инструменты те же, что у локального сервера (scripts/mcp-core.mjs), кроме скачивания: записать файл
// на чужой диск удалённый сервер не может, поэтому вместо download_app он отдаёт get_download_links — прямые
// ссылки на релизы GitHub с SHA-256. Ещё есть search и fetch: в таком виде каталог понимает поиск ChatGPT.
// Сервер только читает публичный apps.json с сайта: без ключей, учётных записей и хранилища.
//
// VIBEMARKET_URL  адрес сайта (vars в worker/wrangler.jsonc), по умолчанию https://nickgbar.github.io/VibeMarket/

import {
  DEFAULT_SITE, LANGS, OS_NAMES, VERSION, createCatalog, createHandler, createTools,
  DISCLAIMER, appDisclaimer, failure, installHint, mb, pickFile, readOnly, reply, resolveApp,
} from '../scripts/mcp-core.mjs';

const MAX_BODY = 256 * 1024;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};
const ARCHS = ['arm64', 'x64', 'x86'];

const INSTRUCTIONS = 'VibeMarket is a curated catalog of free, open-source apps with no ads or trackers. Use find_alternative when the user wants a free replacement for a paid or proprietary product, search_apps for other questions, get_app for details and get_download_links for direct installer links. This server runs remotely and cannot save files to the user\'s device: give the user the link from get_download_links together with its SHA-256 so they can check the file, and the install hint. Apps marked as third-party come from the community sandbox and are not vetted. ' + DISCLAIMER;

// Только файлы из релизов того же репозитория, как на странице: даже если apps.json подменили
const releaseOf = (app, url) => url.toLowerCase().startsWith(`https://github.com/${app.repo}/releases/download/`.toLowerCase()) && !/["'<>\s]/.test(url);

function linksTool(catalog) {
  return {
    name: 'get_download_links',
    title: 'Download links',
    description: 'Direct download links to an app\'s installers in its GitHub releases, with file size and the SHA-256 checksum GitHub published. Give a platform (and processor) to get the one recommended file, or leave it out to get the best file for every system. Nothing is downloaded by this server.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'App id or name.' },
        platform: { type: 'string', enum: Object.keys(OS_NAMES), description: 'Target system: mac, win, linux or android. Default: all systems.' },
        arch: { type: 'string', enum: ARCHS, description: 'Processor: arm64 (Apple Silicon, ARM), x64 (Intel, AMD) or x86. Default: the most common build.' },
      },
      required: ['app'],
    },
    annotations: readOnly,
    async run(args) {
      const data = await catalog();
      const app = resolveApp(data, args.app || '');
      if (!app) return failure(`No app matches "${args.app}". Try search_apps first.`);
      const systems = args.platform ? [args.platform] : Object.keys(app.downloads || {});
      const links = systems.flatMap(os => {
        const release = app.downloads?.[os];
        const file = pickFile(release, os, args.arch || null);
        if (!file || !releaseOf(app, file.url)) return [];
        return [{
          platform: os, system: OS_NAMES[os] || os, arch: file.arch, version: release.tag, name: file.name, url: file.url, size: file.size,
          sha256: file.sha256 || null, install: installHint(file.kind, file.name),
        }];
      });
      if (!links.length) {
        const where = app.links.web ? `It runs in the browser: ${app.links.web}` : app.links.site ? `The project offers downloads on its website: ${app.links.site}`
          : `See the repository: ${app.links.repo}`;
        const target = args.platform ? ` for ${OS_NAMES[args.platform] || args.platform}` : '';
        return reply(`${app.name} has no ready-made file${target} in its GitHub releases. ${where}`, { app: app.id, links: [] });
      }
      const text = [
        `${app.name}: direct links from ${app.links.repo}/releases`,
        '',
        ...links.map(l => `- ${l.system} (${l.arch}), ${l.version}: [${l.name}](${l.url}), ${mb(l.size)}\n  SHA-256: ${l.sha256 || 'not published by GitHub for this file'}\n  To install: ${l.install}`),
        '',
        'Tell the user to compare the SHA-256 of the downloaded file with the one above (macOS/Linux: shasum -a 256 FILE; Windows: certutil -hashfile FILE SHA256) and to install it themselves.',
        '',
        appDisclaimer(app.name),
      ].join('\n');
      return reply(text, { app: app.id, links, disclaimer: appDisclaimer(app.name) });
    },
  };
}

// search и fetch в том виде, который ждёт ChatGPT: ответ — одна строка JSON в текстовом блоке
function chatgptTools(catalog, shared) {
  return [
    {
      name: 'search',
      title: 'Search (ChatGPT format)',
      description: 'Search the VibeMarket catalog of free, open-source apps. Returns a list of apps with id, title and URL; use fetch with an id for full details.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords or the name of a paid product to replace.' } }, required: ['query'] },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const results = shared.ranked(args.query || '', data).slice(0, 10).map(app => ({ id: app.id, title: `${app.name}: ${app.description.en}`, url: app.page.en }));
        return reply(JSON.stringify({ results }));
      },
    },
    {
      name: 'fetch',
      title: 'Fetch an app (ChatGPT format)',
      description: 'Full details of one app from the VibeMarket catalog by the id that search returned.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'App id from search.' } }, required: ['id'] },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const app = resolveApp(data, args.id || '');
        if (!app) return failure(`No app with id "${args.id}".`);
        const { text } = shared.details(app, 'en', data);
        return reply(JSON.stringify({ id: app.id, title: app.name, text, url: app.page.en, metadata: { license: app.license, stars: app.stars, repo: app.links.repo } }));
      },
    },
  ];
}

// Сервер собирается при первом запросе: адрес сайта приходит из env
let server = null;
function serverFor(env) {
  if (server) return server;
  const site = (env?.VIBEMARKET_URL || DEFAULT_SITE).replace(/\/?$/, '/');
  const catalog = createCatalog({ site, maxAge: 600e3 });
  const shared = createTools({ catalog, downloadTool: 'get_download_links' });
  const tools = [...shared.tools, linksTool(catalog), ...chatgptTools(catalog, shared)];
  server = { site, receive: createHandler({ tools, instructions: INSTRUCTIONS, log: (...args) => console.error('[vibemarket]', ...args) }) };
  return server;
}

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...headers } });
const rpcFail = (status, code, message) => json({ jsonrpc: '2.0', id: null, error: { code, message } }, status);

async function mcp(request, env) {
  if (request.method === 'GET' || request.method === 'DELETE') {
    // Без сессий и без потока событий от сервера: так разрешает спецификация Streamable HTTP
    return new Response('This MCP server answers POST requests only (stateless Streamable HTTP).', { status: 405, headers: { Allow: 'POST, OPTIONS', ...CORS } });
  }
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS', ...CORS } });
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return rpcFail(413, -32600, 'Request too large');
  const body = await request.text();
  if (body.length > MAX_BODY) return rpcFail(413, -32600, 'Request too large');
  let msg;
  try { msg = JSON.parse(body); } catch { return rpcFail(400, -32700, 'Parse error'); }
  const { receive } = serverFor(env);
  const batch = Array.isArray(msg);
  const answers = (await Promise.all((batch ? msg : [msg]).map(receive))).filter(Boolean);
  // Уведомления и ответы клиента: принято, отвечать нечем
  if (!answers.length) return new Response(null, { status: 202, headers: CORS });
  return json(batch ? answers : answers[0]);
}

function about(request, env) {
  const url = new URL('/mcp', request.url).href;
  const text = [
    `VibeMarket MCP server ${VERSION}`,
    '',
    'Free, open-source apps with no ads or trackers: search the catalog, find a free replacement for a paid app, get verified download links.',
    '',
    `MCP endpoint (Streamable HTTP, no sign-in): ${url}`,
    '',
    `claude.ai: Settings → Connectors → Add custom connector → ${url}`,
    `ChatGPT: turn on Developer mode in the settings, then add a connector with this URL and no authentication`,
    `Claude Code: claude mcp add --transport http vibemarket ${url}`,
    '',
    `Catalog: ${serverFor(env).site}  ·  Languages: ${LANGS.join(', ')}  ·  Source: https://github.com/NickGBar/VibeMarket`,
  ].join('\n');
  return new Response(`${text}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (pathname === '/mcp' || pathname === '/mcp/') return mcp(request, env);
    if (pathname === '/' && request.method === 'POST') return mcp(request, env); // клиенты, которым дали адрес без /mcp
    if (pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) return about(request, env);
    return new Response('Not found\n', { status: 404, headers: CORS });
  },
};
