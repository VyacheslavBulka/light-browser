'use strict';
// Меню настроек (полноэкранный лист) и экран первого запуска.
// Вся логика темы живёт в app.js: сюда передаётся объект `ax` с доступом к ней.

// ---------- поисковые системы (те же, что в src/tabs/omnibox.rs) ----------
const SEARCH_ENGINES = [
  { id: 'duckduckgo', name: 'DuckDuckGo', note: 'Без слежки и персональной выдачи' },
  { id: 'google', name: 'Google', note: 'Самая полная выдача, но с персональной подборкой' },
  { id: 'yandex', name: 'Яндекс', note: 'Лучше всех ищет по рунету' },
  { id: 'bing', name: 'Bing', note: 'Поиск Microsoft' },
  { id: 'brave', name: 'Brave Search', note: 'Собственный индекс, без слежки' },
  { id: 'startpage', name: 'Startpage', note: 'Выдача Google без слежки' },
  { id: 'ecosia', name: 'Ecosia', note: 'На доход от рекламы сажают деревья' },
  { id: 'custom', name: 'Свой адрес', note: 'Адрес страницы результатов, %s — место запроса' },
];

// ---------- подмена для сайтов (те же, что в src/tabs/identity.rs) ----------
const AGENTS = [
  { id: 'default', name: 'Как есть', note: 'Сайты видят настоящий Light Browser' },
  { id: 'chrome', name: 'Chrome', note: 'Google Chrome на Windows — самый частый браузер' },
  { id: 'firefox', name: 'Firefox', note: 'Firefox на Windows' },
  { id: 'safari', name: 'Safari', note: 'Safari на Mac' },
  { id: 'android', name: 'Android', note: 'Chrome на телефоне: сайты покажут мобильную версию' },
  { id: 'iphone', name: 'iPhone', note: 'Safari на iPhone: сайты покажут мобильную версию' },
  { id: 'custom', name: 'Свой', note: 'Любая строка латиницей, до 512 знаков' },
];
const REFERERS = [
  { id: 'default', name: 'Как есть', note: 'Как в Chrome: другим сайтам — только адрес сайта, без страницы' },
  { id: 'off', name: 'Не отправлять', note: 'Сайты не узнают, откуда вы пришли' },
  { id: 'site', name: 'С того же сайта', note: 'Каждый сайт думает, что вы пришли с него самого. Выручает, когда картинка или файл не открываются по прямой ссылке' },
  { id: 'custom', name: 'Свой адрес', note: 'Все запросы будто идут с этого адреса' },
];
// Свой User-Agent: печатная латиница до 512 знаков (как valid_agent в Rust).
const agentOk = (v) => !!v && v.length <= 512 && /^[\x20-\x7e]+$/.test(v);
// Свой Referer: адрес http(s), без схемы — https:// (как clean_referer в Rust).
function refererOk(v) {
  v = String(v || '').trim();
  if (!v || v.length > 2048) return false;
  try { const u = new URL(v.includes('://') ? v : `https://${v}`); return /^https?:$/.test(u.protocol) && !!u.hostname; } catch { return false; }
}

// Свой адрес: http(s), с %s, и запрос не может поменять сайт (как valid_template в Rust).
function searchTemplateOk(t) {
  t = String(t || '').trim();
  if (!t.includes('%s') || t.length > 1024) return false;
  const host = (fill) => {
    try { const u = new URL(t.replaceAll('%s', fill)); return /^https?:$/.test(u.protocol) ? u.hostname : null; } catch { return null; }
  };
  const a = host('a');
  return !!a && a === host('b');
}

// Как называть выбранную систему в подписях: «Запрос уходит в …».
function searchEngineName(b) {
  if (b?.search_engine === 'custom' && searchTemplateOk(b.search_custom)) {
    return new URL(b.search_custom.trim().replaceAll('%s', 'q')).hostname.replace(/^www\./, '');
  }
  return (SEARCH_ENGINES.find((e) => e.id === b?.search_engine) || SEARCH_ENGINES[0]).name;
}

// Запрос со страницы результатов любой системы или своего адреса (как search_query в Rust).
function searchQueryOf(href, custom) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, '');
  const search = u.pathname.replace(/\/+$/, '') === '/search';
  const p = (k) => u.searchParams.get(k);
  const clean = (q) => (q && q.trim()) || null;
  const domain = (d) => host === d || host.endsWith('.' + d);
  const brand = (b) => new RegExp(`^${b}\\.[a-z]+(\\.[a-z]+)?$`).test(host) && host.length - b.length <= 7;
  if (domain('duckduckgo.com')) return clean(p('q'));
  if (search && brand('google')) return p('udm') === '50' ? null : clean(p('q'));
  if (search && (brand('yandex') || host === 'ya.ru')) return clean(p('text'));
  if (search && (domain('bing.com') || domain('ecosia.org') || host === 'search.brave.com')) return clean(p('q'));
  if (domain('startpage.com') && (search || /^\/(sp\/search|do\/d?search)$/.test(u.pathname))) return clean(p('query') || p('q'));
  if (!searchTemplateOk(custom)) return null;
  const MARK = 'lbquerymark';
  const t = new URL(String(custom).trim().replaceAll('%s', MARK));
  if (t.hostname !== u.hostname) return null;
  const cut = (s, tpl) => {
    const i = tpl.indexOf(MARK);
    const pre = tpl.slice(0, i), post = tpl.slice(i + MARK.length);
    return s.length >= pre.length + post.length && s.startsWith(pre) && s.endsWith(post) ? s.slice(pre.length, s.length - post.length) : null;
  };
  for (const [k, v] of t.searchParams) {
    if (v.includes(MARK)) return t.pathname === u.pathname && p(k) != null ? clean(cut(p(k), v)) : null;
  }
  if (!t.pathname.includes(MARK)) return null;
  const mid = cut(u.pathname, t.pathname);
  try { return mid == null ? null : clean(decodeURIComponent(mid)); } catch { return null; }
}

