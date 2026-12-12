#!/usr/bin/env node
// MCP-сервер VibeMarket. Даёт ИИ-агентам (Claude Code, Claude Desktop, Cursor и другим) искать по каталогу,
// подбирать бесплатную замену платным программам и скачивать нужный файл для этого компьютера с проверкой SHA-256.
// Работает у пользователя на компьютере через stdio, без зависимостей, и читает apps.json с сайта VibeMarket.
//
//   claude mcp add vibemarket -- npx -y vibemarket-mcp
//
// Установщики сервер не запускает: он только скачивает и проверяет файл, установку делает человек.
//
// VIBEMARKET_URL             адрес сайта, по умолчанию https://nickgbar.github.io/VibeMarket/
// VIBEMARKET_DATA            локальный apps.json вместо сайта: для разработки и тестов
// VIBEMARKET_DOWNLOAD_ORIGIN откуда разрешено скачивать, по умолчанию https://github.com/; подменяют только тесты
//
// Поиск, ответы и протокол общие с удалённым сервером в Cloudflare (worker/index.mjs): они в scripts/mcp-core.mjs.

import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_SITE, DISCLAIMER, OS_NAMES, appDisclaimer, createCatalog, createHandler, createTools, failure, fetchOk, installHint, mb, pickFile, reply, resolveApp } from './mcp-core.mjs';

const SITE = (process.env.VIBEMARKET_URL || DEFAULT_SITE).replace(/\/?$/, '/');
const DATA = process.env.VIBEMARKET_DATA || '';
const ORIGIN = (process.env.VIBEMARKET_DOWNLOAD_ORIGIN || 'https://github.com/').replace(/\/?$/, '/');
// Этот компьютер: система и процессор известны точно, без догадок, как в браузере
const HERE = {
  os: { darwin: 'mac', win32: 'win', linux: 'linux', android: 'android' }[process.platform] || null,
  arch: { arm64: 'arm64', x64: 'x64', ia32: 'x86' }[process.arch] || null,
};
const log = (...args) => console.error('[vibemarket]', ...args);
const catalog = createCatalog({ site: SITE, load: DATA && (() => readFile(DATA, 'utf8')) });

/* ---------- Скачивание ---------- */

const expandHome = path => path.replace(/^~(?=$|[/\\])/, homedir());
const defaultDir = () => (existsSync(join(homedir(), 'Downloads')) ? join(homedir(), 'Downloads') : homedir());
// Не перезаписываем чужие файлы: Zed.dmg → Zed (2).dmg
function freePath(dir, name) {
  const ext = name.toLowerCase().endsWith('.tar.gz') ? '.tar.gz' : extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let path = join(dir, name);
  for (let n = 2; existsSync(path) || existsSync(`${path}.part`); n++) path = join(dir, `${stem} (${n})${ext}`);
  return path;
}

