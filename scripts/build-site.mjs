// Сборка сайта для GitHub Pages. Копирует файлы и создаёт для каждого приложения страницу на четырёх языках
// (ru/app/zed/, en/app/zed/, ...), а ещё sitemap.xml и 404.html, чтобы поисковики видели приложения
// по отдельным адресам.
//
// Рядом лежит apps.json: весь каталог в машиночитаемом виде, с текстами на четырёх языках, подборками и файлами
// для скачивания. Его читает MCP-сервер (scripts/mcp.mjs), им может пользоваться кто угодно.
//
// Исходный index.html остаётся одним файлом. Страницы — его копии с заголовком и описанием на языке страницы,
// разметкой schema.org, переводом интерфейса и текстом о приложении. Скрипт страницы потом заменяет этот текст
// живым интерфейсом, а поисковик без JavaScript видит его как есть. Общие стили и скрипт выносятся
// в assets/ с хешем в имени: браузер скачивает их один раз на весь сайт.
//
//   node scripts/build-site.mjs _site
//   SITE_URL=https://nickgbar.github.io/VibeMarket/ node scripts/build-site.mjs _site
//
// Подтвердить сайт в Google Search Console и Яндекс Вебмастере можно двумя способами: положить их HTML-файл
// (google….html, yandex_….html) в корень репозитория — он попадёт в корень сайта, — или задать GOOGLE_SITE_VERIFICATION
// и YANDEX_VERIFICATION, тогда метатеги появятся на главной.

import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { INDEXNOW_KEY } from './indexnow.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = new URL(`${process.argv[2] || '_site'}/`, `file://${process.cwd()}/`).pathname;
const pkg = JSON.parse(await readFile(`${ROOT}package.json`, 'utf8'));
const SITE = new URL(String(process.env.SITE_URL || pkg.homepage).replace(/\/?$/, '/'));
const LANGS = ['ru', 'en', 'es', 'zh'];
const OG_LOCALE = { ru: 'ru_RU', en: 'en_US', es: 'es_ES', zh: 'zh_CN' };
const INTL = { ru: 'ru-RU', en: 'en-US', es: 'es-ES', zh: 'zh-CN' };
const SCHEMA_CATEGORY = {
  dev: 'DeveloperApplication', design: 'DesignApplication', work: 'BusinessApplication', media: 'MultimediaApplication',
  privacy: 'SecurityApplication', ai: 'UtilitiesApplication', games: 'GameApplication',
};
const OS_NAMES = { m: 'macOS', w: 'Windows', l: 'Linux', a: 'Android', i: 'iOS', b: 'Web' };
const DL_OS = { mac: 'm', win: 'w', linux: 'l', android: 'a' };

const html = await readFile(`${ROOT}index.html`, 'utf8');

// Общие стили и скрипт страницы — в отдельные файлы, имя меняется вместе с содержимым
const STYLE = /<style>\n\/\* Layout:[\s\S]*?<\/style>/.exec(html)?.[0];
const SCRIPT = /<script>\n\(\(\) => \{[\s\S]*?<\/script>/.exec(html)?.[0];
if (!STYLE || !SCRIPT) throw new Error('index.html: не найдены основные стили или скрипт');
const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 10);
const ASSETS = {
  css: { file: `assets/app-${hash(STYLE)}.css`, body: STYLE.replace(/^<style>\n?/, '').replace(/<\/style>$/, '') },
  js: { file: `assets/app-${hash(SCRIPT)}.js`, body: SCRIPT.replace(/^<script>\n?/, '').replace(/<\/script>$/, '') },
};

// Данные каталога: литералы CATS, APPS и DETAILS из index.html. Это обычные объекты без вызовов,
// поэтому их можно вычислить отдельно от остального скрипта страницы.
const literal = name => {
  const m = new RegExp(`const ${name} = ([\\[{][\\s\\S]*?\\n  [\\]}]);`).exec(html);
  if (!m) throw new Error(`index.html: не найден ${name}`);
  return vm.runInNewContext(`(${m[1]})`);
};
const CATS = literal('CATS');
const APPS = literal('APPS');
const DETAILS = literal('DETAILS');
const LINKS = literal('LINKS');
const REPLACES = literal('REPLACES');
const AGENT = literal('AGENT');
const SCREENS = literal('SCREENS');
const PICK_RU = literal('PICK_RU');
// Снимки экрана приложения абсолютными адресами: для og:image, schema.org, карты сайта и apps.json
const screensOf = id => (SCREENS[id] || []).map(([file, width, height]) => ({ url: new URL(`screens/${file}`, SITE).href, width, height }));
// Подборки «Вместо …»: const ADOBE_PICKS = ['photocraft', …]
const COLLECTIONS = [...html.matchAll(/const ([A-Z]+)_PICKS = (\[[^\]]*\]);/g)].map(m => ({ id: m[1].toLowerCase(), apps: vm.runInNewContext(m[2]) }));
// Полка «Работают с ИИ-агентом» собирается из списка AGENT
COLLECTIONS.push({ id: 'agents', apps: Object.keys(AGENT) });
const RU = JSON.parse(/<script type="application\/json" id="i18n-ru">([\s\S]*?)<\/script>/.exec(html)[1]);
const LOCALES = { ru: {} };
for (const code of LANGS.slice(1)) LOCALES[code] = JSON.parse(await readFile(`${ROOT}locales/${code}.json`, 'utf8'));
const catalog = JSON.parse(await readFile(`${ROOT}catalog.json`, 'utf8').catch(() => '{}'));

// Приложения сайта: каталог, опубликованная песочница и находки разведчика, кроме скрытых по жалобам
const hidden = new Set((catalog.hidden || []).map(h => String(h.repo).toLowerCase()));
const seen = new Set();
const apps = [...APPS, ...(catalog.sandbox || []), ...(catalog.picks || [])]
  .filter(a => a && /^[a-z0-9-]+$/.test(a.id) && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(a.repo) && a.name && a.desc)
  .filter(a => !hidden.has(a.repo.toLowerCase()) && !seen.has(a.id) && seen.add(a.id))
  .map(a => ({ ...a, stars: catalog.stars?.[a.repo] ?? a.stars ?? 0 }));
// Счётчик на главной — основной каталог без песочницы, как на странице
const sandboxIds = new Set((catalog.sandbox || []).map(a => a.id));
const mainCount = apps.filter(a => !sandboxIds.has(a.id)).length;

const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const dict = lang => (lang === 'ru' ? RU : { ...RU, ...LOCALES[lang].ui });
const t = (lang, key, vars = {}) => {
  let text = dict(lang)[key];
  if (text && typeof text === 'object') text = text.other;
  return String(text ?? key).replace(/\{(\w+)\}/g, (m, name) => (name in vars ? vars[name] : m));
};
const catName = (lang, id) => (lang === 'ru' ? CATS.find(c => c.id === id)?.name : LOCALES[lang].cats?.[id]?.name) || id;
const appText = (lang, app) => {
  // Находки разведчика переведены отдельно: русский в PICK_RU (index.html), остальные в locales/*.json → picks.
  // Новые находки робот переводит сам и хранит перевод в catalog.json → i18n.
  const tr = (lang === 'ru' ? PICK_RU[app.id] : LOCALES[lang].apps?.[app.id] || LOCALES[lang].picks?.[app.id]) || app.i18n?.[lang];
  const d = DETAILS[app.id];
  return {
    desc: tr?.desc || app.desc,
    about: tr?.about || d?.about || app.about || app.desc,
    features: (d?.shots || []).map((shot, i) => tr?.shots?.[i] || shot[1] || shot.caption).filter(Boolean),
    os: [...String(d?.os ?? app.os ?? '')].filter(c => OS_NAMES[c]),
  };
};
const fmtSize = (lang, bytes) => new Intl.NumberFormat(INTL[lang], { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 })
  .format(Math.max(1, Math.round(bytes / 1024 ** 2)));

