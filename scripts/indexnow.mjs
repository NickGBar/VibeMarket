// IndexNow: сообщает Bing, Яндексу и другим поисковикам об изменившихся страницах сразу после публикации сайта.
// Bing питает поиск ChatGPT и Copilot, Яндекс — Алису, поэтому новые страницы попадают к ИИ-ассистентам за дни,
// а не за месяцы. Аккаунты не нужны: владение сайтом подтверждает файл ключа в корне сайта ({ключ}.txt).
//
// Сборка (scripts/build-site.mjs) кладёт в _site/indexnow.json отпечатки смысла страниц. Публикация сравнивает
// их с отпечатками сайта, который ещё висит в интернете, и отправляет только новые и изменившиеся адреса:
//
//   node scripts/indexnow.mjs snapshot prev.json        до публикации: отпечатки текущего сайта
//   node scripts/indexnow.mjs submit _site prev.json    после публикации: отправить изменения
//   node scripts/indexnow.mjs submit _site prev.json --dry-run
//
// SITE_URL — адрес сайта, по умолчанию homepage из package.json. INDEXNOW_ENDPOINT подменяют только тесты.

import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Ключ публичный по замыслу протокола: он лежит на сайте открытым файлом
export const INDEXNOW_KEY = '83ea3efa41cb102f21fa0be9c7f98ffa';
const BATCH = 10000; // предел IndexNow на один запрос

// Какие адреса сообщить: новые и с другим отпечатком. Если прошлых отпечатков нет, сообщаем все.
export function changedURLs(next, prev = {}) {
  return Object.keys(next).filter(url => prev[url] !== next[url]);
}

export async function submit(urls, { site, endpoint = 'https://api.indexnow.org/indexnow', key = INDEXNOW_KEY } = {}) {
  const base = new URL(String(site).replace(/\/?$/, '/'));
  const own = urls.filter(url => url.startsWith(base.href));
  const results = [];
  for (let i = 0; i < own.length; i += BATCH) {
    const urlList = own.slice(i, i + BATCH);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: base.host, key, keyLocation: new URL(`${key}.txt`, base).href, urlList }),
    });
    results.push({ count: urlList.length, status: res.status, body: (await res.text()).slice(0, 300) });
  }
  return results;
}

async function main([command, ...args]) {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const site = String(process.env.SITE_URL || pkg.homepage).replace(/\/?$/, '/');
  if (command === 'snapshot') {
    let prev = {};
    try {
      const res = await fetch(new URL('indexnow.json', site), { headers: { 'Cache-Control': 'no-cache' } });
      if (res.ok) prev = await res.json();
      else console.log(`indexnow.json на сайте: HTTP ${res.status}, считаем, что прошлых отпечатков нет`);
    } catch (e) {
      console.log(`indexnow.json на сайте не прочитался (${e.message}), считаем, что прошлых отпечатков нет`);
    }
    await writeFile(args[0], JSON.stringify(prev));
    console.log(`Отпечатков на сайте: ${Object.keys(prev).length}`);
    return;
  }
  if (command === 'submit') {
    const [dir, prevFile] = args;
    const next = JSON.parse(await readFile(`${dir}/indexnow.json`, 'utf8'));
    const prev = prevFile ? JSON.parse(await readFile(prevFile, 'utf8').catch(() => '{}')) : {};
    const urls = changedURLs(next, prev);
    console.log(`Страниц: ${Object.keys(next).length}, новых и изменившихся: ${urls.length}`);
    if (!urls.length) return;
    if (args.includes('--dry-run')) { console.log(urls.join('\n')); return; }
    const results = await submit(urls, { site, endpoint: process.env.INDEXNOW_ENDPOINT || undefined });
    for (const r of results) console.log(`IndexNow: ${r.count} адресов → HTTP ${r.status}${r.body ? ` ${r.body}` : ''}`);
    // 200 и 202 — приняли. Остальное не роняет публикацию: сайт уже вышел, поисковики найдут его по sitemap.xml
    if (results.some(r => r.status !== 200 && r.status !== 202)) console.log('::warning::IndexNow не принял уведомление, подробности выше');
    return;
  }
  console.error('Использование: indexnow.mjs snapshot <prev.json> | submit <site-dir> <prev.json> [--dry-run]');
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main(process.argv.slice(2));
