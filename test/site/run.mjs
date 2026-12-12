// Проверка сборки сайта: страницы «Бесплатная замена …», их ссылки и разметка, отпечатки для IndexNow
// и отправка уведомлений на поддельный сервер IndexNow.
//   npm test
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INDEXNOW_KEY, changedURLs, submit } from '../../scripts/indexnow.mjs';

const REPO = new URL('../../', import.meta.url).pathname;
const TMP = mkdtempSync(join(tmpdir(), 'vibemarket-site-'));
const SITE = 'https://example.github.io/VibeMarket/';
const LANGS = ['ru', 'en', 'es', 'zh'];
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};
const build = dir => execFileSync('node', [join(REPO, 'scripts/build-site.mjs'), dir], { env: { ...process.env, SITE_URL: SITE }, stdio: 'ignore' });
const read = (dir, file) => readFileSync(join(dir, file), 'utf8');
// Адрес сайта → файл сборки
const fileOf = (dir, url) => {
  const path = new URL(url, SITE).pathname.replace(/^\/VibeMarket\//, '');
  return join(dir, path.endsWith('/') || path === '' ? `${path}index.html` : path);
};

try {
  const A = join(TMP, 'a');
  build(A);
  const data = JSON.parse(read(A, 'apps.json'));
  const products = [...new Set(data.apps.flatMap(a => a.replaces))];
  const slug = p => p.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  check(`есть платные продукты для страниц замен (${products.length})`, products.length >= 30);

  const missing = LANGS.flatMap(lang => products.flatMap(p => ['index.html', 'index.md'].map(f => `${lang}/alternatives/${slug(p)}/${f}`))).filter(f => !existsSync(join(A, f)));
  check('страница и Markdown на каждый продукт и язык', !missing.length, missing.slice(0, 5).join(', '));
  check('общий список замен на каждом языке', LANGS.every(l => existsSync(join(A, `${l}/alternatives/index.html`)) && existsSync(join(A, `${l}/alternatives/index.md`))));

  const page = read(A, 'ru/alternatives/adobe-photoshop/index.html');
  const apps = data.apps.filter(a => a.replaces.includes('Adobe Photoshop')).sort((a, b) => b.stars - a.stars);
  check('Photoshop: заголовок и прямой ответ с самым популярным приложением', page.includes('<h1 class="large-title">Бесплатная замена Adobe Photoshop</h1>') && page.includes(`— ${apps[0].name} (★`), apps[0]?.name);
  check('Photoshop: все замены в порядке популярности', apps.map(a => page.indexOf(`id="${a.id}"`)).every((i, k, all) => i > 0 && (k === 0 || i > all[k - 1])));
  check('Photoshop: канонический адрес и hreflang', page.includes(`<link rel="canonical" href="${SITE}ru/alternatives/adobe-photoshop/">`) && LANGS.every(l => page.includes(`hreflang="${l}" href="${SITE}${l}/alternatives/adobe-photoshop/"`)) && page.includes('hreflang="x-default"'));
  const ld = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  const types = ld.flat().map(x => x['@type']);
  check('Photoshop: разметка ItemList и FAQPage', types.includes('ItemList') && types.includes('FAQPage'), types.join());
  const list = ld.flat().find(x => x['@type'] === 'ItemList');
  check('ItemList: приложения со ссылками на свои страницы', list.itemListElement.length === apps.length && list.itemListElement.every((x, i) => x.url === `${SITE}ru/app/${apps[i].id}/`));
  check('страница без скрипта витрины', !/<script src=/.test(page) && !page.includes('vibemarket:pages'));
  check('прямые ссылки на файлы — только релизы GitHub', [...page.matchAll(/href="(https:\/\/github\.com\/[^"]+\/releases\/download\/[^"]+)"/g)].length > 0
    && [...page.matchAll(/href="(https?:[^"]+)"/g)].map(m => m[1]).every(u => u.startsWith(SITE) || u.startsWith('https://github.com/')));

  // Все внутренние ссылки страниц замен ведут на существующие страницы
  const broken = new Set();
  for (const lang of LANGS) for (const p of products) {
    const html = read(A, `${lang}/alternatives/${slug(p)}/index.html`);
    for (const [, href] of html.matchAll(/href="([^"#]+)"/g)) {
      const url = new URL(href, SITE);
      if (url.origin === new URL(SITE).origin && !existsSync(fileOf(A, url.href))) broken.add(href);
    }
  }
  check('внутренние ссылки страниц замен не битые', !broken.size, [...broken].slice(0, 5).join(', '));

  const single = read(A, 'ru/alternatives/notion/index.html');
  check('одна замена: «бесплатная программа» в единственном числе', /— бесплатная программа с открытым/.test(single) && !single.includes('Ещё варианты'));
  const zed = read(A, 'ru/app/photocraft/index.html');
  check('страница приложения ссылается на страницы замен', zed.includes('href="../../../ru/alternatives/adobe-photoshop/"'));
  check('подвал витрины ведёт на список замен своего языка', read(A, 'es/index.html').includes('<p id="alt-index-wrap"><a id="alt-index" class="foot-link" href="/VibeMarket/es/alternatives/"'));
  const llms = read(A, 'llms.txt');
  check('llms.txt: раздел со страницами замен', llms.includes('## Free alternatives to paid apps') && llms.includes(`${SITE}en/alternatives/adobe-photoshop/index.md`));
  const md = read(A, 'en/alternatives/adobe-photoshop/index.md');
  check('Markdown страницы замены: ответ, файлы и SHA-256', md.startsWith('# Free alternatives to Adobe Photoshop') && /SHA-256 [0-9a-f]{64}/.test(md));

  const sitemap = read(A, 'sitemap.xml');
  const locs = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]));
  check('sitemap.xml: страницы замен и списки', products.every(p => locs.has(`${SITE}en/alternatives/${slug(p)}/`)) && LANGS.every(l => locs.has(`${SITE}${l}/alternatives/`)));

  // IndexNow
  check('файл ключа IndexNow в корне сайта', read(A, `${INDEXNOW_KEY}.txt`) === INDEXNOW_KEY);
  const prints = JSON.parse(read(A, 'indexnow.json'));
  const printed = Object.keys(prints);
  check('отпечатки: все страницы сайта кроме корня', printed.length === locs.size - 1 && printed.every(u => locs.has(u)), `${printed.length} из ${locs.size}`);
  const B = join(TMP, 'b');
  build(B);
  check('отпечатки одинаковые у двух сборок', read(B, 'indexnow.json') === read(A, 'indexnow.json'));

  const changed = changedURLs({ a: '1', b: '2', c: '3' }, { a: '1', b: 'x' });
  check('changedURLs: новые и изменившиеся', changed.join() === 'b,c');
  check('changedURLs: без прошлых отпечатков — все', changedURLs(prints, {}).length === printed.length);

  const got = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; }).on('end', () => { got.push({ method: req.method, type: req.headers['content-type'], body: JSON.parse(body) }); res.writeHead(202); res.end(); });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const endpoint = `http://127.0.0.1:${server.address().port}/indexnow`;
  const results = await submit([`${SITE}en/`, `${SITE}en/alternatives/notion/`, 'https://evil.example/x'], { site: SITE, endpoint });
  server.close();
  const sent = got[0]?.body;
  check('submit: POST JSON на IndexNow', got.length === 1 && got[0].method === 'POST' && /application\/json/.test(got[0].type) && results[0].status === 202);
  check('submit: host, ключ и адрес файла ключа', sent?.host === 'example.github.io' && sent.key === INDEXNOW_KEY && sent.keyLocation === `${SITE}${INDEXNOW_KEY}.txt`, JSON.stringify(sent));
  check('submit: чужие адреса не отправляет', sent?.urlList.length === 2 && !sent.urlList.some(u => u.includes('evil')));
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\nОшибок: ${failures}` : '\nВсе проверки пройдены');
process.exit(failures ? 1 : 0);