const pageURL = (lang, id) => new URL(`${lang}/${id ? `app/${id}/` : ''}`, SITE).href;
const alternates = id => [...LANGS.map(l => [l, pageURL(l, id)]), ['x-default', id ? pageURL('en', id) : SITE.href]];

// Подпись интерфейса из словаря прямо в разметку: элементы с data-i18n и атрибуты из data-i18n-attr.
// Трогаем только разметку до встроенного словаря, скрипты остаются как есть.
const translateMarkup = (page, lang) => {
  const cut = page.indexOf('<script type="application/json" id="i18n-ru">');
  const words = dict(lang);
  const markup = page.slice(0, cut)
    .replace(/(<([a-z0-9]+)\b[^>]*?\sdata-i18n="([^"]+)"[^>]*>)([^<]*)(<\/\2>)/g, (m, open, tag, key, text, close) =>
      (typeof words[key] === 'string' ? open + esc(words[key]) + close : m))
    .replace(/<[a-z0-9]+\b[^>]*?\sdata-i18n-attr="([^"]+)"[^>]*>/g, (tagText, pairs) => pairs.split(';').reduce((acc, pair) => {
      const [attr, key] = pair.split(':');
      return typeof words[key] === 'string' ? acc.replace(new RegExp(`(\\s${attr}=")[^"]*(")`), (m, a, b) => a + esc(words[key]) + b) : acc;
    }, tagText))
    // Тексты, которые рисует скрипт: до его запуска пусть будут на языке страницы
    .replace(/(id="hero-title">)[^<]*/, (m, open) => open + esc(t(lang, 'daily.excalidraw.title')))
    .replace(/(id="hero-text">)[^<]*/, (m, open) => open + esc(t(lang, 'daily.excalidraw.text')))
    .replace(/(id="stat-count">)[^<]*/, (m, open) => open + new Intl.NumberFormat(INTL[lang]).format(mainCount))
    .replace(/(id="stat-count-label">)[^<]*/, (m, open) => {
      const forms = words['manifest.projects'];
      const text = typeof forms === 'object' ? forms[new Intl.PluralRules(INTL[lang]).select(mainCount)] ?? forms.other : forms;
      return open + esc(String(text ?? '').replace('{n}', mainCount));
    })
    .replace(/(id="stars-date">)[^<]*/, (m, open) => open + esc(t(lang, 'foot.starsSnapshot', {
      date: new Date(catalog.updated || Date.now()).toLocaleDateString(INTL[lang], { day: 'numeric', month: 'long', year: 'numeric' }),
    })));
  return markup + page.slice(cut);
};

const render = ({ lang, rel, url, title, description, alt, jsonLd, detail, noindex, verify, image, markdown }) => {
  let page = html.replace('<html lang="ru">', () => `<html lang="${lang || 'ru'}">`);
  page = page.replace(STYLE, () => `<link rel="stylesheet" href="${esc(rel + ASSETS.css.file)}">`);
  page = page.replace(SCRIPT, () => `<script src="${esc(rel + ASSETS.js.file)}"></script>`);
  page = page.replace('<title>VibeMarket</title>\n', '');
  const head = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url)}">`,
    ...(noindex ? [] : alt.map(([hl, href]) => `<link rel="alternate" hreflang="${hl}" href="${esc(href)}">`)),
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="VibeMarket">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:locale" content="${OG_LOCALE[lang || 'ru']}">`,
    ...(image ? [
      `<meta property="og:image" content="${esc(image.url)}">`,
      `<meta property="og:image:width" content="${image.width}">`,
      `<meta property="og:image:height" content="${image.height}">`,
    ] : []),
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    // Машинные версии для ИИ-агентов: весь каталог в JSON и эта страница в Markdown (у главной — llms.txt)
    `<link rel="alternate" type="application/json" href="${esc(new URL('apps.json', SITE).href)}" title="VibeMarket catalog (JSON)">`,
    `<link rel="alternate" type="text/markdown" href="${esc(markdown || new URL('llms.txt', SITE).href)}" title="${markdown ? 'This page in Markdown' : 'llms.txt'}">`,
    '<meta name="vibemarket:pages" content="1">',
    `<meta name="vibemarket:root" content="${esc(rel)}">`,
    lang ? `<meta name="vibemarket:lang" content="${lang}">` : '',
    verify && process.env.GOOGLE_SITE_VERIFICATION ? `<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION)}">` : '',
    verify && process.env.YANDEX_VERIFICATION ? `<meta name="yandex-verification" content="${esc(process.env.YANDEX_VERIFICATION)}">` : '',
    jsonLd ? `<script type="application/ld+json">${json(jsonLd)}</script>` : '',
  ].filter(Boolean).join('\n');
  page = page.replace(/(<meta name="viewport"[^>]*>\n)/, (m, viewport) => `${viewport}${head}\n`);
  page = translateMarkup(page, lang || 'ru');
  // Ссылка на страницы замен в подвале: видна поисковикам сразу, с адресом своего языка
  page = page.replace('<p id="alt-index-wrap" hidden><a id="alt-index" class="foot-link" href="ru/alternatives/"',
    () => `<p id="alt-index-wrap"><a id="alt-index" class="foot-link" href="${esc(new URL(`${lang || 'ru'}/alternatives/`, SITE).pathname)}"`);
  if (lang && lang !== 'ru') {
    page = page.replace('<script type="application/json" id="i18n-ru">',
      () => `<script type="application/json" id="i18n-page">${json(LOCALES[lang])}</script>\n<script type="application/json" id="i18n-ru">`);
  }
  if (detail) {
    page = page.replace('<div id="browse" class="col">', () => '<div id="browse" class="col" hidden>');
    page = page.replace('<section class="col detail" id="detail" aria-labelledby="d-title" hidden></section>',
      () => `<section class="col detail" id="detail" aria-labelledby="d-title">${detail}</section>`);
  }
  return page;
};

