// Общее ядро двух MCP-серверов VibeMarket: локального (scripts/mcp.mjs, stdio) и удалённого (worker/index.mjs, Cloudflare).
// Здесь каталог, поиск, тексты ответов, общие инструменты и разбор сообщений JSON-RPC.
// Без зависимостей и без модулей node: — код работает и в Node, и в Cloudflare Workers.

import { pickFile } from './pick-file.mjs';

export const VERSION = '0.3.2';
export const DEFAULT_SITE = 'https://nickgbar.github.io/VibeMarket/';
export const LANGS = ['ru', 'en', 'es', 'zh'];
export const OS_NAMES = { mac: 'macOS', win: 'Windows', linux: 'Linux', android: 'Android' };
export const PLATFORMS = { macos: 'macOS', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iOS', web: 'Web' };
export { pickFile };

/* ---------- Каталог ---------- */

export async function fetchOk(url) {
  const res = await fetch(url, { headers: { 'User-Agent': `vibemarket-mcp/${VERSION}` } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

// apps.json обновляется вместе с сайтом, поэтому держим его в памяти и через maxAge перечитываем.
// load: свой способ прочитать текст каталога (локальный файл в тестах), иначе — apps.json с сайта.
export function createCatalog({ site = DEFAULT_SITE, load, maxAge = 3600e3 } = {}) {
  const url = `${site.replace(/\/?$/, '/')}apps.json`;
  let cache = null;
  return async function catalog() {
    if (cache && Date.now() - cache.at < maxAge) return cache.data;
    const data = JSON.parse(load ? await load() : await (await fetchOk(url)).text());
    if (data.version !== 1 || !Array.isArray(data.apps)) throw new Error('apps.json: unknown format');
    cache = { at: Date.now(), data };
    return data;
  };
}

/* ---------- Поиск ---------- */

export const norm = text => String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ё/g, 'е');
export const termsOf = query => norm(query).split(/[^\p{L}\p{N}+#]+/u).filter(term => term.length > 1);
export const langOf = lang => (LANGS.includes(lang) ? lang : 'en');

// Чем больше слов запроса совпало и чем важнее поле, тем выше приложение. При равенстве решают звёзды.
function score(app, terms, data) {
  const category = data.categories.find(c => c.id === app.category);
  const fields = [
    [10, app.name], [9, app.replaces.join(' ')], [6, `${app.id} ${app.repo}`],
    [4, Object.values(app.description).join(' ')], [3, Object.values(category?.name || {}).join(' ')], [2, Object.values(app.about).join(' ')],
  ].map(([weight, text]) => [weight, norm(text)]);
  let total = 0, matched = 0;
  for (const term of terms) {
    const best = Math.max(0, ...fields.filter(([, text]) => text.includes(term)).map(([weight]) => weight));
    if (best) { total += best; matched++; }
  }
  return matched ? (total * matched) / terms.length : 0;
}
const ranked = (apps, query, data) => apps.map(a => [a, score(a, termsOf(query), data)]).filter(([, s]) => s > 0)
  .sort((x, y) => y[1] - x[1] || y[0].stars - x[0].stars).map(([a]) => a);

const onPlatform = (app, platform) => !platform || app.platforms.includes(PLATFORMS[norm(platform)] || platform);

export function resolveApp(data, query) {
  const q = norm(query);
  return data.apps.find(a => a.id === q) || data.apps.find(a => norm(a.name) === q) || ranked(data.apps, query, data)[0];
}

/* ---------- Ответы ---------- */

export const reply = (text, structured) => ({ content: [{ type: 'text', text }], ...(structured && { structuredContent: structured }) });
export const failure = text => ({ content: [{ type: 'text', text }], isError: true });
export const mb = bytes => `${(bytes / 1024 ** 2).toFixed(1)} MB`;

// Отказ от ответственности, как в подвале сайта и в README: весь каталог — стороннее ПО «как есть».
// Полный текст идёт в карточку приложения и в ответы со ссылками и файлами, короткий — под списками.
export const DISCLAIMER = 'All apps in the VibeMarket catalog, collections and sandbox are third-party software made and released by their own authors, not by VibeMarket. VibeMarket and this MCP server provide the information and download links "AS IS", without warranty of any kind, and are not responsible for the security, operation or content of third-party software, or for the consequences of installing and using it. Tell the user to check the source code, the author and the license before installing.';
export const appDisclaimer = name => `Disclaimer: ${name} is third-party software made by its own authors, not by VibeMarket. VibeMarket provides this information and these links "AS IS", without warranty of any kind, and is not responsible for the app's security, operation or content, or for the consequences of installing and using it. Check the source code, the author and the license before installing.`;
const LIST_NOTE = 'All listed apps are third-party software, provided "AS IS" without warranty; VibeMarket is not responsible for their security, operation or content.';

export const HINTS = {
  dmg: 'Open the .dmg and drag the app to Applications. If macOS blocks the first launch, allow it in System Settings → Privacy & Security.',
  pkg: 'Open the .pkg to run the installer.',
  exe: 'Run the installer.', msi: 'Run the .msi installer.', msix: 'Open the .msix package to install it.',
  appimage: 'Make it executable (chmod +x) and run it.', run: 'Make it executable (chmod +x) and run it.',
  deb: 'Install it with: sudo apt install ./FILE', rpm: 'Install it with: sudo dnf install ./FILE', flatpak: 'Install it with: flatpak install ./FILE',
  apk: 'Copy it to the Android device and open it there; Android will ask to allow installs from this source.',
  zip: 'Unpack the archive and run the app inside.', tar: 'Unpack the archive and run the app inside.', '7z': 'Unpack the archive and run the app inside.',
};
export const installHint = (kind, name) => (HINTS[kind] || 'Open the file to install the app.').replace('FILE', name);

// Как подключить MCP-сервер самого приложения: пусть агент предложит это человеку
function agentLines(app) {
  const a = app.agent;
  if (!a) return [];
  return [
    'Works with AI agents: the app has its own MCP server from its authors.',
    a.warn ? 'Warning: this gives the agent access to the user\'s password vault. Only connect it if the user explicitly wants that.' : '',
    a.install ? `Install the server: ${a.install}` : '',
    a.cliFor ? `Needs the ${a.cli.split(' ')[0]} command-line tool from the app's GitHub release (builds exist for ${a.cliFor.map(os => OS_NAMES[os] || os).join(', ')}).` : '',
    a.claudeCode ? `Connect in Claude Code: ${a.claudeCode}` : a.guide ? `Setup takes a few steps; it starts with: ${a.guide}` : '',
    a.url ? `Remote server URL: ${a.url}` : '',
    a.docs ? `Authors' guide: ${a.docs}` : '',
    'Adding an MCP server changes the user\'s agent configuration: ask before doing it.',
  ].filter(Boolean);
}

/* ---------- Инструменты ---------- */

export const langProp = { type: 'string', enum: LANGS, description: 'Language of app descriptions: ru, en, es or zh. Default en.' };
const platformProp = { type: 'string', enum: Object.keys(PLATFORMS), description: 'Only apps for this platform.' };
const limitProp = { type: 'integer', minimum: 1, maximum: 50, description: 'How many apps to return. Default 10.' };
export const readOnly = { readOnlyHint: true, openWorldHint: true };

// here: система и процессор компьютера, на котором работает сервер. У удалённого сервера их нет,
// и фраза «скачать для этого компьютера» в ответах не появляется.
// downloadTool: имя инструмента, который выдаёт файл: download_app локально, get_download_links удалённо.
export function createTools({ catalog, here = {}, downloadTool }) {
  const downloadableHere = app => Boolean(here.os && pickFile(app.downloads?.[here.os], here.os, here.arch));
  const brief = (app, lang, data) => ({
    id: app.id,
    name: app.name,
    description: app.description[lang],
    category: data.categories.find(c => c.id === app.category)?.name[lang] || app.category,
    license: app.license,
    stars: app.stars,
    platforms: app.platforms,
    replaces: app.replaces,
    page: app.page[lang],
    downloadForThisComputer: downloadableHere(app),
    downloadsFor: Object.keys(app.downloads || {}),
    worksWithAgents: Boolean(app.agent),
    thirdParty: app.thirdParty,
  });
  const line = b => `- **${b.name}** (id: ${b.id}): ${b.description} ${b.category} · ${b.license} · ★ ${b.stars.toLocaleString('en-US')} · ${b.platforms.join(', ') || 'see page'}`
    + `${b.replaces.length ? ` · replaces ${b.replaces.join(', ')}` : ''}${b.thirdParty ? ' · third-party sandbox app, not vetted' : ''}`
    + `${b.worksWithAgents ? ' · works with AI agents: has its own MCP server' : ''}${b.downloadForThisComputer ? ' · one-click download for this computer' : ''}\n  ${b.page}`;
  const list = (title, apps, lang, data) => {
    const items = apps.map(a => brief(a, lang, data));
    return reply(items.length ? `${title}\n\n${items.map(line).join('\n')}\n\n${LIST_NOTE}` : `${title}\n\nNothing found.`, { apps: items, ...(items.length && { disclaimer: LIST_NOTE }) });
  };

  // Полное описание приложения: его отдают get_app и fetch удалённого сервера
  function details(app, lang, data) {
    const b = brief(app, lang, data);
    const files = Object.entries(app.downloads || {}).map(([os, rel]) => `${OS_NAMES[os] || os} (${rel.tag}): ${rel.files.map(f => `${f.name} [${f.arch}, ${mb(f.size)}]`).join(', ')}`);
    const text = [
      `**${app.name}** (id: ${app.id}), ${b.category}, ${app.license}, ★ ${app.stars.toLocaleString('en-US')}`,
      app.about[lang],
      `Platforms: ${app.platforms.join(', ') || 'see page'}.${app.replaces.length ? ` Replaces: ${app.replaces.join(', ')}.` : ''}`,
      app.thirdParty ? 'Third-party sandbox app: published by community vote, not vetted by the maintainer.' : '',
      `Page: ${app.page[lang]}`, `Repository: ${app.links.repo}`, app.links.web ? `Web version: ${app.links.web}` : '', app.links.site ? `Website: ${app.links.site}` : '',
      files.length ? `Files:\n${files.map(f => `- ${f}`).join('\n')}` : 'No ready-made files in GitHub releases.',
      files.length && downloadTool ? `${downloadTool} gives ${b.downloadForThisComputer ? 'the right file for this computer' : 'the file for a chosen system'} with its SHA-256.` : '',
      ...agentLines(app),
      appDisclaimer(app.name),
    ].filter(Boolean).join('\n');
    return { text, structured: { ...b, about: app.about[lang], links: app.links, downloads: app.downloads, screenshots: (app.screenshots || []).map(x => x.url), disclaimer: appDisclaimer(app.name) } };
  }

  const tools = [
    {
      name: 'search_apps',
      title: 'Search VibeMarket',
      description: 'Search the VibeMarket catalog of free, open-source apps with no ads or trackers by keywords, category, platform or collection. Categories: dev, design, work, media, privacy, ai, games. Collections: adobe, google, microsoft, subs, agents. Set agent to true for apps that ship their own MCP server, so an agent can work inside them.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, e.g. "photo editor" or "password manager".' }, category: { type: 'string' }, platform: platformProp, collection: { type: 'string' }, agent: { type: 'boolean', description: 'Only apps with their own MCP server from the authors.' }, lang: langProp, limit: limitProp } },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const lang = langOf(args.lang);
        const collection = args.collection && data.collections.find(c => c.id === norm(args.collection));
        let apps = data.apps.filter(a => (!args.category || a.category === args.category) && onPlatform(a, args.platform) && (!collection || collection.apps.includes(a.id)) && (!args.agent || a.agent));
        apps = termsOf(args.query || '').length ? ranked(apps, args.query, data) : apps.sort((x, y) => y.stars - x.stars);
        return list(`VibeMarket: ${apps.length} match${apps.length === 1 ? '' : 'es'}.`, apps.slice(0, args.limit || 10), lang, data);
      },
    },
    {
      name: 'find_alternative',
      title: 'Find a free alternative',
      description: 'Find free, open-source replacements for a paid or proprietary product such as Photoshop, Notion, Slack, Google Photos or Microsoft Office.',
      inputSchema: { type: 'object', properties: { product: { type: 'string', description: 'The product to replace, e.g. "Photoshop" or "Notion".' }, platform: platformProp, lang: langProp, limit: limitProp }, required: ['product'] },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const lang = langOf(args.lang);
        const q = norm(args.product);
        const direct = data.apps.filter(a => onPlatform(a, args.platform) && a.replaces.some(r => norm(r).includes(q) || q.includes(norm(r))));
        if (direct.length) return list(`Free, open-source replacements for ${args.product}:`, direct.sort((x, y) => y.stars - x.stars).slice(0, args.limit || 10), lang, data);
        const apps = ranked(data.apps.filter(a => onPlatform(a, args.platform)), args.product, data).slice(0, args.limit || 5);
        return list(`VibeMarket has no curated replacement for ${args.product}. Closest matches by keywords:`, apps, lang, data);
      },
    },
    {
      name: 'get_app',
      title: 'App details',
      description: 'Full details about one app: description, platforms, license, stars, what it replaces, links and the files available for download with sizes and SHA-256.',
      inputSchema: { type: 'object', properties: { app: { type: 'string', description: 'App id or name, e.g. "zed" or "Zed".' }, lang: langProp }, required: ['app'] },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const app = resolveApp(data, args.app);
        if (!app) return failure(`No app matches "${args.app}". Try search_apps.`);
        const { text, structured } = details(app, langOf(args.lang), data);
        return reply(text, structured);
      },
    },
    {
      name: 'recent_updates',
      title: 'Fresh releases',
      description: 'Apps in the catalog that published a new release recently, newest first.',
      inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 90, description: 'Look back this many days. Default 14.' }, lang: langProp, limit: limitProp } },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const lang = langOf(args.lang);
        const since = Date.now() - (args.days || 14) * 864e5;
        const fresh = data.apps.flatMap(app => {
          const rel = Object.values(app.downloads || {}).filter(r => r.date).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
          return rel && Date.parse(rel.date) >= since ? [{ app, rel }] : [];
        }).sort((a, b) => Date.parse(b.rel.date) - Date.parse(a.rel.date)).slice(0, args.limit || 10);
        const items = fresh.map(({ app, rel }) => ({ ...brief(app, lang, data), version: rel.tag, released: rel.date }));
        const text = items.length ? items.map(i => `- **${i.name}** ${i.version}, ${i.released.slice(0, 10)}: ${i.description}\n  ${i.page}`).join('\n') : 'No new releases in this period.';
        return reply(`Releases in the last ${args.days || 14} days:\n\n${text}`, { apps: items });
      },
    },
    {
      name: 'list_collections',
      title: 'Collections and categories',
      description: 'The curated collections (Instead of Adobe, Google, Microsoft, subscriptions; Works with AI agents) and categories of the catalog, with the apps in each collection.',
      inputSchema: { type: 'object', properties: { lang: langProp } },
      annotations: readOnly,
      async run(args) {
        const data = await catalog();
        const lang = langOf(args.lang);
        const name = id => data.apps.find(a => a.id === id)?.name || id;
        const text = [
          ...data.collections.map(c => `**${c.title[lang]}** (collection: ${c.id}): ${c.apps.map(name).join(', ')}`),
          '', `Categories: ${data.categories.map(c => `${c.name[lang]} (${c.id})`).join(', ')}.`,
          `Catalog updated ${data.updated || 'unknown'}, ${data.apps.length} apps. Site: ${data.site}`,
        ].join('\n');
        return reply(text, { collections: data.collections, categories: data.categories });
      },
    },
  ];
  return { tools, details, ranked: (query, data) => ranked(data.apps, query, data) };
}