async function download(args) {
  const data = await catalog();
  const app = resolveApp(data, args.app || '');
  if (!app) return failure(`No app matches "${args.app}". Try search_apps first.`);
  const os = args.platform || HERE.os;
  const arch = args.arch || (os === HERE.os ? HERE.arch : null);
  const release = app.downloads?.[os];
  const file = pickFile(release, os, arch);
  if (!file) {
    const where = app.links.web ? `It runs in the browser: ${app.links.web}` : app.links.site ? `The project offers downloads on its website: ${app.links.site}`
      : `See the repository: ${app.links.repo}`;
    return reply(`${app.name} has no ready-made file for ${OS_NAMES[os] || os || 'this system'} in its GitHub releases. ${where}`);
  }
  // Как и на странице: только релизы того же репозитория, даже если apps.json подменили
  const prefix = `${ORIGIN}${app.repo}/releases/download/`.toLowerCase();
  if (!file.url.toLowerCase().startsWith(prefix) || /["'<>\s]/.test(file.url)) return failure(`Refusing to download ${file.url}: it is not a release of ${app.repo}.`);
  const name = file.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '') || `${app.id}-download`;
  const dir = resolve(args.directory ? expandHome(args.directory) : defaultDir());
  await mkdir(dir, { recursive: true });
  const target = freePath(dir, name);
  const part = `${target}.part`;
  log(`downloading ${file.url} → ${target}`);
  const res = await fetchOk(file.url);
  const hash = createHash('sha256');
  let size = 0;
  const out = createWriteStream(part);
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      size += chunk.length;
      if (!out.write(chunk)) await once(out, 'drain');
    }
    await new Promise((ok, fail) => out.end(err => (err ? fail(err) : ok())));
  } catch (e) {
    out.destroy();
    await rm(part, { force: true });
    throw e;
  }
  const digest = hash.digest('hex');
  if (file.sha256 && digest !== file.sha256) {
    await rm(part, { force: true });
    return failure(`Checksum mismatch for ${file.name}: expected SHA-256 ${file.sha256}, got ${digest}. The file was deleted.`);
  }
  await rename(part, target);
  const hint = installHint(file.kind, target.split(/[/\\]/).pop());
  const result = { app: app.id, file: target, size, version: release.tag, sha256: digest, verified: Boolean(file.sha256), platform: os, arch: file.arch, disclaimer: appDisclaimer(app.name) };
  return reply([
    `Downloaded ${app.name} ${release.tag} for ${OS_NAMES[os] || os}: ${target} (${mb(size)}).`,
    file.sha256 ? `SHA-256 matches the checksum GitHub published for the release: ${digest}.` : `GitHub published no checksum for this file. SHA-256: ${digest}.`,
    `To install: ${hint}`,
    'Nothing was installed or run. Ask the user before opening the installer.',
    appDisclaimer(app.name),
  ].join('\n'), result);
}

/* ---------- Инструменты и протокол ---------- */

const { tools } = createTools({ catalog, here: HERE, downloadTool: 'download_app' });
tools.push(
  {
    name: 'download_app',
    title: 'Download an app',
    description: 'Download the right installer of an app for this computer (or a given platform) straight from its GitHub release and verify its SHA-256. Saves to the Downloads folder by default. Does not install or run anything.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'App id or name.' },
        platform: { type: 'string', enum: Object.keys(OS_NAMES), description: `Target system. Default: this computer (${HERE.os || 'unknown'}).` },
        arch: { type: 'string', enum: ['arm64', 'x64', 'x86'], description: `Processor. Default: this computer (${HERE.arch || 'unknown'}).` },
        directory: { type: 'string', description: 'Folder to save to. Default: ~/Downloads.' },
      },
      required: ['app'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    run: download,
  },
);

const INSTRUCTIONS = 'VibeMarket is a curated catalog of free, open-source apps with no ads or trackers. Use find_alternative when the user wants a free replacement for a paid or proprietary product, search_apps for other questions, get_app for details and download_app to fetch the right installer for this computer. download_app only downloads and verifies the file: never open or run an installer without asking the user. Apps marked as third-party come from the community sandbox and are not vetted. ' + DISCLAIMER;
const receive = createHandler({ tools, instructions: INSTRUCTIONS, log });

/* ---------- MCP поверх stdio ---------- */

const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const pending = new Set();
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', text => {
  if (!text.trim()) return;
  let msg;
  try { msg = JSON.parse(text); } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  for (const one of Array.isArray(msg) ? msg : [msg]) {
    const job = receive(one).then(answer => answer && send(answer));
    pending.add(job);
    job.finally(() => pending.delete(job));
  }
});
// Клиент закрыл ввод: отвечаем на начатые запросы и выходим
input.on('close', async () => {
  await Promise.allSettled([...pending]);
  process.exit(0);
});
log(`ready: ${DATA || `${SITE}apps.json`}, this computer: ${HERE.os || process.platform}/${HERE.arch || process.arch}`);