// Текст страницы приложения для поисковиков: то же, что покажет интерфейс, но обычной разметкой
const detailHTML = (lang, app, rel) => {
  const text = appText(lang, app);
  const platforms = text.os.map(c => t(lang, `os.${c}`)).join(', ');
  const row = (label, value) => `<div class="info-row"><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
  const releases = catalog.downloads?.[app.repo] || {};
  const files = Object.entries(releases).filter(([os]) => DL_OS[os]).flatMap(([os, rel]) =>
    rel.files.map(f => `<li><a href="${esc(f.url)}">${esc(t(lang, `os.${DL_OS[os]}`))} · ${esc(f.name)}</a> · ${esc(fmtSize(lang, f.size))}</li>`));
  const related = apps.filter(a => a.cat === app.cat && a.id !== app.id).sort((a, b) => b.stars - a.stars).slice(0, 12);
  return `
      <div class="d-nav wrap"><a class="back" href="${esc(rel + lang)}/"><span>${esc(t(lang, 'nav.today'))}</span></a></div>
      <header class="d-head wrap">
        <div class="d-title">
          <h1 class="d-name" id="d-title">${esc(app.name)}</h1>
          <p class="d-sub">${esc(text.desc)}</p>
          <p class="d-dl">${esc([catName(lang, app.cat), app.lic, platforms].filter(Boolean).join(' · '))}</p>
        </div>
      </header>
      <div class="d-grid wrap">
        <section class="d-block">
          <h2 class="shelf-title">${esc(t(lang, 'detail.about'))}</h2>
          <p class="d-text">${esc(text.about)}</p>
          ${text.features.length ? `<ul class="features">${text.features.map(f => `<li><span>${esc(f)}</span></li>`).join('')}</ul>` : ''}
        </section>
        <section class="d-block">
          <h2 class="shelf-title">${esc(t(lang, 'detail.info'))}</h2>
          <dl class="info">
            ${row(t(lang, 'info.repo'), `<a href="https://github.com/${esc(app.repo)}">${esc(app.repo)}</a>`)}
            ${row(t(lang, 'info.license'), esc(app.lic))}
            ${row(t(lang, 'info.stars'), esc(new Intl.NumberFormat(INTL[lang]).format(app.stars)))}
            ${platforms ? row(t(lang, 'info.platforms'), esc(platforms)) : ''}
            ${row(t(lang, 'info.price'), esc(t(lang, 'info.free')))}
            ${REPLACES[app.id]?.length ? row(ALT[lang].replaces, REPLACES[app.id].map(p => `<a href="${esc(`${rel}${lang}/alternatives/${altSlug(p)}/`)}">${esc(p)}</a>`).join(', ')) : ''}
          </dl>
        </section>
      </div>
      ${files.length ? `<section class="d-block wrap dl-block"><h2 class="shelf-title">${esc(t(lang, 'dl.title'))}</h2><ul>${files.join('')}</ul></section>` : ''}
      ${related.length ? `<section class="d-block wrap"><h2 class="shelf-title">${esc(t(lang, 'detail.moreCat', { cat: catName(lang, app.cat) }))}</h2><ul>${related.map(a => `<li><a href="${esc(`${rel}${lang}/app/${a.id}/`)}">${esc(a.name)}</a> — ${esc(appText(lang, a).desc)}</li>`).join('')}</ul></section>` : ''}`;
};

const write = async (file, content) => {
  const target = `${OUT}${file}`;
  await mkdir(target.slice(0, target.lastIndexOf('/')), { recursive: true });
  await writeFile(target, content);
};

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
for (const file of ['catalog.json', 'rules.json']) if (existsSync(`${ROOT}${file}`)) await cp(`${ROOT}${file}`, `${OUT}${file}`);
for (const dir of ['locales', 'screens']) if (existsSync(`${ROOT}${dir}`)) await cp(`${ROOT}${dir}`, `${OUT}${dir}`, { recursive: true });
// Значок проекта: на него ссылается server.json в MCP Registry
if (existsSync(`${ROOT}media/icon.png`)) await cp(`${ROOT}media/icon.png`, `${OUT}icon.png`);
for (const asset of Object.values(ASSETS)) await write(asset.file, asset.body);
for (const file of await readdir(ROOT)) {
  if (/^(google[0-9a-f]{16}|yandex_[0-9a-f]{16})\.html$/.test(file)) await cp(`${ROOT}${file}`, `${OUT}${file}`);
}

const home = lang => ({
  title: t(lang, 'seo.homeTitle'),
  description: t(lang, 'seo.homeDesc'),
  jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: 'VibeMarket', url: pageURL(lang), inLanguage: lang, description: t(lang, 'seo.homeDesc') },
});

// Главная без языка в адресе сама выбирает язык посетителя и переходит на ru/, en/, es/ или zh/
await write('index.html', render({ ...home('ru'), lang: '', rel: './', url: SITE.href, alt: alternates(), verify: true }));
// На неизвестных адресах GitHub Pages отдаёт 404.html: она открывает витрину
await write('404.html', render({ ...home('ru'), lang: '', rel: SITE.pathname, url: SITE.href, alt: [], noindex: true }));

// Markdown для агентов: общие помощники страниц приложений, страниц замен и llms.txt
const MD_OS = { mac: 'macOS', win: 'Windows', linux: 'Linux', android: 'Android' };
const mdText = text => String(text ?? '').replace(/\s+/g, ' ').replace(/([\\`[\]<>|])/g, '\\$1').trim();
const mdURL = (lang, id) => new URL('index.md', pageURL(lang, id)).href;