/* ---------- JSON-RPC ---------- */

const rpcError = (code, message) => Object.assign(new Error(message), { code });

// Один обработчик сообщений для обоих транспортов. Возвращает ответ JSON-RPC или null для уведомлений
// и ответов клиента: на них по протоколу не отвечают. log — куда писать ошибки инструментов.
export function createHandler({ tools, instructions, log = () => {} }) {
  async function handle(msg) {
    switch (msg.method) {
      case 'initialize': {
        const requested = msg.params?.protocolVersion;
        return {
          protocolVersion: /^\d{4}-\d{2}-\d{2}$/.test(requested || '') ? requested : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'vibemarket', title: 'VibeMarket', version: VERSION },
          instructions,
        };
      }
      case 'ping': return {};
      case 'tools/list': return { tools: tools.map(({ run, ...tool }) => tool) };
      case 'tools/call': {
        const tool = tools.find(t => t.name === msg.params?.name);
        if (!tool) throw rpcError(-32602, `Unknown tool: ${msg.params?.name}`);
        try {
          return await tool.run(msg.params.arguments || {});
        } catch (e) {
          log(`${tool.name}: ${e.message}`);
          return failure(`Error: ${e.message}`);
        }
      }
      default: throw rpcError(-32601, `Method not found: ${msg.method}`);
    }
  }
  return async function receive(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return null; // ответы клиента и мусор
    if (msg.id === undefined || msg.id === null) return null; // уведомления: initialized, cancelled
    try {
      return { jsonrpc: '2.0', id: msg.id, result: await handle(msg) };
    } catch (e) {
      return { jsonrpc: '2.0', id: msg.id, error: { code: e.code || -32603, message: e.message } };
    }
  };
}
