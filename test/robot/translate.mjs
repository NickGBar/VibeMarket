// Проверка перевода находок (scripts/translate.mjs) без настоящего Claude API: клиент поддельный.
// И сборка сайта с переводом, который робот положил в catalog.json → i18n.
//   npm test
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_MODEL, LANGS, createTranslator, request, translatePick, validTranslation } from '../../scripts/translate.mjs';

const REPO = new URL('../../', import.meta.url).pathname;
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};
const rejects = async (fn, pattern) => {
  try { await fn(); return false; } catch (error) { return pattern.test(error.message); }
};

const good = {
  ru: { desc: 'Заметки в Markdown без облака.', about: 'Notes хранит заметки в обычных файлах Markdown на диске.' },
  en: { desc: 'Markdown notes without a cloud.', about: 'Notes keeps notes as plain Markdown files on disk.' },
  es: { desc: 'Notas en Markdown sin nube.', about: 'Notes guarda las notas como archivos Markdown en el disco.' },
  zh: { desc: '无需云端的 Markdown 笔记。', about: 'Notes 将笔记以普通 Markdown 文件保存在磁盘上。' },
};
const pick = { id: 'notes', name: 'Notes', desc: 'markdown notes, no cloud!!', about: '' };
const fakeClient = reply => {
  const calls = [];
  return { calls, beta: { messages: { create: async params => { calls.push(params); return reply; } } } };
};
const message = (text, stop = 'end_turn', extra = {}) => ({ stop_reason: stop, stop_details: null, content: [{ type: 'text', text }], ...extra });

// Запрос
const params = request(pick);
check('запрос: модель по умолчанию, низкое усилие, JSON-схема на все языки', params.model === DEFAULT_MODEL && params.output_config.effort === 'low'
  && params.output_config.format.type === 'json_schema' && params.output_config.format.schema.required.join() === LANGS.join());
check('запрос: запасная модель при отказе', params.fallbacks === 'default' && params.betas.includes('server-side-fallback-2026-07-01'));
check('запрос: текст находки идёт данными в сообщении пользователя', JSON.parse(params.messages[0].content).desc === pick.desc && !params.system.includes(pick.desc));
check('запрос: своя модель без запасной', !('fallbacks' in request(pick, 'claude-haiku-5-5')) && request(pick, 'claude-haiku-5-5').model === 'claude-haiku-5-5');

// Ответ
const ok = fakeClient(message(JSON.stringify(good)));
const out = await translatePick(ok, pick);
check('перевод: четыре языка из ответа', LANGS.every(l => out[l].desc === good[l].desc && out[l].about === good[l].about) && ok.calls.length === 1);
check('отказ модели — ошибка', await rejects(() => translatePick(fakeClient({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }), pick), /отказалась \(cyber\)/));
check('оборванный ответ — ошибка', await rejects(() => translatePick(fakeClient(message('{"ru":', 'max_tokens')), pick), /max_tokens/));
check('не JSON — ошибка', await rejects(() => translatePick(fakeClient(message('Sure! Here it is')), pick), /JSON/));

// Проверка текста
const broken = (lang, field, value) => ({ ...good, [lang]: { ...good[lang], [field]: value } });
check('нет языка — отклонён', await rejects(() => validTranslation({ ru: good.ru, en: good.en, es: good.es }), /zh/));
check('пустое описание — отклонено', await rejects(() => validTranslation(broken('es', 'desc', ' ')), /es\.desc/));
check('слишком длинное описание — отклонено', await rejects(() => validTranslation(broken('en', 'desc', 'x'.repeat(121))), /en\.desc/));
check('слишком длинный about — отклонён', await rejects(() => validTranslation(broken('ru', 'about', 'я'.repeat(801))), /ru\.about/));
check('HTML — отклонён', await rejects(() => validTranslation(broken('en', 'about', 'Fast <script>alert(1)</script>')), /разметка/));
check('ссылка Markdown — отклонена', await rejects(() => validTranslation(broken('zh', 'about', '见 [站点](https://x.example)')), /разметка/));
check('пробелы и переносы схлопываются', validTranslation(broken('ru', 'about', '  Две\n\nстроки  ')).ru.about === 'Две строки');
check('пустой about допустим', validTranslation(broken('es', 'about', '')).es.about === '');

// Без ключа перевод выключен и пакет даже не грузится
check('без ANTHROPIC_API_KEY переводчика нет', (await createTranslator({})) === null);

// Сборка: перевод робота из catalog.json → i18n попадает на страницы, ручной перевод важнее
const TMP = mkdtempSync(join(tmpdir(), 'vibemarket-translate-'));
try {
  for (const file of ['index.html', 'locales', 'scripts', 'rules.json', 'server.json', 'package.json']) cpSync(join(REPO, file), join(TMP, file), { recursive: true });
  const catalog = JSON.parse(readFileSync(join(REPO, 'catalog.json'), 'utf8'));
  const manual = catalog.picks[0];
  catalog.picks = [
    { ...manual, i18n: { ru: { desc: 'НЕ ДОЛЖНО ПОПАСТЬ.', about: '' } } },
    { id: 'notes-test', name: 'Notes', cat: 'work', repo: 'neo/notes', lic: 'MIT', stars: 10, glyph: 'blocks', c: 'ff0000', desc: pick.desc, about: 'src', os: 'mwl', issue: 1,
      addedAt: '2026-12-01T00:00:00Z', checkedAt: '2026-12-01T00:00:00Z', i18n: { ...good, en: { desc: 'Markdown <b>notes</b> without a cloud.', about: '' } } },
  ];
  writeFileSync(join(TMP, 'catalog.json'), JSON.stringify(catalog));
  execFileSync('node', [join(TMP, 'scripts/build-site.mjs'), join(TMP, '_site')], { env: { ...process.env, SITE_URL: 'https://example.github.io/VibeMarket/' }, stdio: 'ignore' });
  const page = lang => readFileSync(join(TMP, `_site/${lang}/app/notes-test/index.html`), 'utf8');
  check('страница находки: русский перевод робота', page('ru').includes(good.ru.desc) && page('ru').includes(good.ru.about));
  check('страница находки: китайский и испанский', page('zh').includes(good.zh.desc) && page('es').includes(good.es.about));
  check('страница находки: перевод экранирован', page('en').includes('Markdown &lt;b&gt;notes&lt;/b&gt;') && !page('en').includes('<b>notes</b>'));
  check('пустой about перевода — берётся about из GitHub', page('en').includes('>src<'));
  const manualPage = readFileSync(join(TMP, `_site/ru/app/${manual.id}/index.html`), 'utf8');
  check('ручной перевод (PICK_RU) важнее перевода робота', !manualPage.includes('НЕ ДОЛЖНО ПОПАСТЬ'));
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\nОшибок: ${failures}` : '\nВсе проверки пройдены');
process.exit(failures ? 1 : 0);