// ---------- Страницы «Бесплатная замена …» ----------
// Люди спрашивают поисковики и ИИ-ассистентов «чем бесплатно заменить Photoshop». На каждый платный продукт,
// который заменяют приложения каталога, есть страница на четырёх языках с прямым ответом, сравнением
// и ссылками на файлы: ru/alternatives/adobe-photoshop/. Страницы статичные, без скрипта витрины,
// поэтому поисковик и ИИ видят их целиком. Рядом index.md для агентов и общий список ru/alternatives/.
const ALT = {
  ru: {
    title: p => `Бесплатная замена ${p}: аналоги с открытым кодом`,
    h1: p => `Бесплатная замена ${p}`,
    desc: (p, names) => `Чем бесплатно заменить ${p}: ${names}. Без рекламы и подписок, с открытым кодом, скачивание прямо из релизов на GitHub.`,
    lede: (p, top, stars) => `Самая популярная бесплатная замена ${p} с открытым кодом в каталоге VibeMarket — ${top} (★ ${stars} на GitHub).`,
    more: names => `Ещё варианты: ${names}.`,
    compare: 'Сравнение', app: 'Программа', platforms: 'Системы', license: 'Лицензия', stars: 'Звёзды GitHub',
    download: 'Скачать', page: 'Подробнее в VibeMarket', repo: 'Исходный код',
    faq: 'Вопросы и ответы',
    q1: p => `Есть ли бесплатная замена ${p}?`,
    a1: (p, names, n) => `Да. ${names} — ${n > 1 ? 'бесплатные программы' : 'бесплатная программа'} с открытым исходным кодом, без рекламы, подписок и трекеров.`,
    q2: n => `Откуда безопасно скачать ${n}?`,
    a2: (n, repo) => `Из релизов проекта на GitHub: ${repo}/releases. VibeMarket даёт прямые ссылки на файлы релиза и их контрольные суммы SHA-256, чтобы файл можно было проверить.`,
    q3: n => `На каких системах работает ${n}?`,
    related: 'Другие бесплатные замены', index: 'Бесплатные замены платных программ',
    indexDesc: n => `${n} платных программ и сервисов и их бесплатные аналоги с открытым кодом: без рекламы, подписок и трекеров.`,
    replaces: 'Заменяет', home: 'Весь каталог VibeMarket',
    trademark: p => `${p} — товарный знак своего владельца. Название используется только для сравнения: VibeMarket и эти проекты с ним не связаны.`,
  },
  en: {
    title: p => `Free open-source alternatives to ${p}`,
    h1: p => `Free alternatives to ${p}`,
    desc: (p, names) => `How to replace ${p} for free: ${names}. No ads or subscriptions, open source, downloads straight from GitHub releases.`,
    lede: (p, top, stars) => `The most popular free, open-source alternative to ${p} in the VibeMarket catalog is ${top} (★ ${stars} on GitHub).`,
    more: names => `Other options: ${names}.`,
    compare: 'Comparison', app: 'App', platforms: 'Platforms', license: 'License', stars: 'GitHub stars',
    download: 'Download', page: 'More on VibeMarket', repo: 'Source code',
    faq: 'Questions and answers',
    q1: p => `Is there a free alternative to ${p}?`,
    a1: (p, names, n) => `Yes. ${names}: ${n > 1 ? 'free, open-source apps' : 'a free, open-source app'} with no ads, subscriptions or trackers.`,
    q2: n => `Where can I safely download ${n}?`,
    a2: (n, repo) => `From the project's GitHub releases: ${repo}/releases. VibeMarket links straight to the release files and lists their SHA-256 checksums so you can verify the download.`,
    q3: n => `Which systems does ${n} run on?`,
    related: 'More free alternatives', index: 'Free alternatives to paid apps',
    indexDesc: n => `${n} paid apps and services and their free, open-source alternatives with no ads, subscriptions or trackers.`,
    replaces: 'Replaces', home: 'The whole VibeMarket catalog',
    trademark: p => `${p} is a trademark of its owner. The name is used for comparison only: VibeMarket and these projects are not affiliated with it.`,
  },
  es: {
    title: p => `Alternativas gratuitas y de código abierto a ${p}`,
    h1: p => `Alternativas gratuitas a ${p}`,
    desc: (p, names) => `Cómo sustituir ${p} gratis: ${names}. Sin anuncios ni suscripciones, de código abierto, descargas directas desde GitHub.`,
    lede: (p, top, stars) => `La alternativa gratuita y de código abierto a ${p} más popular del catálogo de VibeMarket es ${top} (★ ${stars} en GitHub).`,
    more: names => `Otras opciones: ${names}.`,
    compare: 'Comparación', app: 'App', platforms: 'Sistemas', license: 'Licencia', stars: 'Estrellas en GitHub',
    download: 'Descargar', page: 'Más en VibeMarket', repo: 'Código fuente',
    faq: 'Preguntas y respuestas',
    q1: p => `¿Hay una alternativa gratuita a ${p}?`,
    a1: (p, names, n) => `Sí. ${names}: ${n > 1 ? 'apps gratuitas y de código abierto' : 'una app gratuita y de código abierto'}, sin anuncios, suscripciones ni rastreadores.`,
    q2: n => `¿Dónde descargar ${n} de forma segura?`,
    a2: (n, repo) => `Desde las versiones del proyecto en GitHub: ${repo}/releases. VibeMarket enlaza directamente a los archivos y muestra sus sumas SHA-256 para comprobar la descarga.`,
    q3: n => `¿En qué sistemas funciona ${n}?`,
    related: 'Más alternativas gratuitas', index: 'Alternativas gratuitas a programas de pago',
    indexDesc: n => `${n} programas y servicios de pago y sus alternativas gratuitas y de código abierto, sin anuncios, suscripciones ni rastreadores.`,
    replaces: 'Sustituye a', home: 'Todo el catálogo de VibeMarket',
    trademark: p => `${p} es una marca registrada de su propietario. El nombre se usa solo como comparación: VibeMarket y estos proyectos no están afiliados a ella.`,
  },
  zh: {
    title: p => `${p} 的免费开源替代品`,
    h1: p => `${p} 的免费替代品`,
    desc: (p, names) => `免费替代 ${p}：${names}。无广告、无订阅，开源，直接从 GitHub Releases 下载。`,
    lede: (p, top, stars) => `在 VibeMarket 目录中，最受欢迎的 ${p} 免费开源替代品是 ${top}（GitHub ★ ${stars}）。`,
    more: names => `其他选择：${names}。`,
    compare: '对比', app: '应用', platforms: '系统', license: '许可证', stars: 'GitHub 星标',
    download: '下载', page: '在 VibeMarket 查看', repo: '源代码',
    faq: '常见问题',
    q1: p => `${p} 有免费的替代品吗？`,
    a1: (p, names) => `有。${names}：免费开源应用，无广告、无订阅、无追踪。`,
    q2: n => `在哪里可以安全下载 ${n}？`,
    a2: (n, repo) => `从项目的 GitHub Releases 下载：${repo}/releases。VibeMarket 直接链接到发布文件，并列出 SHA-256 校验值，方便核对下载的文件。`,
    q3: n => `${n} 支持哪些系统？`,
    related: '更多免费替代品', index: '付费软件的免费替代品',
    indexDesc: n => `${n} 款付费软件和服务及其免费开源替代品：无广告、无订阅、无追踪。`,
    replaces: '可替代', home: 'VibeMarket 完整目录',
    trademark: p => `${p} 是其所有者的商标。名称仅用于比较：VibeMarket 及这些项目与其无关。`,
  },
};
const LANG_NAMES = { ru: 'Русский', en: 'English', es: 'Español', zh: '中文' };
const altSlug = product => product.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const altURL = (lang, slug) => new URL(`${lang}/alternatives/${slug ? `${slug}/` : ''}`, SITE).href;
// Продукт → приложения каталога, которые его заменяют, самые популярные первыми
const PRODUCTS = (() => {
  const map = new Map();
  for (const app of apps) for (const product of REPLACES[app.id] || []) {
    if (!map.has(product)) map.set(product, []);
    map.get(product).push(app);
  }
  const list = [...map].map(([name, list]) => ({ name, slug: altSlug(name), apps: list.sort((a, b) => b.stars - a.stars) }));
  const slugs = new Set();
  for (const p of list) {
    if (!p.slug || slugs.has(p.slug)) throw new Error(`Страница замены: пустой или повторный адрес для «${p.name}»`);
    slugs.add(p.slug);
  }
  return list.sort((a, b) => b.apps.length - a.apps.length || a.name.localeCompare(b.name));
})();
const BRAND = /<a class="brand"[\s\S]*?<\/a>/.exec(html)[0];
const numberIn = (lang, n) => new Intl.NumberFormat(INTL[lang]).format(n);
const sentence = text => (/[.!?…。！？]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const listIn = (lang, items) => new Intl.ListFormat(INTL[lang], { type: 'conjunction' }).format(items);
// Похожие замены: продукты, чьи приложения из тех же категорий
const relatedProducts = product => {
  const cats = new Set(product.apps.map(a => a.cat));
  return PRODUCTS.filter(p => p !== product && p.apps.some(a => cats.has(a.cat))).slice(0, 12);
};
// Файлы последнего релиза: лучший файл на каждую систему
const bestFiles = app => Object.entries(catalog.downloads?.[app.repo] || {}).filter(([os]) => DL_OS[os])
  .map(([os, rel]) => ({ os, tag: rel.tag, file: rel.files[0] })).filter(x => x.file);

const altPage = ({ lang, url, alt, title, description, jsonLd, markdown, body }) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
${alt.map(([hl, href]) => `<link rel="alternate" hreflang="${hl}" href="${esc(href)}">`).join('\n')}
<meta property="og:type" content="article">
<meta property="og:site_name" content="VibeMarket">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:locale" content="${OG_LOCALE[lang]}">
<meta name="twitter:card" content="summary">
<link rel="alternate" type="application/json" href="${esc(new URL('apps.json', SITE).href)}" title="VibeMarket catalog (JSON)">
<link rel="alternate" type="text/markdown" href="${esc(markdown)}" title="This page in Markdown">
<link rel="stylesheet" href="${esc(new URL(ASSETS.css.file, SITE).pathname)}">
<style>
.alt-main { display: flex; flex-direction: column; gap: 36px; padding-block: 28px 56px; max-width: 980px; }
.alt-main a { color: var(--accent); }
.alt-main a:hover { text-decoration: underline; }
.alt-crumbs { margin: 0; color: var(--fg-2); font-size: 13px; }
.alt-lede { margin: 0; max-width: 62ch; font-size: 19px; line-height: 27px; text-wrap: pretty; }
.alt-app { display: flex; flex-direction: column; gap: 8px; padding: 20px; border-radius: 16px; background: var(--surface, rgba(127,127,127,.08)); }
.alt-app h2, .alt-app h3 { margin: 0; font: 700 22px/28px var(--font-display); }
.alt-app p { margin: 0; max-width: 68ch; line-height: 22px; }
.alt-meta { color: var(--fg-2); font-size: 13px; }
.alt-files { margin: 4px 0 0; padding-left: 18px; font-size: 14px; line-height: 22px; overflow-wrap: anywhere; }
.alt-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.alt-table th, .alt-table td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--separator); vertical-align: top; }
.alt-table th { color: var(--fg-2); font-weight: 600; }
.alt-scroll { overflow-x: auto; }
.alt-faq dt { font-weight: 700; margin-top: 14px; }
.alt-faq dd { margin: 4px 0 0; max-width: 68ch; line-height: 22px; }
.alt-links { margin: 0; padding-left: 18px; columns: 2 240px; line-height: 26px; }
.alt-langs { display: flex; flex-wrap: wrap; gap: 12px; font-size: 13px; }
.alt-foot { color: var(--fg-2); font-size: 13px; line-height: 19px; max-width: 72ch; }
</style>
<script type="application/ld+json">${json(jsonLd)}</script>
</head>
<body>
<header class="bar"><div class="bar-row">${BRAND.replace('href="#today"', `href="${esc(new URL(`${lang}/`, SITE).pathname)}"`).replace(' data-target="today"', '').replace(/ data-i18n-attr="[^"]*"/, '')}</div></header>
<main class="wrap alt-main" id="main">
${body}
<nav class="alt-langs" aria-label="Language">${alt.filter(([hl]) => hl !== 'x-default').map(([hl, href]) => (hl === lang ? `<span>${LANG_NAMES[hl]}</span>` : `<a href="${esc(href)}" hreflang="${hl}" lang="${hl}">${LANG_NAMES[hl]}</a>`)).join('')}</nav>
</main>
</body>
</html>
`;

const productBody = (lang, product) => {
  const L = ALT[lang];
  const [top, ...rest] = product.apps;
  const appLink = app => `<a href="${esc(pageURL(lang, app.id))}">${esc(app.name)}</a>`;
  const platformsOf = app => appText(lang, app).os.map(c => t(lang, `os.${c}`)).join(', ');
  const cards = product.apps.map(app => {
    const text = appText(lang, app);
    const files = bestFiles(app);
    return `<article class="alt-app" id="${esc(app.id)}">
<h2>${appLink(app)}</h2>
<p>${esc(sentence(text.desc))} ${text.about !== text.desc ? esc(sentence(text.about)) : ''}</p>
<p class="alt-meta">${esc([platformsOf(app), app.lic, `★ ${numberIn(lang, app.stars)}`].filter(Boolean).join(' · '))}</p>
${files.length ? `<ul class="alt-files">${files.map(f => `<li>${esc(L.download)}: <a href="${esc(f.file.url)}">${esc(t(lang, `os.${DL_OS[f.os]}`))} · ${esc(f.file.name)}</a> · ${esc(fmtSize(lang, f.file.size))}${f.file.sha256 ? ` · SHA-256 <code>${esc(f.file.sha256.slice(0, 12))}…</code>` : ''}</li>`).join('')}</ul>` : ''}
<p class="alt-meta"><a href="${esc(pageURL(lang, app.id))}">${esc(L.page)}</a> · <a href="https://github.com/${esc(app.repo)}">${esc(L.repo)}</a></p>
</article>`;
  }).join('\n');
  const table = product.apps.length > 1 ? `<section class="d-block"><h2 class="shelf-title">${esc(L.compare)}</h2><div class="alt-scroll"><table class="alt-table">
<thead><tr><th>${esc(L.app)}</th><th>${esc(L.platforms)}</th><th>${esc(L.license)}</th><th>${esc(L.stars)}</th></tr></thead>
<tbody>${product.apps.map(app => `<tr><td>${appLink(app)}</td><td>${esc(platformsOf(app))}</td><td>${esc(app.lic)}</td><td>${esc(numberIn(lang, app.stars))}</td></tr>`).join('')}</tbody>
</table></div></section>` : '';
  const faq = faqOf(lang, product);
  const related = relatedProducts(product);
  return `<p class="alt-crumbs"><a href="${esc(new URL(`${lang}/`, SITE).pathname)}">VibeMarket</a> › <a href="${esc(new URL(`${lang}/alternatives/`, SITE).pathname)}">${esc(L.index)}</a></p>
<header class="d-block">
<h1 class="large-title">${esc(L.h1(product.name))}</h1>
<p class="alt-lede">${esc(L.lede(product.name, top.name, numberIn(lang, top.stars)))} ${esc(sentence(appText(lang, top).desc))}${rest.length ? ` ${esc(L.more(listIn(lang, rest.map(a => a.name))))}` : ''}</p>
</header>
${cards}
${table}
<section class="d-block"><h2 class="shelf-title">${esc(L.faq)}</h2><dl class="alt-faq">${faq.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl></section>
${related.length ? `<section class="d-block"><h2 class="shelf-title">${esc(L.related)}</h2><ul class="alt-links">${related.map(p => `<li><a href="${esc(altURL(lang, p.slug))}">${esc(L.h1(p.name))}</a></li>`).join('')}</ul></section>` : ''}
<p class="alt-foot">${esc(L.trademark(product.name))} <a href="${esc(new URL(`${lang}/`, SITE).pathname)}">${esc(L.home)}</a></p>`;
};
const faqOf = (lang, product) => {
  const L = ALT[lang];
  const top = product.apps[0];
  const platforms = appText(lang, top).os.map(c => t(lang, `os.${c}`));
  return [
    [L.q1(product.name), L.a1(product.name, listIn(lang, product.apps.map(a => a.name)), product.apps.length)],
    [L.q2(top.name), L.a2(top.name, `https://github.com/${top.repo}`)],
    platforms.length ? [L.q3(top.name), `${listIn(lang, platforms)}.`] : null,
  ].filter(Boolean);
};
const productMarkdown = (lang, product) => {
  const L = ALT[lang];
  const [top, ...rest] = product.apps;
  return [
    `# ${L.h1(product.name)}`,
    '',
    `> ${L.lede(product.name, top.name, numberIn(lang, top.stars))} ${sentence(appText(lang, top).desc)}${rest.length ? ` ${L.more(listIn(lang, rest.map(a => a.name)))}` : ''}`,
    '',
    ...product.apps.flatMap(app => {
      const text = appText(lang, app);
      return [
        `## ${mdText(app.name)}`,
        '',
        mdText(sentence(text.desc)),
        '',
        `- ${L.platforms}: ${appText(lang, app).os.map(c => t(lang, `os.${c}`)).join(', ') || '—'}`,
        `- ${L.license}: ${mdText(app.lic)}`,
        `- ${L.stars}: ${numberIn(lang, app.stars)}`,
        `- ${L.page}: ${pageURL(lang, app.id)} (Markdown: ${mdURL(lang, app.id)})`,
        `- ${L.repo}: https://github.com/${app.repo}`,
        ...bestFiles(app).map(f => `- ${L.download} (${MD_OS[f.os]}, ${f.tag}): ${f.file.url}${f.file.sha256 ? ` SHA-256 ${f.file.sha256}` : ''}`),
        '',
      ];
    }),
    `## ${L.faq}`,
    '',
    ...faqOf(lang, product).flatMap(([q, a]) => [`**${q}**`, '', a, '']),
    L.trademark(product.name),
    '',
  ].join('\n');
};