function createPanels(ax) {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const { esc } = ax;

  const SECTIONS = [
    { id: 'look', icon: 'palette', title: 'Внешний вид', desc: 'Тема, цвета и шрифт. Всё меняется сразу.' },
    { id: 'layout', icon: 'layout', title: 'Раскладка', desc: 'Где живут вкладки и сколько воздуха вокруг.' },
    { id: 'search', icon: 'sparkles', title: 'Поиск и ИИ', desc: 'Поисковая система, Google AI Mode и прокси только для ИИ.' },
    { id: 'translate', icon: 'translate', title: 'Перевод', desc: 'Страницы на других языках — в пару кликов.' },
    { id: 'passwords', icon: 'lock', title: 'Пароли', desc: 'Сохранённые входы, генератор и автозаполнение.' },
    { id: 'memory', icon: 'cpu', title: 'Память', desc: 'Спящие вкладки не занимают ни мегабайта.' },
    { id: 'data', icon: 'database', title: 'Данные', desc: 'Закладки, история, реклама и расширения.' },
    { id: 'system', icon: 'monitor', title: 'Система', desc: 'Установка, обновления и браузер по умолчанию.' },
    { id: 'keys', icon: 'keyboard', title: 'Клавиши', desc: 'Привычные сочетания плюс пара своих.' },
  ];
  const LAYOUTS = [
    { v: 'one', name: 'Одна строка', note: 'Вкладки и адрес рядом. Максимум места.' },
    { v: 'two', name: 'Две строки', note: 'Классика: вкладки сверху, адрес под ними.' },
    { v: 'side', name: 'Сбоку', note: 'Вертикальные вкладки слева.' },
  ];
  const KEYS = [
    ['Ctrl T', 'Новая вкладка'], ['Ctrl W', 'Закрыть вкладку'], ['Ctrl Shift T', 'Вернуть закрытую'],
    ['Ctrl Tab', 'Следующая вкладка'], ['Ctrl 1…9', 'Вкладка по номеру'], ['Ctrl L', 'Адресная строка'],
    ['Ctrl K', 'Панель ИИ'], ['Ctrl Enter', 'Спросить ИИ из адресной строки'], ['Alt Enter', 'Открыть в новой вкладке'],
    ['Ctrl D', 'Закладка'], ['Ctrl Shift B', 'Страница закладок'], ['Ctrl H', 'История'], ['Ctrl J', 'Загрузки'], ['Ctrl F', 'Найти на странице'], ['F5', 'Обновить'], ['Alt ← → / кнопки мыши', 'Назад, вперёд'], ['Ctrl ,', 'Настройки'],
    ['Ctrl Shift R', 'Обновить без кэша'], ['Ctrl + −', 'Масштаб'], ['Ctrl 0', 'Обычный масштаб'], ['Ctrl M', 'Выключить звук вкладки'],
    ['Колесо', 'Громкость вкладки — над её значком звука'],
    ['Ctrl P', 'Печать'], ['Ctrl U', 'Исходный код страницы'], ['F12', 'Инструменты разработчика'],
  ];

  const sheet = $('#sheet');
  const onb = $('#onb');
  let built = false;
  let section = 'look';
  // Перенос из браузеров: какой идёт сейчас и чем закончился каждый.
  let importState = { busy: '', res: {} };
  let onbPick = '';
  // Значок браузера — буква, без чужих логотипов.
  const MARK = { chrome: 'C', edge: 'E', yandex: 'Я', opera: 'O', opera_gx: 'GX', brave: 'B', vivaldi: 'V', chromium: 'C', firefox: 'F', zen: 'Z' };

  // ---------- общие кусочки разметки ----------
  const kbd = (combo) => combo.split(' ').map((k) => `<kbd>${esc(k)}</kbd>`).join('');
  const toggle = (attr, key) => `<input type="checkbox" class="tg" ${attr}="${key}">`;
  const row = (title, note, control, extra = '') =>
    `<div class="srow" ${extra}><span class="sl"><b>${title}</b>${note ? `<small>${note}</small>` : ''}</span><span class="sc">${control}</span></div>`;
  // Ползунок с пузырьком значения над бегунком: виден, пока тянешь, при наведении и фокусе.
  const range = (attrs) => `<span class="rng"><input type="range" ${attrs}><output class="bub" aria-hidden="true"></output></span>`;
  const engineChips = () => `<span class="chips" role="radiogroup" aria-label="Поисковая система">${SEARCH_ENGINES.map((e) =>
    `<button class="chip" role="radio" data-engine="${e.id}">${icon('check')}<span>${e.name}</span></button>`).join('')}</span>`;
  const pickChips = (list, attr, label) => `<span class="chips" role="radiogroup" aria-label="${label}">${list.map((e) =>
    `<button class="chip" role="radio" ${attr}="${e.id}">${icon('check')}<span>${e.name}</span></button>`).join('')}</span>`;
  // Что показывает пузырёк над ползунком.
  const BUBBLE = {
    hue: (v) => `${v}°`,
    tint: (v) => `${Math.round((v / 0.06) * 100)}%`,
    fontSize: (v) => `${v} px`,
    radius: (v) => `${v} px`,
    gap: (v) => `${v} px`,
    speed: (v) => (v ? `×${v}` : 'выкл'),
    aiWidth: (v) => `${v} px`,
    live_tabs: (v) => (v ? `${v} ${plural(v, 'вкладка', 'вкладки', 'вкладок')}` : 'без лимита'),
    sleep_minutes: (v) => (v ? `${v} мин` : 'никогда'),
  };
  // «Свой адрес» нажат, но годного шаблона ещё нет: поле открыто, система прежняя.
  let customOpen = false;
  const presetCards = (big) => Object.entries(ax.PRESETS).map(([k, p]) =>
    `<button class="preset${big ? ' big' : ''}" data-preset="${k}" data-mode="${p.mode}" data-oled="${p.oled}" style="--h:${p.hue};--c:${p.tint};--acc:${p.accent}">
      <span class="pv"><i class="a"><b></b><b></b><b></b></i><i class="b"><b></b><b></b></i><i class="c"></i></span>
      <span class="pn">${p.name}<i class="ok">${icon('check')}</i></span></button>`).join('');
  const layoutCards = () => LAYOUTS.map((l) =>
    `<button class="lcard" data-layout-pick="${l.v}"><span class="lmini" data-l="${l.v}"><i class="t"></i><i class="s"></i><i class="p"></i></span>
      <span class="ln"><b>${l.name}</b><small>${l.note}</small></span></button>`).join('');
  const swatches = () => ax.ACCENTS.map((c) => `<button class="sw" data-accent="${c}" style="--sw:${c}" title="${c}"></button>`).join('') +
    '<label class="sw own" title="Свой цвет"><input type="color" data-key="accent"></label>';
  const preview = () => `<div class="pvw" id="pvw"><div class="pvw-bar"><i class="pvw-nav"></i><span class="pvw-tabs"><i class="on"></i><i></i><i></i></span><i class="pvw-omni"></i><i class="pvw-dot"></i></div>
    <div class="pvw-main"><i class="pvw-side"><b></b><b></b><b></b></i><i class="pvw-page"><b></b><b></b><b></b><b></b></i><i class="pvw-ai"><b></b><b></b></i></div></div>`;

  // ---------- лист настроек ----------
  function build() {
    const S = {
      look: `
        ${preview()}
        <h4>Темы</h4><div class="presets">${presetCards(false)}</div>
        <h4>Цвет</h4><div class="card">
          ${row('Режим', 'Авто — как в Windows', '<span class="seg" data-key="mode"><button data-v="dark">Тёмный</button><button data-v="light">Светлый</button><button data-v="system">Авто</button></span>')}
          ${row('Акцент', 'Кнопки, ссылки, выделение', `<span class="swatches">${swatches()}</span>`)}
          ${row('Оттенок фона', '', range('class="hue" min="0" max="360" step="1" data-key="hue"'))}
          ${row('Насыщенность фона', '0 — чистый серый', range('min="0" max="0.06" step="0.002" data-key="tint"'))}
          ${row('Чистый чёрный', 'Для OLED-экранов', toggle('data-key', 'oled'))}
        </div>
        <h4>Новая вкладка</h4><div class="card" data-kw="обои wallpaper фон newtab zip">
          <div class="srow col"><span class="sl"><b>Живые обои</b><small>ZIP с видео (mp4/webm) или картинкой — в том числе из Wallpaper Engine</small></span></div>
          <div class="wp-list" id="wpList"></div>
          <div class="wp-acts">
            <button class="btn primary" data-act="wp-import" type="button">Импорт ZIP…</button>
            <button class="btn ghost" data-act="wp-clear" type="button">Без обоев</button>
            <input type="file" id="wpFile" accept=".zip,application/zip" hidden>
          </div>
        </div>
        <h4>Сайты</h4><div class="card">
          ${row('Тема сайтов', 'Сайты получают тему Light Browser: в тёмном режиме DuckDuckGo, GitHub, YouTube и другие сами становятся тёмными', '<span class="pill-v" id="siteScheme"></span>')}
          ${row('Тёмные сайты принудительно', 'Затемняет и сайты без своей тёмной темы. Применится после перезапуска Light Browser.', toggle('data-bkey', 'force_dark'), 'id="forceDarkRow"')}
        </div>
        <h4>Текст</h4><div class="card">
          ${row('Шрифт', '', '<select data-key="font"><option value="system">Системный</option><option value="rounded">Округлый</option><option value="mono">Моноширинный</option><option value="serif">С засечками</option><option value="custom">Свой…</option></select>')}
          ${row('Название шрифта', 'Любой установленный', '<input type="text" data-key="customFont" placeholder="Inter">', 'data-show="font=custom"')}
          ${row('Размер текста', '', `${range('min="11" max="15" step="0.5" data-key="fontSize"')}<output data-out="fontSize"></output>`)}
        </div>
        <h4>Свой CSS</h4>
        <div class="card pad"><textarea data-key="customCss" spellcheck="false" placeholder=".tab.on { box-shadow: inset 0 -2px var(--acc) }"></textarea>
          <small class="css-cut" id="cssCut" hidden>Загрузки извне (url(), @import, шрифты) не применяются</small>
          <div class="btns"><button class="btn" data-act="copy">Скопировать тему</button><button class="btn" data-act="import-toggle">Вставить тему</button><button class="btn ghost" data-act="reset">Сбросить всё</button></div>
          <div class="import-box" hidden><textarea id="themeJson" spellcheck="false" placeholder='{"accent":"#ff7aa2","radius":14}'></textarea><div class="btns"><button class="btn primary" data-act="import-apply">Применить</button></div></div>
        </div>`,
      layout: `
        <div class="lcards">${layoutCards()}</div>
        <h4>Вкладки</h4><div class="card" data-kw="вкладки сжатый расширенный иконка название tab">
          ${row('Вид вкладок', 'Сжатый — только значок у неактивных. Расширенный — значок и название у всех', '<span class="seg" data-key="tabStyle"><button type="button" data-v="compact">Сжатый</button><button type="button" data-v="expanded">Расширенный</button></span>')}
        </div>
        <h4>Форма</h4><div class="card">
          ${row('Скругления', '', `${range('min="0" max="18" step="1" data-key="radius"')}<output data-out="radius"></output>`)}
          ${row('Отступы', '0 — страница во всё окно', `${range('min="0" max="14" step="1" data-key="gap"')}<output data-out="gap"></output>`)}
        </div>
        <h4>Элементы</h4><div class="card">
          ${row('Кнопки навигации', 'Назад, вперёд, обновить', toggle('data-key', 'showNav'))}
          ${row('Кнопка ИИ', 'Панель открывается и по Ctrl+K', toggle('data-key', 'showAiBtn'))}
          ${row('Островок', 'Чёлка сверху: видео на других вкладках и загрузки', toggle('data-key', 'island'))}
          ${row('Видео в островке', 'Навели мышь на чёлку — из неё вылетает видео той вкладки', toggle('data-key', 'islandVideo'), 'id="islVideoRow"')}
          ${row('Кнопка «Видео в окне»', 'В островке: видео в отдельное окошко, его можно таскать и закрыть', toggle('data-key', 'islandPip'), 'id="islPipRow"')}
          ${row('Островок при вкладках сбоку', 'Сверху — над страницей, в панели — над вкладками', '<span class="seg" data-key="islandSide"><button data-v="top">Сверху</button><button data-v="panel">В панели</button></span>', 'data-show="layout=side"')}
          ${row('Полный адрес', 'Иначе — только домен', toggle('data-key', 'fullUrl'))}
        </div>
        <h4>Движение</h4><div class="card">
          ${row('Скорость анимаций', '0 — выключены', `${range('min="0" max="2" step="0.25" data-key="speed"')}<output data-out="speed"></output>`)}
        </div>`,
      search: `
        <div class="card">
          <div class="srow col" data-kw="поисковик поисковая система поиск по умолчанию google yandex brave"><span class="sl"><b>Поисковая система</b><small id="seNote"></small></span>${engineChips()}</div>
          <div class="srow" id="seCustomRow" data-kw="свой адрес поиска шаблон %s"><span class="inline"><input type="text" id="seCustomIn" placeholder="https://example.com/search?q=%s" spellcheck="false"><button class="btn primary" data-act="search-custom">Применить</button></span></div>
          ${row('Двойной поиск', 'Запрос уходит в <span class="se-name">DuckDuckGo</span> и сразу в AI Mode — и из адресной строки, и из поиска на странице', toggle('data-bkey', 'double_search'))}
        </div>
        <h4>Панель ИИ</h4><div class="card">
          ${row('Прокси только для AI Mode', 'Вкладки ходят напрямую. Пусто — без прокси.', '')}
          <div class="srow"><span class="inline"><input type="text" id="proxyIn" placeholder="socks5://127.0.0.1:1080" spellcheck="false"><button class="btn primary" data-act="proxy">Применить</button></span></div>
          ${row('Ширина панели', 'Или потяните за край панели', `${range('min="280" max="900" step="10" data-key="aiWidth"')}<output data-out="aiWidth"></output>`)}
        </div>`,
      translate: ax.translate.sectionHtml(),
      memory: `
        <div class="card">
          ${row('Фоновых вкладок в памяти', '<span id="liveOut"></span>', range('min="0" max="10" step="1" data-bkey="live_tabs"'), 'data-kw="живые вкладки лимит"')}
          ${row('Усыплять вкладки', '<span id="sleepOut"></span>', range('min="0" max="120" step="5" data-bkey="sleep_minutes"'), 'data-kw="сон спящие таймер минуты"')}
        </div>
        <h4>Сейчас в памяти</h4>
        <div class="card">
          <div class="srow"><span class="sl"><b id="memTotal">—</b><small id="memSysNote">Личная память процессов браузера (включая WebView2)</small></span>
            <span class="sc"><button class="btn" data-act="mem-refresh" type="button">Обновить</button></span></div>
          <div class="mem-list" id="memList"></div>
        </div>
        <div class="note">${icon('moon')}<span>Чип в шапке и число здесь — личная память Light Browser и WebView2. В диспетчере задач WebView2 часто отдельной строкой («Microsoft Edge WebView2»), поэтому у пункта «Light Browser» может быть всего несколько МБ. Спящая вкладка полностью выгружается — остаются адрес, заголовок и прокрутка.</span></div>`,
      passwords: `
        <div class="card">
          <div class="srow" data-kw="пароли csv импорт яндекс chrome edge password passwords">
            <span class="sl"><b>Импорт из CSV</b><small id="pwNote">Экспорт Яндекса, Chrome или Edge (url, username, password). Если пароли отображались неверно — импортируйте CSV ещё раз, затем удалите файл.</small></span>
            <span class="sc"><button class="btn primary" data-act="pw-import" type="button" id="pwImportBtn">Выбрать CSV…</button></span>
          </div>
          <input id="pwFile" type="file" accept=".csv,text/csv" hidden>
        </div>
        <h4>Генератор</h4>
        <div class="card" data-kw="генератор пароль password generator создать случайный">
          <div class="pw-gen">
            <div class="pw-gen-out"><code id="pwGenOut">••••••••••••</code>
              <button class="btn" data-act="pw-gen" type="button">Создать</button>
              <button class="btn primary" data-act="pw-gen-copy" type="button">Копировать</button></div>
            <div class="pw-gen-opts">
              <label>Длина <input type="number" id="pwGenLen" min="8" max="64" value="16"></label>
              <label><input type="checkbox" id="pwGenUpper" checked> A–Z</label>
              <label><input type="checkbox" id="pwGenLower" checked> a–z</label>
              <label><input type="checkbox" id="pwGenDigits" checked> 0–9</label>
              <label><input type="checkbox" id="pwGenSymbols"> !@#$</label>
            </div>
          </div>
        </div>
        <h4>Сохранённые <small id="pwCount" class="pw-count"></small></h4>
        <div class="card pw-tools">
          <div class="srow" data-kw="поиск пароль логин email сайт">
            <span class="sl"><b>Поиск</b><small>По сайту или логину / email</small></span>
            <span class="sc"><input type="search" id="pwSearch" class="pw-search" placeholder="сайт или логин…" spellcheck="false" autocomplete="off"></span>
          </div>
        </div>
        <div class="card" id="pwList"><div class="srow"><span class="sl"><b>Пока пусто</b><small>Войдите на сайт — Light Browser предложит сохранить пароль. Или импортируйте CSV.</small></span></div></div>
        <div class="note">${icon('lock')}<span>Пароли шифруются Windows DPAPI и лежат только у вас. На странице показываются входы для этого сайта и близких адресов (например .org и .ru одного сервиса).</span></div>`,
      data: `
        <div class="card">
          <div class="srow" data-kw="закладки bookmarks страница библиотека ctrl shift b">
            <span class="sl"><b>Закладки</b><small>Все сохранённые адреса на одной странице (Ctrl+Shift+B)</small></span>
            <span class="sc"><button class="btn" data-act="open-bookmarks" type="button">Открыть</button></span></div>
          <div class="srow" data-kw="история history посещения ctrl h">
            <span class="sl"><b>История</b><small>Недавние посещения (Ctrl+H)</small></span>
            <span class="sc"><button class="btn" data-act="open-history" type="button">Открыть</button></span></div>
          <div class="srow" data-kw="загрузки downloads файлы">
            <span class="sl"><b>Загрузки</b><small>Скачанные файлы на странице</small></span>
            <span class="sc"><button class="btn" data-act="open-downloads-page" type="button">Открыть</button></span></div>
        </div>
        <div class="card imp-card">
          <div class="imp-head"><div class="hero-ic">${icon('download')}</div>
            <div class="hero-t"><b>Перенести из другого браузера</b><small>Закладки и история последнего профиля. Своя история Light Browser — файл history.lbh в профиле. Пароли — в разделе «Пароли».</small></div></div>
          <div id="impList"></div></div>
        <div class="card">
          ${row('Убирать метки слежки из ссылок', 'utm_*, fbclid, gclid, yclid и другие: сайт не узнает, откуда вы пришли. Формы и кнопку «Назад» это не трогает.', toggle('data-bkey', 'strip_tracking'), 'data-kw="utm приватность трекинг метки слежка"')}
          ${row('Блокировать рекламу и трекеры', 'Режет запросы к известным рекламным и аналитическим доменам (в духе EasyList). Без подписки на списки.', toggle('data-bkey', 'adblock'), 'data-kw="реклама adblock трекер easylist блокировка"')}
        </div>
        <h4>Расширения</h4>
        <div class="card" data-kw="расширения extensions chrome webview плагин addon">
          ${row('Загружать расширения', 'Распакованные расширения Chromium из папки профиля. Нужен перезапуск Light Browser. Поддержка экспериментальная (WebView2).', toggle('data-bkey', 'extensions_enabled'), 'data-kw="расширения extensions chrome"')}
          <div class="srow"><span class="sl"><b>Папка расширений</b><small id="extFolderNote">Каждая подпапка с manifest.json — одно расширение</small></span>
            <span class="sc"><button class="btn" data-act="ext-folder" type="button">Открыть папку</button>
            <button class="btn ghost" data-act="ext-refresh" type="button">Обновить</button></span></div>
          <div class="ext-list" id="extList"><small style="color:var(--t3);padding:4px 2px">Пока пусто — положите распакованное расширение в папку</small></div>
        </div>
        <h4>Подмена для сайтов</h4><div class="card">
          <div class="srow col" data-kw="user agent юзер агент useragent ua браузер подмена маскировка мобильная версия"><span class="sl"><b>User-Agent</b><small id="uaNote"></small></span>${pickChips(AGENTS, 'data-ua', 'User-Agent')}<code class="ua-str" id="uaStr"></code></div>
          <div class="srow" id="uaCustomRow" data-kw="свой user agent строка"><span class="inline"><input type="text" id="uaCustomIn" placeholder="Mozilla/5.0 (…)" spellcheck="false" maxlength="512"><button class="btn primary" data-act="ua-custom">Применить</button></span></div>
          <div class="srow col" id="refRow" data-kw="referer реферер referrer рефер откуда пришли подмена ссылка картинки хотлинк"><span class="sl"><b>Referer</b><small id="refNote"></small></span>${pickChips(REFERERS, 'data-ref', 'Referer')}</div>
          <div class="srow" id="refCustomRow" data-kw="свой referer адрес"><span class="inline"><input type="text" id="refCustomIn" placeholder="https://www.google.com/" spellcheck="false"><button class="btn primary" data-act="ref-custom">Применить</button></span></div>
        </div>
        <div class="note">${icon('globe')}<span id="idNote"></span></div>`,
      system: `
        <div class="card">
          <div class="srow" id="instRow"><span class="sl"><b>Установка</b><small id="instNote"></small></span><span class="sc"><button class="btn primary" data-act="install" id="instBtn">Установить</button></span></div>
          <div class="srow"><span class="sl"><b>Браузер по умолчанию</b><small id="defNote"></small></span><span class="sc"><button class="btn" data-act="default" id="defBtn">Открыть параметры</button></span></div>
          ${row('Отрисовка страниц', 'Если страницы мигают, когда двигаете окно, или Light Browser закрывается сам (чаще на NVIDIA). Применится после перезапуска Light Browser', '<select data-bkey="gpu"><option value="auto">Авто</option><option value="no_dmabuf">Без DMA-BUF</option><option value="no_compositing">Без ускорения</option><option value="off">Ничего не менять</option></select>', 'id="gpuRow" hidden data-kw="nvidia мигание видеокарта wayland hyprland dmabuf"')}
        </div>
        <div class="card">
          <div class="srow" id="updRow"><span class="sl"><b>Обновления</b><small id="updNote"></small></span><span class="sc"><button class="btn" data-act="update" id="updSet">Проверить</button></span></div>
          ${row('Проверять автоматически', 'Раз в несколько часов Light Browser узнаёт у GitHub номер последней версии', toggle('data-bkey', 'check_updates'))}
        </div>
        <div class="card">
          ${row('Отправлять отчёты об ошибках', 'Автоматически отправлять разработчику отчёт, если Light Browser вылетит. Без адресов страниц и личных данных.', toggle('data-bkey', 'crash_reports'), 'data-kw="отчёт ошибка вылет краш crash баг падение"')}
          <div class="srow" data-kw="баг ошибка отчёт проблема жалоба не работает"><span class="sl"><b>Сообщить о проблеме</b><small>Что-то сломалось или ведёт себя странно — расскажите, это уйдёт разработчику</small></span><span class="sc"><button class="btn" data-act="bug-open" id="bugOpen">Сообщить о проблеме</button></span></div>
          <div class="bug-box" id="bugBox" hidden>
            <textarea id="bugText" maxlength="4000" placeholder="Что не работает?"></textarea>
            <label class="bug-log"><input type="checkbox" class="tg" id="bugLog" checked><span class="sl"><b>Приложить журнал</b><small id="bugLogNote">Последние записи Light Browser о его работе</small></span></label>
            <div class="btns"><button class="btn primary" data-act="bug-send" id="bugSend">Отправить</button><button class="btn ghost" data-act="bug-cancel">Отмена</button></div>
          </div>
        </div>
        <div class="note">${icon('monitor')}<span id="sysNote"></span></div>
        <div class="about">${logoSvg(44, 'about')}<span><b>Light Browser</b><small id="verNote"></small></span></div>`,
      keys: `<div class="card keys">${KEYS.map(([k, v]) => `<div class="krow"><span>${v}</span><span>${kbd(k)}</span></div>`).join('')}</div>`,
    };

    sheet.innerHTML = `<div class="sheet-card set-v2">
      <header class="set-top">
        <div class="set-brand">${logoSvg(28, 'nav')}<div class="set-brand-t"><b>Настройки</b><small>Light Browser</small></div></div>
        <label class="sfind">${icon('search')}<input id="setFind" type="text" placeholder="Поиск по настройкам" spellcheck="false"></label>
        <button class="ib set-x" data-act="close" title="Закрыть">${icon('x')}</button>
      </header>
      <div class="set-body">
        <nav class="snav" aria-label="Разделы">
          ${SECTIONS.map((s) => `<button class="snav-b" data-sec="${s.id}"><span class="snav-ic">${icon(s.icon)}</span><span class="snav-tx"><b>${s.title}</b><small>${s.desc}</small></span></button>`).join('')}
        </nav>
        <div class="sbody">
          <header class="shead"><span><h2 id="secTitle"></h2><p id="secDesc"></p></span></header>
          <div class="sscroll" id="sscroll">${SECTIONS.map((s) => `<section class="ssec" data-sec="${s.id}"><h3 class="ssec-t">${s.title}</h3>${S[s.id]}</section>`).join('')}
            <div class="nothing" id="nothing">Ничего не нашлось</div></div>
        </div>
      </div>
    </div>`;
    built = true;
    bindSheet();
    show(section);
    sync();
  }

  function show(id) {
    section = id;
    const s = SECTIONS.find((x) => x.id === id) || SECTIONS[0];
    $$('.snav-b', sheet).forEach((b) => b.classList.toggle('on', b.dataset.sec === s.id));
    $$('.ssec', sheet).forEach((x) => { x.hidden = x.dataset.sec !== s.id; x.classList.toggle('in', x.dataset.sec === s.id); });
    $('#secTitle').textContent = s.title;
    $('#secDesc').textContent = s.desc;
    sheet.classList.remove('searching');
    $('#nothing').hidden = true;
    $('#sscroll').scrollTop = 0;
    if (s.id === 'memory') ax.send({ cmd: 'memory_stats' });
    if (s.id === 'look') ax.send({ cmd: 'wallpaper_list' });
    if (s.id === 'passwords') {
      ax.send({ cmd: 'passwords_list' });
      if (!$('#pwGenOut')?.dataset.ready) genPassword(false);
    }
    if (s.id === 'data') ax.send({ cmd: 'extensions_list' });
  }

  // Поиск по настройкам: показываем подходящие строки из всех разделов.
  function filter(q) {
    q = q.trim().toLowerCase();
    if (!q) { $$('.srow,.card,h4,.lcards,.presets,.pvw,.note,.krow', sheet).forEach((e) => e.classList.remove('miss')); show(section); return; }
    sheet.classList.add('searching');
    $('#secTitle').textContent = 'Поиск';
    $('#secDesc').textContent = `«${q}»`;
    let any = false;
    // В data-kw — слова, которых нет в тексте строки, но которыми её ищут.
    const text = (r) => `${r.textContent} ${r.dataset.kw || ''}`.toLowerCase();
    $$('.ssec', sheet).forEach((sec) => {
      let hit = false;
      $$('.srow,.krow', sec).forEach((r) => { const m = text(r).includes(q); r.classList.toggle('miss', !m); hit ||= m && !r.hidden; });
      $$('.card', sec).forEach((c) => c.classList.toggle('miss', !$$('.srow:not(.miss),.krow:not(.miss)', c).length && !c.textContent.toLowerCase().includes(q)));
      $$('h4,.lcards,.presets,.pvw,.note', sec).forEach((e) => e.classList.add('miss'));
      if (!hit && sec.querySelector('.hero-card')?.textContent.toLowerCase().includes(q)) { hit = true; sec.querySelector('.hero-card').classList.remove('miss'); }
      sec.hidden = !hit;
      any ||= hit;
    });
    $('#nothing').hidden = any;
  }

  function sync() {
    if (built) syncScope(sheet);
    if (onb.classList.contains('on')) syncScope(onb);
    const ds = document.getElementById('dsBtn');
    if (ds) {
      const name = searchEngineName(ax.B);
      ds.title = ax.B.double_search ? `Двойной поиск включён: ${name} + ИИ` : `Двойной поиск выключен: только ${name}`;
    }
    if (built) {
      const sys = ax.system();
      const win = sys.platform === 'windows';
      $('#instRow').hidden = !sys.can_install;
      $('#instNote').textContent = sys.installed ? 'Установлен в профиль пользователя, есть в меню «Пуск»' : 'Сейчас запущена переносная копия. Установка скопирует Light Browser в профиль и добавит в «Пуск».';
      $('#instBtn').textContent = sys.installed ? 'Обновить регистрацию' : 'Установить';
      $('#defNote').textContent = sys.default_browser ? 'Light Browser — браузер по умолчанию' : 'Сейчас по умолчанию другой браузер';
      $('#defBtn').textContent = win ? 'Открыть параметры' : 'Сделать основным';
      $('#sysNote').textContent = win
        ? 'Windows не разрешает программам самим становиться браузером по умолчанию: Light Browser откроет нужную страницу параметров, там достаточно выбрать Light Browser.'
        : 'Light Browser установлен пакетом (apt или pacman) и обновляется вместе с системой. Браузер по умолчанию меняется через xdg-settings.';
      syncUpdate(sys);
      $('#verNote').textContent = `Версия ${sys.version || ''} · Rust + ${win ? 'WebView2' : sys.platform === 'linux' ? 'WebKitGTK' : 'WebKit'}`;
      syncImportList(sys.browsers || []);
      const pv = $('#pvw');
      if (pv) pv.dataset.l = ax.A.layout;
      $('#cssCut').hidden = !ax.cssCut();
      $('#siteScheme').textContent = ax.A.mode === 'system' ? 'Как в системе' : document.documentElement.dataset.mode === 'light' ? 'Светлая' : 'Тёмная';
      $('#forceDarkRow').hidden = sys.platform !== 'windows';
      $('#gpuRow').hidden = sys.platform !== 'linux';
      $('#islVideoRow').hidden = !win;
      $('#islPipRow').hidden = !win;
      ax.translate.syncSheet();
    }
  }

  function syncUpdate(sys) {
    const u = ax.update();
    const b = $('#updSet');
    const checking = u?.phase === 'checking';
    b.disabled = checking;
    b.classList.toggle('primary', !!u?.latest);
    $('#updRow').classList.toggle('has', !!u?.latest);
    if (u?.latest) {
      b.textContent = 'Обновить';
      $('#updNote').textContent = `Доступна версия ${u.latest}, у вас ${u.current}`;
      return;
    }
    b.textContent = checking ? 'Проверяю…' : 'Проверить';
    const current = u?.current || sys.version || '';
    $('#updNote').textContent = checking ? 'Спрашиваю у GitHub…'
      : u?.checked === 'ok' ? `У вас последняя версия — ${current}`
      : u?.checked === 'failed' ? `Не удалось проверить: ${u.check_error}`
      : `Установлена версия ${current}`;
  }

  function syncScope(box) {
    const A = ax.A;
    const B = ax.B;
    $$('[data-key]', box).forEach((el) => {
      const v = A[el.dataset.key];
      if (el.classList.contains('seg')) $$('button', el).forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
      else if (el.type === 'checkbox') el.checked = !!v;
      else if (document.activeElement !== el) el.value = v ?? '';
    });
    $$('[data-bkey]', box).forEach((el) => { const v = B[el.dataset.bkey]; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; });
    $$('input[type=range]', box).forEach(syncRange);
    $$('[data-out]', box).forEach((el) => {
      const k = el.dataset.out;
      el.textContent = k === 'speed' ? (ax.speed() ? `×${ax.speed()}` : 'выкл') : k === 'fontSize' ? `${A[k]}px` : String(A[k]);
    });
    const proxy = $('#proxyIn', box);
    if (proxy && document.activeElement !== proxy) proxy.value = B.ai_proxy || '';
    $$('[data-preset]', box).forEach((b) => b.classList.toggle('on', b.dataset.preset === A.preset));
    $$('[data-accent]', box).forEach((b) => b.classList.toggle('on', b.dataset.accent.toLowerCase() === String(A.accent).toLowerCase()));
    $$('[data-layout-pick]', box).forEach((b) => b.classList.toggle('on', b.dataset.layoutPick === A.layout));
    $$('[data-show]', box).forEach((el) => { const [k, v] = el.dataset.show.split('='); el.hidden = String(A[k]) !== v; });
    const so = $('#sleepOut', box);
    if (so) { const m = +B.sleep_minutes; so.textContent = m ? `Через ${m} мин без активности` : 'Никогда'; }
    const lo = $('#liveOut', box);
    if (lo) { const n = +B.live_tabs; lo.textContent = n ? `Не больше ${n}, лишние засыпают сразу` : 'Без ограничения'; }
    syncSearch(box);
    syncIdentity(box);
  }

  // Заливка до бегунка и пузырёк над ним.
  function syncRange(r) {
    const p = (r.value - r.min) / (r.max - r.min) || 0;
    r.style.setProperty('--fill', `${p * 100}%`);
    const wrap = r.parentElement;
    if (!wrap?.classList.contains('rng')) return;
    wrap.style.setProperty('--p', p);
    const fmt = BUBBLE[r.dataset.key || r.dataset.bkey];
    wrap.querySelector('.bub').textContent = fmt ? fmt(+r.value) : r.value;
  }

  // Выбранная поисковая система: пилюли, поле своего адреса и подписи с её именем.
  function syncSearch(box) {
    const B = ax.B;
    const id = SEARCH_ENGINES.some((e) => e.id === B.search_engine) ? B.search_engine : 'duckduckgo';
    const custom = id === 'custom' || customOpen;
    // Пока свой адрес не применён, выбранной остаётся прежняя система, а «Свой адрес» лишь обведён.
    $$('[data-engine]', box).forEach((b) => {
      const on = b.dataset.engine === id;
      b.classList.toggle('on', on);
      b.classList.toggle('open', !on && custom && b.dataset.engine === 'custom');
      b.setAttribute('aria-checked', String(on));
    });
    const name = searchEngineName(B);
    $$('.se-name', box).forEach((el) => { el.textContent = name; });
    const note = $('#seNote', box);
    if (note) note.textContent = SEARCH_ENGINES.find((e) => e.id === (custom ? 'custom' : id)).note;
    const rowC = $('#seCustomRow', box);
    if (rowC) rowC.hidden = !custom;
    const input = $('#seCustomIn', box);
    if (input && document.activeElement !== input && !input.classList.contains('bad')) input.value = B.search_custom || '';
  }

  // Подмена для сайтов: пилюли User-Agent и Referer, поля своих значений, подписи.
  // Как со своим поиском: пока своё значение не применено, выбранным остаётся прежнее.
  let uaOpen = false;
  let refOpen = false;
  function syncChoice(box, attr, list, value, open) {
    const id = list.some((e) => e.id === value) ? value : 'default';
    const custom = id === 'custom' || open;
    $$(`[${attr}]`, box).forEach((b) => {
      const v = b.getAttribute(attr);
      const on = v === id;
      b.classList.toggle('on', on);
      b.classList.toggle('open', !on && custom && v === 'custom');
      b.setAttribute('aria-checked', String(on));
    });
    return { id, custom, note: list.find((e) => e.id === (custom ? 'custom' : id)).note };
  }
  function syncIdentity(box) {
    const uaNote = $('#uaNote', box);
    if (!uaNote) return;
    const B = ax.B;
    const ua = syncChoice(box, 'data-ua', AGENTS, B.user_agent, uaOpen);
    const ref = syncChoice(box, 'data-ref', REFERERS, B.referer, refOpen);
    uaNote.textContent = ua.note;
    $('#refNote', box).textContent = ref.note;
    $('#uaCustomRow', box).hidden = !ua.custom;
    const sys = ax.system();
    const agents = Object.fromEntries(sys.agents || []);
    // Что именно увидят сайты; пока своё значение не применено — не показываем.
    const str = ua.id === 'custom' ? B.user_agent_custom : agents[ua.id] || '';
    const code = $('#uaStr', box);
    code.textContent = str;
    code.hidden = !str || (ua.custom && ua.id !== 'custom');
    // WebKitGTK не даёт менять заголовки запросов: на Linux — только User-Agent.
    const win = sys.platform === 'windows';
    $('#refRow', box).hidden = !win;
    $('#refCustomRow', box).hidden = !win || !ref.custom;
    $('#idNote', box).textContent = win
      ? 'Только для вкладок: панель ИИ и сам Light Browser не меняются. Новые запросы идут с подменой сразу, открытые страницы получат новый User-Agent после обновления. Если сайт перестал пускать или показывать картинки — верните «Как есть».'
      : 'Только для вкладок: панель ИИ и сам Light Browser не меняются. Открытые страницы получат новый User-Agent после обновления. Referer на Linux не подменить: WebKitGTK не даёт менять заголовки запросов.';
    for (const [id, v] of [['uaCustomIn', B.user_agent_custom], ['refCustomIn', B.referer_custom]]) {
      const input = $(`#${id}`, box);
      if (document.activeElement !== input && !input.classList.contains('bad')) input.value = v || '';
    }
  }
  function pickAgent(id) {
    uaOpen = id === 'custom';
    if (uaOpen && !agentOk(ax.B.user_agent_custom)) { sync(); $('#uaCustomIn')?.focus(); return; }
    ax.B.user_agent = id;
    ax.saveSettings(true);
    ax.refresh();
  }
  function pickReferer(id) {
    refOpen = id === 'custom';
    if (refOpen && !refererOk(ax.B.referer_custom)) { sync(); $('#refCustomIn')?.focus(); return; }
    ax.B.referer = id;
    ax.saveSettings(true);
    ax.refresh();
  }
  function applyCustomAgent() {
    const input = $('#uaCustomIn');
    const v = input.value.trim();
    const ok = agentOk(v);
    input.classList.toggle('bad', !ok);
    if (!ok) { ax.toast(v ? 'Только латиница, цифры и знаки, до 512' : 'Впишите строку User-Agent'); input.focus(); return; }
    Object.assign(ax.B, { user_agent_custom: v, user_agent: 'custom' });
    uaOpen = true;
    ax.saveSettings(true);
    ax.refresh();
    input.blur();
    ax.toast('Свой User-Agent применён');
  }
  function applyCustomReferer() {
    const input = $('#refCustomIn');
    const v = input.value.trim();
    const ok = refererOk(v);
    input.classList.toggle('bad', !ok);
    if (!ok) { ax.toast('Нужен адрес сайта, например https://www.google.com/'); input.focus(); return; }
    Object.assign(ax.B, { referer_custom: v, referer: 'custom' });
    refOpen = true;
    ax.saveSettings(true);
    ax.refresh();
    input.blur();
    ax.toast('Свой Referer применён');
  }

  function pickEngine(id) {
    if (id === 'custom') {
      customOpen = true;
      if (searchTemplateOk(ax.B.search_custom)) { setEngine('custom'); return; }
      sync();
      $('#seCustomIn')?.focus();
      return;
    }
    customOpen = false;
    setEngine(id);
  }
  function setEngine(id) {
    ax.B.search_engine = id;
    ax.saveSettings(true);
    ax.refresh();
  }
  function applyCustomSearch() {
    const input = $('#seCustomIn');
    const v = input.value.trim();
    const ok = searchTemplateOk(v);
    input.classList.toggle('bad', !ok);
    if (!ok) {
      ax.toast(!v.includes('%s') ? 'Поставьте %s на место запроса' : 'Нужен адрес сайта, начиная с https://');
      input.focus();
      return;
    }
    ax.B.search_custom = v;
    customOpen = true;
    setEngine('custom');
    input.blur();
    ax.toast(`Поиск: ${searchEngineName(ax.B)}`);
  }

  // ---------- общие обработчики для листа и приветствия ----------
  const readVal = (el) => (el.type === 'checkbox' ? el.checked : el.type === 'range' ? parseFloat(el.value) : el.value);

  function onInput(e) {
    const el = e.target;
    if (el.id === 'setFind') { filter(el.value); return; }
    if (el.id === 'pwSearch') { pwQuery = el.value || ''; renderPasswordList(); return; }
    if (['seCustomIn', 'uaCustomIn', 'refCustomIn'].includes(el.id)) { el.classList.remove('bad'); return; }
    if (el.dataset.key) ax.setA(el.dataset.key, readVal(el));
    else if (el.dataset.bkey) {
      ax.B[el.dataset.bkey] = readVal(el);
      ax.saveSettings();
      ax.refresh();
      if (el.dataset.bkey === 'force_dark' || el.dataset.bkey === 'gpu' || el.dataset.bkey === 'extensions_enabled') {
        ax.toast('Перезапустите Light Browser, чтобы применить');
      }
    }
  }

  function onClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.sec) { $('#setFind').value = ''; filter(''); show(b.dataset.sec); return; }
    if (b.dataset.preset) {
      const p = ax.PRESETS[b.dataset.preset];
      ax.swap(() => { Object.assign(ax.A, { mode: p.mode, hue: p.hue, tint: p.tint, accent: p.accent, oled: p.oled, preset: b.dataset.preset }); ax.applyAppearance(); }, e);
      ax.saveSettings();
      return;
    }
    if (b.dataset.layoutPick) { ax.swap(() => { ax.A.layout = b.dataset.layoutPick; ax.applyAppearance(); }, e); ax.saveSettings(); return; }
    const seg = b.closest('.seg');
    if (seg?.dataset.key && b.dataset.v) {
      const key = seg.dataset.key;
      ax.swap(() => { ax.A[key] = b.dataset.v; if (key === 'mode') ax.A.preset = 'custom'; ax.applyAppearance(); }, e);
      ax.saveSettings();
      return;
    }
    if (b.dataset.accent) { ax.setA('accent', b.dataset.accent); return; }
    if (b.dataset.engine) { pickEngine(b.dataset.engine); return; }
    if (b.dataset.ua) { pickAgent(b.dataset.ua); return; }
    if (b.dataset.ref) { pickReferer(b.dataset.ref); return; }
    switch (b.dataset.act) {
      case 'close': close(); break;
      case 'search-custom': applyCustomSearch(); break;
      case 'ua-custom': applyCustomAgent(); break;
      case 'ref-custom': applyCustomReferer(); break;
      case 'proxy': applyProxy(b.closest('.card, .step') || sheet); break;
      case 'copy': ax.copyText(JSON.stringify(ax.A, null, 2)); ax.toast('Тема скопирована'); break;
      case 'import-toggle': { const box = $('.import-box', sheet); box.hidden = !box.hidden; break; }
      case 'import-apply': importTheme(); break;
      case 'reset': ax.swap(() => { ax.resetAppearance(); }, e); ax.saveSettings(); ax.toast('Настройки вида сброшены'); break;
      case 'import': startImport(b.dataset.browser || onbPick); break;
      case 'install': ax.send({ cmd: 'install' }); b.classList.add('busy'); break;
      case 'default': ax.send({ cmd: 'open_default_apps' }); break;
      case 'update':
        if (ax.update()?.latest) ax.openUpdate();
        else ax.send({ cmd: 'update_check' });
        break;
      case 'bug-open': toggleBug(); break;
      case 'bug-cancel': toggleBug(false); break;
      case 'bug-send': sendBug(); break;
      case 'mem-refresh': ax.send({ cmd: 'memory_stats' }); break;
      case 'wp-import': $('#wpFile')?.click(); break;
      case 'pw-import': $('#pwFile')?.click(); break;
      case 'pw-gen': genPassword(true); break;
      case 'pw-gen-copy': {
        const t = $('#pwGenOut')?.textContent || '';
        if (t && !t.includes('•')) { ax.copyText(t); ax.toast('Пароль скопирован'); }
        else { genPassword(true); const n = $('#pwGenOut')?.textContent || ''; if (n) { ax.copyText(n); ax.toast('Пароль скопирован'); } }
        break;
      }
      case 'open-bookmarks':
        ax.send({ cmd: 'navigate', input: 'lightbrowser://bookmarks' });
        break;
      case 'open-history':
        ax.send({ cmd: 'navigate', input: 'lightbrowser://history' });
        break;
      case 'open-downloads-page':
        ax.send({ cmd: 'navigate', input: 'lightbrowser://downloads' });
        break;
      case 'ext-folder': ax.send({ cmd: 'extensions_folder' }); break;
      case 'ext-refresh': ax.send({ cmd: 'extensions_list' }); break;
      case 'pw-reveal': {
        const id = b.dataset.id;
        if (!id) break;
        if (pwShown[id]) {
          delete pwShown[id];
          renderPasswordList(pwEntries);
        } else {
          ax.send({ cmd: 'passwords_reveal', id });
        }
        break;
      }
      case 'pw-copy': {
        const id = b.dataset.id;
        if (id && pwShown[id]) {
          ax.copyText(pwShown[id]);
          ax.toast('Скопировано');
        } else if (id) {
          ax.send({ cmd: 'passwords_reveal', id });
        }
        break;
      }
      case 'pw-del': {
        const id = b.dataset.id;
        if (id && confirm('Удалить этот пароль?')) ax.send({ cmd: 'passwords_delete', id });
        break;
      }
      case 'wp-clear':
        ax.A.wallpaperId = '';
        ax.applyAppearance();
        ax.saveSettings();
        renderWallpapers(wpItems);
        break;
      default: break;
    }
    if (b.dataset.wp) {
      ax.A.wallpaperId = b.dataset.wp;
      ax.applyAppearance();
      ax.saveSettings();
      renderWallpapers(wpItems);
      return;
    }
    if (b.dataset.wpDel) {
      ax.send({ cmd: 'wallpaper_remove', id: b.dataset.wpDel });
      if (ax.A.wallpaperId === b.dataset.wpDel) {
        ax.A.wallpaperId = '';
        ax.saveSettings();
      }
    }
  }

  // ---------- живые обои ----------
  let wpItems = [];
  let wpUploading = false;
  function renderWallpapers(items) {
    wpItems = Array.isArray(items) ? items : wpItems;
    const box = $('#wpList');
    if (!box) return;
    const cur = ax.A.wallpaperId || '';
    if (!wpItems.length) {
      box.innerHTML = '<small style="padding:4px 2px;color:var(--t3)">Пока нет обоев — импортируйте ZIP</small>';
      return;
    }
    box.innerHTML = wpItems.map((w) => {
      const src = (w.url || '').replace(/^\//, '');
      // Превью: видео без src до наведения — иначе WebView2 держит декодеры и лагает музыка.
      const media = w.kind === 'video'
        ? `<video data-src="${esc(src)}" muted playsinline preload="none"></video>`
        : `<img src="${esc(src)}" alt="" decoding="async" loading="lazy">`;
      return `<div class="wp-card"><button type="button" class="wp-pick${w.id === cur ? ' on' : ''}" data-wp="${esc(w.id)}" title="${esc(w.name)}">${media}</button>
        <span class="wp-name">${esc(w.name)}</span>
        <button type="button" class="btn ghost" data-wp-del="${esc(w.id)}" style="font-size:11px;padding:2px 6px">Удалить</button></div>`;
    }).join('');
    box.querySelectorAll('video[data-src]').forEach((v) => {
      const load = () => {
        if (v.src || !v.dataset.src) return;
        v.src = v.dataset.src;
        v.addEventListener('loadeddata', () => {
          try { v.pause(); v.currentTime = 0; } catch { /* ignore */ }
        }, { once: true });
        v.load();
      };
      const unload = () => {
        if (!v.src) return;
        try { v.pause(); v.removeAttribute('src'); v.load(); } catch { /* ignore */ }
      };
      const card = v.closest('.wp-card');
      card?.addEventListener('pointerenter', load);
      card?.addEventListener('pointerleave', unload);
    });
  }

  async function importWallpaperFile(file) {
    if (!file || wpUploading) return;
    wpUploading = true;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (!bytes.length || bytes.length > 80 * 1024 * 1024) {
        ax.toast('Архив пуст или больше 80 МБ');
        return;
      }
      ax.send({ cmd: 'wallpaper_import_begin', name: file.name || 'wallpaper.zip', size: bytes.length });
      // upload_id придёт в onWallpapers — чанки шлём оттуда через очередь.
      wpPending = { bytes, offset: 0, id: null };
    } catch (err) {
      ax.toast('Не удалось прочитать файл');
      console.error(err);
    } finally {
      wpUploading = false;
    }
  }

  let wpPending = null;
  function b64Chunk(bytes, start, end) {
    let s = '';
    const slice = bytes.subarray(start, end);
    const step = 0x8000;
    for (let i = 0; i < slice.length; i += step) {
      s += String.fromCharCode(...slice.subarray(i, i + step));
    }
    return btoa(s);
  }

  async function pumpWallpaperUpload(uploadId) {
    if (!wpPending || wpPending.id && wpPending.id !== uploadId) {
      if (wpPending && !wpPending.id) wpPending.id = uploadId;
    }
    const job = wpPending;
    if (!job || !uploadId) return;
    job.id = uploadId;
    const CHUNK = 96 * 1024;
    while (job.offset < job.bytes.length) {
      const end = Math.min(job.offset + CHUNK, job.bytes.length);
      const data = b64Chunk(job.bytes, job.offset, end);
      ax.send({ cmd: 'wallpaper_import_chunk', id: uploadId, offset: job.offset, data });
      job.offset = end;
      await new Promise((r) => setTimeout(r, 0));
    }
    ax.send({ cmd: 'wallpaper_import_finish', id: uploadId });
    wpPending = null;
  }

  function onWallpapers(m) {
    if (Array.isArray(m.items)) renderWallpapers(m.items);
    if (m.upload_id) pumpWallpaperUpload(m.upload_id);
    if (m.imported?.id) {
      ax.A.wallpaperId = m.imported.id;
      ax.applyAppearance();
      ax.saveSettings();
      renderWallpapers(m.items || wpItems);
    }
  }

  let pwUploading = false;
  let pwPending = null;
  async function importPasswordsFile(file) {
    if (!file || pwUploading) return;
    pwUploading = true;
    const btn = $('#pwImportBtn');
    btn?.classList.add('busy');
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) {
        ax.toast('CSV пуст или больше 5 МБ');
        return;
      }
      pwPending = { bytes, offset: 0, id: null };
      ax.send({ cmd: 'passwords_import_begin', size: bytes.length });
    } catch (err) {
      ax.toast('Не удалось прочитать CSV');
      console.error(err);
      pwPending = null;
    } finally {
      pwUploading = false;
      btn?.classList.remove('busy');
    }
  }

  async function pumpPasswordsUpload(uploadId) {
    const job = pwPending;
    if (!job || !uploadId) return;
    job.id = uploadId;
    const CHUNK = 96 * 1024;
    while (job.offset < job.bytes.length) {
      const end = Math.min(job.offset + CHUNK, job.bytes.length);
      const data = b64Chunk(job.bytes, job.offset, end);
      ax.send({ cmd: 'passwords_import_chunk', id: uploadId, offset: job.offset, data });
      job.offset = end;
      await new Promise((r) => setTimeout(r, 0));
    }
    ax.send({ cmd: 'passwords_import_finish', id: uploadId });
    pwPending = null;
  }

  function onPasswordsImported(m) {
    if (m.upload_id) {
      pumpPasswordsUpload(m.upload_id);
      return;
    }
    const note = $('#pwNote');
    if (!m.ok) {
      if (note) note.textContent = `Не получилось: ${String(m.error || '').slice(0, 160)}`;
      return;
    }
    if (m.imported > 0 && note) {
      note.textContent = `Готово: ${m.imported}. Удалите CSV из загрузок.`;
    }
    ax.send({ cmd: 'passwords_list' });
  }

  let pwEntries = [];
  let pwShown = {};
  let pwQuery = '';
  const PW_PAGE = 80;

  function pwMatches(e, q) {
    if (!q) return true;
    const host = (() => { try { return new URL(e.origin).host; } catch { return e.origin || ''; } })();
    const blob = [e.origin, host, e.username].join(' ').toLowerCase();
    return q.split(/\s+/).filter(Boolean).every((part) => blob.includes(part));
  }

  function renderPasswordList(entries) {
    try {
      if (Array.isArray(entries)) pwEntries = entries;
      const box = $('#pwList');
      const count = $('#pwCount');
      if (!box) return;
      const q = (pwQuery || '').trim().toLowerCase();
      const filtered = pwEntries.filter((e) => pwMatches(e, q));
      if (count) {
        count.textContent = pwEntries.length
          ? (q ? `${filtered.length} из ${pwEntries.length}` : `${pwEntries.length}`)
          : '';
      }
      if (!pwEntries.length) {
        box.innerHTML = `<div class="srow"><span class="sl"><b>Пока пусто</b><small>Войдите на сайт — Light Browser предложит сохранить пароль. Или импортируйте CSV.</small></span></div>`;
        return;
      }
      if (!filtered.length) {
        box.innerHTML = `<div class="srow"><span class="sl"><b>Ничего не найдено</b><small>Попробуйте другой сайт или логин / email</small></span></div>`;
        return;
      }
      // Без поиска не рисуем все сотни строк сразу — иначе лист «замирает» и кажется пустым.
      const limited = q ? filtered.slice(0, 200) : filtered.slice(0, PW_PAGE);
      const extra = filtered.length - limited.length;
      const rows = limited.map((e) => {
        const id = esc(e.id || '');
        const host = (() => { try { return new URL(e.origin).host; } catch { return e.origin || ''; } })();
        const shown = pwShown[e.id];
        const secret = shown
          ? `<code class="pw-val">${esc(shown)}</code>`
          : `<code class="pw-val muted">••••••••</code>`;
        const fav = ax.favHtml ? ax.favHtml(e.origin || '') : '';
        return `<div class="srow pw-row" data-pw-id="${id}" data-kw="пароль ${esc(host)} ${esc(e.username || '')}">
          <span class="sl"><span class="pw-fav">${fav}</span><b>${esc(host)}</b><small>${esc(e.username || 'без логина')} · ${esc(e.origin || '')}</small>${secret}</span>
          <span class="sc">
            <button class="btn ghost" data-act="pw-reveal" data-id="${id}" type="button">${shown ? 'Скрыть' : 'Показать'}</button>
            <button class="btn ghost" data-act="pw-copy" data-id="${id}" type="button">Копировать</button>
            <button class="btn ghost" data-act="pw-del" data-id="${id}" type="button">Удалить</button>
          </span>
        </div>`;
      });
      if (extra > 0) {
        rows.push(`<div class="srow"><span class="sl"><b>Ещё ${extra}</b><small>${q ? 'Уточните поиск' : 'Введите сайт или логин в поиске выше'}</small></span></div>`);
      }
      box.innerHTML = rows.join('');
      const search = $('#pwSearch');
      if (search && search.value !== pwQuery) search.value = pwQuery;
    } catch (err) {
      const box = $('#pwList');
      if (box) {
        box.innerHTML = `<div class="srow"><span class="sl"><b>Не удалось показать список</b><small>${esc(String(err && err.message || err))}</small></span></div>`;
      }
    }
  }

  function onPasswords(m) {
    if (Array.isArray(m.entries)) renderPasswordList(m.entries);
  }

  function onPasswordRevealed(m) {
    if (m.error) {
      ax.toast(m.error);
      return;
    }
    if (!m.id || !m.password) return;
    pwShown[m.id] = m.password;
    renderPasswordList(pwEntries);
  }

  function genPassword(toast) {
    const len = Math.min(64, Math.max(8, +$('#pwGenLen')?.value || 16));
    const sets = [];
    if ($('#pwGenUpper')?.checked) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ');
    if ($('#pwGenLower')?.checked) sets.push('abcdefghijkmnopqrstuvwxyz');
    if ($('#pwGenDigits')?.checked) sets.push('23456789');
    if ($('#pwGenSymbols')?.checked) sets.push('!@#$%^&*-_=+?');
    if (!sets.length) sets.push('abcdefghijkmnopqrstuvwxyz', '23456789');
    const all = sets.join('');
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    // По одному символу из каждого набора — пароль не выродится в один класс.
    const chars = Array.from({ length: len }, (_, i) => {
      const pool = i < sets.length ? sets[i] : all;
      return pool[bytes[i] % pool.length];
    });
    for (let i = chars.length - 1; i > 0; i--) {
      const j = bytes[i] % (i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const out = $('#pwGenOut');
    if (out) {
      out.textContent = chars.join('');
      out.dataset.ready = '1';
    }
    if (toast) ax.toast('Пароль создан');
  }

  function onExtensions(m) {
    const list = $('#extList');
    const note = $('#extFolderNote');
    if (note && m.folder) note.textContent = m.folder;
    if (!list) return;
    const items = Array.isArray(m.items) ? m.items : [];
    if (!items.length) {
      list.innerHTML = `<small style="color:var(--t3);padding:4px 2px">${m.enabled ? 'Папка пуста — положите распакованное расширение (с manifest.json)' : 'Включите загрузку расширений и перезапустите Light Browser'}</small>`;
      return;
    }
    list.innerHTML = items.map((e) => `<div class="ext-row"><span class="sl"><b>${esc(e.name)}</b><small>${esc(e.version || '')} · ${esc(e.id)}</small></span></div>`).join('');
  }

  function onMemory(m) {
    const total = $('#memTotal');
    const note = $('#memSysNote');
    const list = $('#memList');
    if (!total || !list) return;
    const mb = (n) => Math.max(0, Math.round((n || 0) / (1024 * 1024)));
    total.textContent = `${mb(m.total_bytes)} МБ — Light Browser`;
    const avail = mb(m.system_avail);
    const sys = mb(m.system_total);
    note.textContent = sys
      ? `${m.estimate ? 'Оценка. ' : ''}Свободно в системе ${avail} из ${sys} МБ`
      : (m.estimate ? 'Оценка по процессам браузера' : '');
    const max = Math.max(1, ...(m.tabs || []).map((t) => t.bytes || 0), m.total_bytes || 1);
    list.innerHTML = (m.tabs || []).map((t) => {
      const title = esc(t.title || t.url || 'Вкладка');
      const url = esc(t.url || '');
      const pct = Math.min(100, Math.round(((t.bytes || 0) / max) * 100));
      return `<div class="mem-row"><b>${title}</b><span>${mb(t.bytes)} МБ</span><small>${url}</small><span class="mem-bar"><i style="width:${pct}%"></i></span></div>`;
    }).join('') || '<small style="color:var(--t3)">Нет открытых вкладок</small>';
  }

  // ---------- «Сообщить о проблеме» ----------
  // Журнал читает и чистит Rust: интерфейс знает только, сколько его уйдёт.
  function toggleBug(on) {
    const box = $('#bugBox');
    box.hidden = on === undefined ? !box.hidden : !on;
    if (box.hidden) return;
    ax.send({ cmd: 'report_info' });
    // Форма целиком на виду, с кнопкой «Отправить».
    requestAnimationFrame(() => {
      $('#bugText')?.focus({ preventScroll: true });
      box.scrollIntoView({ block: 'nearest', behavior: ax.speed() ? 'smooth' : 'auto' });
    });
  }
  function sendBug() {
    const input = $('#bugText');
    const text = input.value.trim();
    // Ctrl+Enter, пока отчёт ещё уходит, не шлёт его второй раз.
    if ($('#bugSend').classList.contains('busy')) return;
    if (!text) { ax.toast('Опишите, что не работает'); input.focus(); return; }
    $('#bugSend').classList.add('busy');
    ax.send({ cmd: 'report', text, log: $('#bugLog').checked });
  }
  const size = (n) => (n < 1024 ? `${n} Б` : `${Math.max(1, Math.round(n / 1024))} КБ`);
  function onReportInfo(m) {
    const note = $('#bugLogNote');
    if (!note) return;
    const n = Math.max(0, +m.log || 0);
    note.textContent = n
      ? `${size(n)} — последние записи Light Browser о его работе, без адресов страниц и личных данных`
      : 'Журнал пока пуст';
  }
  function onReported(m) {
    $('#bugSend')?.classList.remove('busy');
    if (!m.done || !built) return;
    $('#bugText').value = '';
    toggleBug(false);
  }

  function applyProxy(scope) {
    const input = $('#proxyIn', scope) || $('#proxyIn');
    ax.B.ai_proxy = input.value.trim();
    ax.saveSettings(true);
  }

  function importTheme() {
    let obj;
    try { obj = JSON.parse($('#themeJson').value); } catch { ax.toast('Это не JSON'); return; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { ax.toast('Нужен объект темы'); return; }
    // Чужой CSS с загрузкой извне мог бы выдать заголовки вкладок через селекторы атрибутов:
    // такой не берём вовсе (а при применении любого CSS загрузки и так вырезаются).
    const css = typeof obj.customCss === 'string' && obj.customCss.trim() ? obj.customCss : '';
    const external = !!css && ax.cssLoads(css);
    if (external) delete obj.customCss;
    ax.swap(() => { ax.mergeAppearance(obj); });
    ax.saveSettings();
    $('.import-box', sheet).hidden = true;
    // Свой CSS меняет вид самого браузера: о нём стоит знать, даже если он безобиден.
    ax.toast(external ? 'Тема применена без своего CSS: в нём загрузка извне'
      : css ? 'Тема применена вместе со своим CSS — проверьте его, если тема не ваша' : 'Тема применена');
  }

  // ---------- перенос из других браузеров ----------
  const browsers = () => ax.system().browsers || [];
  const mark = (b) => `<span class="bmark">${esc(MARK[b.id] || b.name.slice(0, 1))}</span>`;

  function startImport(id) {
    if (importState.busy || !browsers().some((b) => b.id === id)) return;
    importState.busy = id;
    importState.res[id] = { ok: true, text: 'Переносим…' };
    ax.send({ cmd: 'import', browser: id });
    sync();
    syncOnbImport();
  }

  let listKey = '';
  function syncImportList(list) {
    const key = JSON.stringify([list, importState]);
    if (key === listKey) return;
    listKey = key;
    $('#impList').innerHTML = list.length
      ? list.map((b, i) => {
        const res = importState.res[b.id];
        const sub = [b.profile ? `<small>Профиль «${esc(b.profile)}»</small>` : '', res ? `<small class="imp-res${res.ok ? '' : ' bad'}">${esc(res.text)}</small>` : ''].join('');
        return `<div class="srow imp-row">${mark(b)}<span class="sl"><b>${esc(b.name)}</b>${sub}</span>
          <span class="sc"><button class="btn${i === 0 ? ' primary' : ''}${importState.busy === b.id ? ' busy' : ''}" data-act="import" data-browser="${esc(b.id)}">Перенести</button></span></div>`;
      }).join('')
      : `<div class="srow"><span class="sl"><b>Других браузеров не нашлось</b><small>Light Browser переносит закладки и историю из Chrome, Edge, Яндекс Браузера, Opera, Brave, Vivaldi, Firefox и Zen.</small></span></div>`;
  }

  function bindSheet() {
    sheet.addEventListener('input', onInput);
    sheet.addEventListener('click', onClick);
    sheet.addEventListener('change', (e) => {
      if (e.target?.id === 'wpFile' && e.target.files?.[0]) {
        importWallpaperFile(e.target.files[0]);
        e.target.value = '';
      }
      if (e.target?.id === 'pwFile' && e.target.files?.[0]) {
        importPasswordsFile(e.target.files[0]);
        e.target.value = '';
      }
    });
    sheet.addEventListener('keydown', (e) => {
      if (e.target.id === 'proxyIn' && e.key === 'Enter') applyProxy(sheet);
      if (e.target.id === 'seCustomIn' && e.key === 'Enter') applyCustomSearch();
      if (e.target.id === 'bugText' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendBug();
      if (e.target.id === 'uaCustomIn' && e.key === 'Enter') applyCustomAgent();
      if (e.target.id === 'refCustomIn' && e.key === 'Enter') applyCustomReferer();
    });
    // Пузырёк над ползунком держится, пока бегунок тянут, даже если мышь ушла с ползунка.
    sheet.addEventListener('pointerdown', (e) => {
      const wrap = e.target.closest?.('.rng');
      if (!wrap) return;
      wrap.classList.add('drag');
      const up = () => {
        wrap.classList.remove('drag');
        removeEventListener('pointerup', up, true);
        removeEventListener('pointercancel', up, true);
      };
      addEventListener('pointerup', up, true);
      addEventListener('pointercancel', up, true);
    });
  }

  // Настройки — отдельная вкладка без своего webview (им нужен IPC, а у вкладок его нет).
  // Пока она активна, app.js показывает лист (open), ушли на другую вкладку — прячет (hide).
  // Закрыли саму вкладку — лист уходит плавно (leave), и только потом Rust показывает
  // страницу под ним: нативный webview перекрыл бы анимацию.
  let leaving = null;
  let afterLeave = [];
  function open(id) {
    if (!built) build();
    if (id) show(id);
    if (leaving) {
      // Настройки открыли снова, пока прежний лист уходил: он возвращается с начала.
      const a = leaving;
      leaving = null;
      a.cancel();
      sheet.inert = false;
      sheet.classList.remove('on');
      void sheet.offsetWidth;
    }
    if (sheet.classList.contains('on')) return;
    sheet.classList.add('on');
    $('#setBtn').classList.add('on');
    requestAnimationFrame(() => $('#setFind')?.focus({ preventScroll: true }));
  }
  function drop() {
    sheet.inert = false;
    sheet.classList.remove('on');
    $('#setBtn').classList.remove('on');
  }
  // Переключились на другую вкладку: настройки прячутся сразу, как любая вкладка.
  function hide() {
    if (!leaving) drop();
  }
  function leave(done) {
    afterLeave.push(done);
    if (leaving) return;
    const flush = () => { const fns = afterLeave; afterLeave = []; fns.forEach((f) => f()); };
    if (!sheet.classList.contains('on')) { flush(); return; }
    $('#setBtn').classList.remove('on');
    // Уходящий лист уже не принимает ни кликов, ни ввода.
    sheet.inert = true;
    const a = sheet.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px) scale(.985)' }],
      { duration: Math.min(ax.ms(300), 800), easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' },
    );
    leaving = a;
    a.finished.then(() => {
      if (leaving !== a) return;
      leaving = null;
      drop();
      a.cancel();
    }, () => {}).finally(flush);
  }
  // × в листе и Esc закрывают саму вкладку настроек.
  function close() {
    if (isOpen()) ax.closeSettings();
  }
  const isOpen = () => sheet.classList.contains('on') && !leaving;

  // ---------- первый запуск ----------
  const STEPS = ['hello', 'look', 'data', 'ai', 'system', 'done'];
  let step = 0;
  let onbBuilt = false;

  function buildOnb() {
    onb.innerHTML = `
      <div class="onb-top" data-drag><span class="grow" data-drag></span>
        <button class="ib" data-win="minimize" title="Свернуть">${icon('min')}</button>
        <button class="ib" data-win="close" title="Закрыть">${icon('x')}</button></div>
      <div class="onb-glow"></div>
      <div class="onb-card">
        <section class="step" data-step="hello">
          <div class="onb-logo">${logoSvg(112, 'onb', true)}</div>
          <h1>Light Browser</h1>
          <p class="lead">Лёгкий браузер. Минимум памяти, никакого лишнего шума<br>и ИИ на расстоянии одного сочетания клавиш.</p>
          <div class="onb-actions"><button class="btn primary big" data-onb="next">Начать ${icon('arrowR')}</button></div>
        </section>
        <section class="step" data-step="look">
          <h2>Как будет выглядеть?</h2><p class="lead">Всё это можно поменять потом в настройках.</p>
          <div class="presets onb-presets">${presetCards(true)}</div>
          <div class="lcards compact">${layoutCards()}</div>
        </section>
        <section class="step" data-step="data">
          <div class="step-ic">${icon('download')}</div>
          <h2 id="onbImpTitle">Перенести из другого браузера?</h2>
          <p class="lead" id="onbImpLead"></p>
          <div class="onb-pick" id="onbPick"></div>
          <div class="onb-list" id="onbImpList"><span>${icon('check')}Закладки со всеми папками</span><span>${icon('check')}История — для подсказок и плиток</span><span class="muted">${icon('lock')}Пароли — в Настройки → Пароли (CSV или при входе на сайт)</span></div>
          <div class="onb-result" id="onbImport"></div>
          <div class="onb-actions"><button class="btn primary big" data-act="import" id="onbImpBtn">Перенести</button><button class="btn ghost big" data-onb="next" id="onbImpSkip">Пропустить</button></div>
        </section>
        <section class="step" data-step="ai">
          <div class="step-ic">${icon('sparkles')}</div>
          <h2>Поиск и ИИ</h2>
          <p class="lead">Запрос из адресной строки уходит в <span class="se-name">DuckDuckGo</span>, а рядом сразу отвечает Google AI Mode. Поисковую систему можно сменить в настройках.</p>
          <div class="card onb-cardw">
            ${row('Двойной поиск', 'Можно переключать кнопкой ✦ в адресной строке', toggle('data-bkey', 'double_search'))}
            ${row('Прокси для AI Mode', 'Необязательно. Только для панели ИИ.', '<span class="inline"><input type="text" id="proxyIn" placeholder="socks5://127.0.0.1:1080" spellcheck="false"><button class="btn" data-act="proxy">OK</button></span>')}
          </div>
        </section>
        <section class="step" data-step="system">
          <div class="step-ic">${icon('monitor')}</div>
          <h2>Сделать основным?</h2>
          <p class="lead">Ссылки из Telegram, почты и других программ будут открываться в Light Browser.</p>
          <div class="card onb-cardw">
            <div class="srow" id="onbInstRow"><span class="sl"><b>Установить в систему</b><small id="onbInst"></small></span><span class="sc"><button class="btn primary" data-act="install" id="onbInstBtn">Установить</button></span></div>
            <div class="srow"><span class="sl"><b>Браузер по умолчанию</b><small id="onbDef"></small></span><span class="sc"><button class="btn" data-act="default" id="onbDefBtn">Выбрать</button></span></div>
          </div>
        </section>
        <section class="step" data-step="done">
          <div class="done-mark">${icon('check')}</div>
          <h2>Готово</h2>
          <p class="lead"><kbd>Ctrl</kbd><kbd>K</kbd> — панель ИИ, <kbd>Ctrl</kbd><kbd>,</kbd> — настройки.<br>Приятного сёрфинга.</p>
          <div class="onb-actions"><button class="btn primary big" data-onb="finish">Начать пользоваться</button></div>
        </section>
      </div>
      <div class="onb-nav">
        <button class="btn ghost" data-onb="back">${icon('arrowL')} Назад</button>
        <span class="dots">${STEPS.map((_, i) => `<i data-dot="${i}"></i>`).join('')}</span>
        <button class="btn" data-onb="next">Далее ${icon('arrowR')}</button>
      </div>`;
    onbBuilt = true;
    onb.addEventListener('input', onInput);
    onb.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.win) { ax.send({ cmd: 'window', action: b.dataset.win }); return; }
      if (b.dataset.onb === 'next') { go(step + 1); return; }
      if (b.dataset.onb === 'back') { go(step - 1); return; }
      if (b.dataset.onb === 'finish') { finishOnb(); return; }
      if (b.dataset.pick) { onbPick = b.dataset.pick; syncOnbImport(); return; }
      onClick(e);
    });
  }

  function go(i) {
    step = Math.max(0, Math.min(STEPS.length - 1, i));
    $$('.step', onb).forEach((s) => s.classList.toggle('on', s.dataset.step === STEPS[step]));
    $$('[data-dot]', onb).forEach((d) => d.classList.toggle('on', +d.dataset.dot === step));
    const nav = $('.onb-nav', onb);
    nav.classList.toggle('hide', step === 0 || step === STEPS.length - 1);
    $('[data-onb=back]', nav).style.visibility = step > 1 ? 'visible' : 'hidden';
    syncScope(onb);
    syncOnbSystem();
    syncOnbImport();
  }

  function openOnboarding(at = 0) {
    if (!onbBuilt) buildOnb();
    onb.classList.add('on');
    ax.setOverlay('onb', true);
    go(at);
  }
  function finishOnb() {
    onb.classList.add('leaving');
    ax.B.onboarded = true;
    ax.saveSettings(true);
    ax.setOverlay('onb', false);
    setTimeout(() => { onb.classList.remove('on', 'leaving'); }, ax.ms(450) + 30);
  }

  function syncOnbSystem() {
    if (!onbBuilt) return;
    const sys = ax.system();
    const win = sys.platform === 'windows';
    $('#onbInstRow').hidden = !sys.can_install;
    $('#onbInst').textContent = sys.installed ? 'Готово: Light Browser в профиле и в меню «Пуск»' : 'Скопирует Light Browser в профиль и добавит в меню «Пуск»';
    const btn = $('#onbInstBtn');
    btn.classList.remove('busy');
    btn.innerHTML = sys.installed ? `${icon('check')} Установлен` : 'Установить';
    btn.disabled = !!sys.installed;
    $('#onbDef').textContent = sys.default_browser
      ? 'Light Browser уже браузер по умолчанию'
      : win ? 'Windows откроет параметры — выберите там Light Browser' : 'Одна кнопка — и ссылки откроются в Light Browser';
    $('#onbDefBtn').textContent = win ? 'Выбрать' : 'Сделать основным';
  }
  function syncOnbImport() {
    if (!onbBuilt) return;
    const list = browsers();
    if (!list.some((b) => b.id === onbPick)) onbPick = list[0]?.id || '';
    const one = list.length === 1 ? list[0] : null;
    $('#onbImpTitle').textContent = !list.length ? 'Других браузеров не нашлось'
      : one ? `Перенести из ${one.from}?` : 'Откуда перенести?';
    $('#onbImpLead').textContent = !list.length ? 'Начнём с чистого листа: закладки и история появятся сами, пока вы пользуетесь Light Browser.'
      : one ? 'Закладки и история переедут за пару секунд. Браузер можно не закрывать.'
        : 'Нашли несколько браузеров — выберите, где ваши закладки. Браузер можно не закрывать.';
    const pick = $('#onbPick');
    pick.hidden = list.length < 2;
    pick.innerHTML = list.length < 2 ? '' : list.map((b) => {
      const done = importState.res[b.id]?.done ? ' done' : '';
      return `<button class="pick${b.id === onbPick ? ' on' : ''}${done}" data-pick="${esc(b.id)}">${mark(b)}<span>${esc(b.name)}</span><i class="ok">${icon('check')}</i></button>`;
    }).join('');
    $('#onbImpList').hidden = !list.length;
    const btn = $('#onbImpBtn');
    btn.hidden = !list.length;
    btn.classList.toggle('busy', !!importState.busy);
    $('#onbImpSkip').textContent = list.length ? 'Пропустить' : 'Далее';
    const res = importState.res[onbPick];
    // В настройках профиль подписан у браузера, здесь — в самом результате.
    $('#onbImport').textContent = res ? res.text + (res.profile ? ` (профиль «${res.profile}»)` : '') : '';
    $('#onbImport').classList.toggle('on', !!res);
    $('#onbImport').classList.toggle('bad', !!res && !res.ok);
  }

  // ---------- ответы из Rust ----------
  function onImported(m) {
    const from = browsers().find((b) => b.id === m.browser)?.from || m.name;
    importState.busy = '';
    importState.res[m.browser] = m.ok
      ? { ok: true, done: true, profile: m.profile, text: `Перенесено: ${m.bookmarks} ${plural(m.bookmarks, 'закладка', 'закладки', 'закладок')} и ${m.history} ${plural(m.history, 'страница', 'страницы', 'страниц')} истории` }
      : { ok: false, text: `Не получилось: ${m.error}` };
    ax.toast(m.ok ? `Данные из ${from} перенесены` : 'Импорт не удался');
    sync();
    syncOnbImport();
  }
  function onInstalled(m) {
    $$('[data-act=install]').forEach((b) => b.classList.remove('busy'));
    ax.toast(m.ok ? 'Light Browser установлен' : `Не удалось установить: ${m.error}`);
  }
  // Только для разработки (#import:браузер): начать перенос, когда придёт список браузеров.
  let pendingImport = '';
  const importSoon = (id) => { pendingImport = id || ''; };
  function onSystem() {
    sync();
    syncOnbSystem();
    syncOnbImport();
    if (pendingImport && browsers().some((b) => b.id === pendingImport)) {
      startImport(pendingImport);
      pendingImport = '';
    }
  }

  function plural(n, one, few, many) {
    const a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return one;
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
    return many;
  }

  return { open, hide, leave, close, isOpen, sync, openOnboarding, onImported, onInstalled, onSystem, importSoon, onReportInfo, onReported, onWallpapers, onMemory, onPasswordsImported, onPasswords, onPasswordRevealed, onExtensions };
}