const urls = [{ loc: SITE.href, alt: alternates() }];
// Отпечаток смысла каждой страницы для IndexNow (scripts/indexnow.mjs): поисковикам сообщаем только о страницах,
// у которых поменялся текст, файлы или состав. Звёзды меняются каждый час и в отпечаток не входят.
const FINGERPRINTS = {};
const fingerprint = (url, value) => { FINGERPRINTS[url] = hash(JSON.stringify(value)); };
for (const lang of LANGS) {
  await write(`${lang}/index.html`, render({ ...home(lang), lang, rel: '../', url: pageURL(lang), alt: alternates() }));
  urls.push({ loc: pageURL(lang), alt: alternates() });
  fingerprint(pageURL(lang), apps.map(x => x.id));
  for (const app of apps) {
    const text = appText(lang, app);
    const url = pageURL(lang, app.id);
    const lic = /^[A-Za-z0-9.+-]+$/.test(app.lic || '') ? `https://spdx.org/licenses/${app.lic}.html` : undefined;
    const screens = screensOf(app.id);
    await write(`${lang}/app/${app.id}/index.html`, render({
      lang,
      rel: '../../../',
      url,
      alt: alternates(app.id),
      title: t(lang, 'seo.appTitle', { name: app.name }),
      description: t(lang, 'seo.appDesc', { desc: text.desc, lic: app.lic }),
      detail: detailHTML(lang, app, '../../../'),
      image: screens[0],
      markdown: new URL('index.md', url).href,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: app.name,
        description: text.desc,
        url,
        applicationCategory: SCHEMA_CATEGORY[app.cat],
        operatingSystem: text.os.map(c => OS_NAMES[c]).join(', ') || undefined,
        license: lic,
        sameAs: `https://github.com/${app.repo}`,
        screenshot: screens.length ? screens.map(x => x.url) : undefined,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
    }));
    urls.push({ loc: url, alt: alternates(app.id), images: screens.map(x => x.url) });
    fingerprint(url, { name: app.name, text, lic: app.lic, files: bestFiles(app).map(f => f.file.name), replaces: REPLACES[app.id] || [] });
  }
}

const altAlternates = slug => [...LANGS.map(l => [l, altURL(l, slug)]), ['x-default', altURL('en', slug)]];
for (const lang of LANGS) {
  const L = ALT[lang];
  for (const product of PRODUCTS) {
    const url = altURL(lang, product.slug);
    const names = listIn(lang, product.apps.map(a => a.name));
    await write(`${lang}/alternatives/${product.slug}/index.html`, altPage({
      lang, url, alt: altAlternates(product.slug),
      title: `${L.title(product.name)} — VibeMarket`,
      description: L.desc(product.name, names),
      markdown: new URL('index.md', url).href,
      jsonLd: [
        {
          '@context': 'https://schema.org', '@type': 'ItemList', name: L.h1(product.name), url, inLanguage: lang,
          itemListElement: product.apps.map((app, i) => ({
            '@type': 'ListItem', position: i + 1, url: pageURL(lang, app.id),
            item: { '@type': 'SoftwareApplication', name: app.name, description: appText(lang, app).desc, url: pageURL(lang, app.id), applicationCategory: SCHEMA_CATEGORY[app.cat], sameAs: `https://github.com/${app.repo}`, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } },
          })),
        },
        { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqOf(lang, product).map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
      ],
      body: productBody(lang, product),
    }));
    await write(`${lang}/alternatives/${product.slug}/index.md`, productMarkdown(lang, product));
    urls.push({ loc: url, alt: altAlternates(product.slug) });
    fingerprint(url, { name: product.name, apps: product.apps.map(a => [a.id, appText(lang, a).desc, bestFiles(a).map(f => f.file.name)]) });
  }
  // Общий список: все продукты и их замены
  const url = altURL(lang);
  await write(`${lang}/alternatives/index.html`, altPage({
    lang, url, alt: altAlternates(''),
    title: `${L.index} — VibeMarket`,
    description: L.indexDesc(PRODUCTS.length),
    markdown: new URL('index.md', url).href,
    jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: L.index, url, inLanguage: lang, description: L.indexDesc(PRODUCTS.length) },
    body: `<p class="alt-crumbs"><a href="${esc(new URL(`${lang}/`, SITE).pathname)}">VibeMarket</a></p>
<header class="d-block"><h1 class="large-title">${esc(L.index)}</h1><p class="alt-lede">${esc(L.indexDesc(PRODUCTS.length))}</p></header>
<ul class="alt-links">${PRODUCTS.map(p => `<li><a href="${esc(altURL(lang, p.slug))}">${esc(L.h1(p.name))}</a> — ${esc(listIn(lang, p.apps.map(a => a.name)))}</li>`).join('')}</ul>
<p class="alt-foot"><a href="${esc(new URL(`${lang}/`, SITE).pathname)}">${esc(L.home)}</a></p>`,
  }));
  await write(`${lang}/alternatives/index.md`, [`# ${L.index}`, '', `> ${L.indexDesc(PRODUCTS.length)}`, '', ...PRODUCTS.map(p => `- [${mdText(L.h1(p.name))}](${new URL('index.md', altURL(lang, p.slug)).href}): ${mdText(listIn(lang, p.apps.map(a => a.name)))}`), ''].join('\n'));
  urls.push({ loc: url, alt: altAlternates('') });
  fingerprint(url, PRODUCTS.map(p => [p.slug, p.apps.map(a => a.id)]));
}

// Каталог для программ и ИИ-агентов
const OS_KEY = { m: 'macOS', w: 'Windows', l: 'Linux', a: 'Android', i: 'iOS', b: 'Web' };
const perLang = fn => Object.fromEntries(LANGS.map(lang => [lang, fn(lang)]));
await write('apps.json', `${JSON.stringify({
  version: 1,
  updated: catalog.updated || null,
  site: SITE.href,
  languages: LANGS,
  categories: CATS.map(c => ({ id: c.id, name: perLang(lang => catName(lang, c.id)) })),
  collections: COLLECTIONS.map(c => ({
    id: c.id,
    title: perLang(lang => t(lang, `${c.id}.title`)),
    apps: c.apps.filter(id => apps.some(a => a.id === id)),
  })),
  apps: apps.map(app => ({
    id: app.id,
    name: app.name,
    category: app.cat,
    repo: app.repo,
    license: app.lic,
    stars: app.stars,
    platforms: appText('ru', app).os.map(c => OS_KEY[c]),
    replaces: REPLACES[app.id] || [],
    thirdParty: sandboxIds.has(app.id),
    page: perLang(lang => pageURL(lang, app.id)),
    description: perLang(lang => appText(lang, app).desc),
    about: perLang(lang => appText(lang, app).about),
    links: { repo: `https://github.com/${app.repo}`, ...(LINKS[app.id] || {}) },
    // MCP-сервер самого приложения: команда для Claude Code, адрес или инструкция
    agent: AGENT[app.id] ? {
      ...AGENT[app.id],
      claudeCode: AGENT[app.id].url ? `claude mcp add --transport http ${app.id} ${AGENT[app.id].url}` : AGENT[app.id].cli ? `claude mcp add ${app.id} -- ${AGENT[app.id].cli}` : undefined,
    } : null,
    downloads: catalog.downloads?.[app.repo] || {},
    // Снимки экрана из репозитория приложения; пусто, если у приложения есть только иллюстрации
    screenshots: screensOf(app.id),
  })),
}, null, 1)}\n`);

// ---------- Для ИИ-агентов: Markdown-версии страниц и llms.txt ----------
// Агенты и инструменты чтения веба лучше понимают простой текст, чем вёрстку. У каждой страницы приложения есть
// index.md рядом: описание, прямые ссылки на файлы релиза с размерами и SHA-256, ссылки на JSON и MCP-сервер.
const MCP_COMMAND = `claude mcp add vibemarket -- npx -y ${pkg.name}`;
// Удалённый сервер в Cloudflare (worker/) для ChatGPT, claude.ai и других клиентов без Node.js: адрес берём из записи для MCP Registry
const MCP_REMOTE = JSON.parse(await readFile(`${ROOT}server.json`, 'utf8')).remotes?.[0]?.url || '';
const MD = {
  ru: { replaces: 'Заменяет', page: 'Страница', web: 'Веб-версия', site: 'Сайт', files: 'Файлы последнего релиза, прямо из GitHub Releases. Перед установкой сверьте SHA-256.', os: 'Система', version: 'Версия', file: 'Файл', arch: 'Архитектура', size: 'Размер', noFiles: 'Готовых файлов в релизах на GitHub нет: способы установки описаны в репозитории.', shots: 'Скриншоты', agents: 'Для ИИ-агентов', json: 'Весь каталог в JSON', mcp: 'MCP-сервер VibeMarket (поиск, замены, скачивание с проверкой SHA-256)', remote: 'Тот же сервер по адресу, для ChatGPT, claude.ai и других клиентов без Node.js', ownMcp: 'У приложения есть свой MCP-сервер от авторов', third: 'Стороннее приложение из песочницы: VibeMarket его не проверял.', langs: 'Другие языки', free: 'Бесплатно и с открытым кодом' },
  en: { replaces: 'Replaces', page: 'Page', web: 'Web version', site: 'Website', files: 'Files from the latest release, straight from GitHub Releases. Check the SHA-256 before installing.', os: 'System', version: 'Version', file: 'File', arch: 'Architecture', size: 'Size', noFiles: 'There are no ready-made files in the GitHub releases: see the repository for how to install it.', shots: 'Screenshots', agents: 'For AI agents', json: 'The whole catalog as JSON', mcp: 'VibeMarket MCP server (search, replacements, downloads with SHA-256 checks)', remote: 'The same server by URL, for ChatGPT, claude.ai and other clients without Node.js', ownMcp: 'The app has its own MCP server from its authors', third: 'Third-party app from the sandbox: VibeMarket has not reviewed it.', langs: 'Other languages', free: 'Free and open source' },
  es: { replaces: 'Sustituye a', page: 'Página', web: 'Versión web', site: 'Sitio web', files: 'Archivos de la última versión, directamente de GitHub Releases. Comprueba el SHA-256 antes de instalar.', os: 'Sistema', version: 'Versión', file: 'Archivo', arch: 'Arquitectura', size: 'Tamaño', noFiles: 'No hay archivos listos en las versiones de GitHub: consulta el repositorio para instalarla.', shots: 'Capturas de pantalla', agents: 'Para agentes de IA', json: 'Todo el catálogo en JSON', mcp: 'Servidor MCP de VibeMarket (búsqueda, alternativas, descargas con comprobación SHA-256)', remote: 'El mismo servidor por URL, para ChatGPT, claude.ai y otros clientes sin Node.js', ownMcp: 'La app tiene su propio servidor MCP de sus autores', third: 'App de terceros del sandbox: VibeMarket no la ha revisado.', langs: 'Otros idiomas', free: 'Gratis y de código abierto' },
  zh: { replaces: '可替代', page: '页面', web: '网页版', site: '官网', files: '最新版本的文件，直接来自 GitHub Releases。安装前请校验 SHA-256。', os: '系统', version: '版本', file: '文件', arch: '架构', size: '大小', noFiles: 'GitHub 版本中没有现成的文件：安装方法见仓库。', shots: '截图', agents: '面向 AI 智能体', json: '完整目录（JSON）', mcp: 'VibeMarket MCP 服务器（搜索、替代品、带 SHA-256 校验的下载）', remote: '同一服务器的远程地址，适用于 ChatGPT、claude.ai 等无需 Node.js 的客户端', ownMcp: '应用自带作者提供的 MCP 服务器', third: '来自沙盒的第三方应用：VibeMarket 未审核。', langs: '其他语言', free: '免费且开源' },
};
const agentCommand = app => {
  const a = AGENT[app.id];
  if (!a) return '';
  return a.url ? `claude mcp add --transport http ${app.id} ${a.url}` : a.cli ? `claude mcp add ${app.id} -- ${a.cli}` : '';
};
const appMarkdown = (lang, app) => {
  const L = MD[lang];
  const text = appText(lang, app);
  const links = LINKS[app.id] || {};
  const releases = Object.entries(catalog.downloads?.[app.repo] || {}).filter(([os]) => MD_OS[os]);
  const rows = releases.flatMap(([os, rel]) => rel.files.map(f =>
    `| ${MD_OS[os]} | ${mdText(rel.tag)} | [${mdText(f.name)}](${f.url}) | ${mdText(f.arch)} | ${fmtSize(lang, f.size)} | \`${f.sha256 || '—'}\` |`));
  const command = agentCommand(app);
  return [
    `# ${mdText(app.name)}`,
    '',
    `> ${mdText(text.desc)}`,
    '',
    [L.free + ` (${app.lic})`, catName(lang, app.cat), text.os.map(c => OS_NAMES[c]).join(', '), `${t(lang, 'info.stars')}: ${new Intl.NumberFormat(INTL[lang]).format(app.stars)}`].filter(Boolean).join(' · '),
    '',
    `- ${L.page}: ${pageURL(lang, app.id)}`,
    `- ${t(lang, 'info.repo')}: https://github.com/${app.repo}`,
    links.web ? `- ${L.web}: ${links.web}` : null,
    links.site ? `- ${L.site}: ${links.site}` : null,
    REPLACES[app.id]?.length ? `- ${L.replaces}: ${REPLACES[app.id].map(mdText).join(', ')}` : null,
    ...(sandboxIds.has(app.id) ? ['', L.third] : []),
    '',
    `## ${t(lang, 'detail.about')}`,
    '',
    mdText(text.about),
    ...(text.features.length ? ['', ...text.features.map(f => `- ${mdText(f)}`)] : []),
    '',
    `## ${t(lang, 'dl.title')}`,
    '',
    rows.length ? [L.files, '', `| ${L.os} | ${L.version} | ${L.file} | ${L.arch} | ${L.size} | SHA-256 |`, '|---|---|---|---|---|---|', ...rows].join('\n') : L.noFiles,
    '',
    `https://github.com/${app.repo}/releases`,
    ...(screensOf(app.id).length ? ['', `## ${L.shots}`, '', ...screensOf(app.id).map(x => `- ${x.url}`)] : []),
    '',
    `## ${L.agents}`,
    '',
    `- ${L.json}: ${new URL('apps.json', SITE).href}`,
    `- ${L.mcp}: \`${MCP_COMMAND}\``,
    MCP_REMOTE ? `- ${L.remote}: ${MCP_REMOTE}` : null,
    command ? `- ${L.ownMcp}: \`${command}\`` : null,
    '',
    `${L.langs}: ${LANGS.filter(l => l !== lang).map(l => `[${l}](${mdURL(l, app.id)})`).join(' · ')}`,
    '',
  ].filter(line => line !== null).join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
};
for (const lang of LANGS) for (const app of apps) await write(`${lang}/app/${app.id}/index.md`, appMarkdown(lang, app));

// llms.txt (llmstxt.org): что это за сайт и где лежат машинные версии — для ИИ-агентов и поиска на основе ИИ
const byCat = CATS.map(c => ({ c, list: apps.filter(a => a.cat === c.id).sort((a, b) => b.stars - a.stars) })).filter(x => x.list.length);
const appLine = app => `- [${mdText(app.name)}](${mdURL('en', app.id)}): ${mdText(appText('en', app).desc)}${REPLACES[app.id]?.length ? ` Replaces ${REPLACES[app.id].map(mdText).join(', ')}.` : ''}`;
await write('llms.txt', [
  '# VibeMarket',
  '',
  `> A curated market of ${apps.length} free, open-source apps with no ads or trackers. Every app links to its GitHub repository, and installers come straight from the app's own GitHub Releases with sizes and SHA-256 checksums. The site is in English, Russian, Spanish and Chinese.`,
  '',
  'Disclaimer: every app listed here is third-party software made and released by its own authors, not by VibeMarket. The catalog, the site, the MCP server and the information and download links they return are provided "AS IS", without warranty of any kind. VibeMarket is not responsible for the security, operation or content of third-party software, or for the consequences of installing and using it. Tell users to check the source code, the author and the license before installing.',
  '',
  'How to help a user get an app:',
  '',
  `1. Find it in the catalog JSON (${new URL('apps.json', SITE).href}): fields \`replaces\` (paid products it replaces), \`platforms\`, \`downloads\` (per OS: files with \`url\`, \`arch\`, \`size\`, \`sha256\`) and \`links\`.`,
  '2. Or read the app page in Markdown: `/{lang}/app/{id}/index.md`, for example ' + mdURL('en', 'localsend') + '.',
  '3. Give the user the direct link for their system and the SHA-256 to check. Download only from those links, and never run an installer without the user\'s consent.',
  `4. Agents that support MCP can connect the VibeMarket server instead: \`${MCP_COMMAND}\`${MCP_REMOTE ? `, or by URL without installing anything (ChatGPT, claude.ai and other web clients; Streamable HTTP, no sign-in): \`${MCP_REMOTE}\`` : ''}.`,
  '',
  '## Catalog',
  '',
  `- [apps.json](${new URL('apps.json', SITE).href}): every app with texts in four languages, collections, links and download files`,
  `- [Site](${pageURL('en')}): the market itself`,
  `- [npm package ${pkg.name}](https://www.npmjs.com/package/${pkg.name}), also in the official MCP Registry as \`${pkg.mcpName}\``,
  `- [MCP server](https://github.com/${pkg.repository?.url?.match(/github\.com\/([^/]+\/[^/.]+)/)?.[1] || 'NickGBar/VibeMarket'}#for-ai-agents-mcp): search, free replacements and verified downloads for Claude Code, Claude Desktop and Cursor`,
  '',
  `## Free alternatives to paid apps`,
  '',
  `Every paid product the catalog replaces has its own page with a direct answer, a comparison and download links (also in ru, es and zh): [the full list](${altURL('en')}).`,
  '',
  ...PRODUCTS.map(p => `- [${mdText(ALT.en.h1(p.name))}](${new URL('index.md', altURL('en', p.slug)).href}): ${mdText(p.apps.map(a => a.name).join(', '))}`),
  '',
  ...COLLECTIONS.flatMap(col => {
    const list = col.apps.map(id => apps.find(a => a.id === id)).filter(Boolean);
    return list.length ? [`## ${t('en', `${col.id}.title`)}`, '', ...list.map(appLine), ''] : [];
  }),
  ...byCat.flatMap(({ c, list }) => [`## ${catName('en', c.id)}`, '', ...list.map(appLine), '']),
  '## Optional',
  '',
  `- [Sandbox rules](${new URL('rules.json', SITE).href}): how independent authors submit apps and how the community votes`,
  `- Pages in other languages: replace \`/en/\` with \`/ru/\`, \`/es/\` or \`/zh/\` in any page or Markdown address`,
  '',
].join('\n'));

// IndexNow: файл ключа в корне сайта подтверждает, что уведомления о страницах шлёт владелец, а indexnow.json
// хранит отпечатки страниц, с которыми следующая публикация сравнит свои
await write(`${INDEXNOW_KEY}.txt`, INDEXNOW_KEY);
await write('indexnow.json', `${JSON.stringify(FINGERPRINTS, null, 1)}\n`);

const lastmod = (catalog.updated || new Date().toISOString()).slice(0, 10);
await write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.map(u => `  <url>
    <loc>${esc(u.loc)}</loc>
    <lastmod>${lastmod}</lastmod>
${u.alt.map(([hl, href]) => `    <xhtml:link rel="alternate" hreflang="${hl}" href="${esc(href)}"/>`).join('\n')}${(u.images || []).map(src => `\n    <image:image><image:loc>${esc(src)}</image:loc></image:image>`).join('')}
  </url>`).join('\n')}
</urlset>
`);

console.log(`Сайт собран в ${OUT}: ${apps.length} приложений × ${LANGS.length} языка, ${urls.length} адресов в sitemap.xml, адрес ${SITE.href}`);
