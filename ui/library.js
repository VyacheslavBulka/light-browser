'use strict';
// Страницы lightbrowser://bookmarks|history|downloads — без webview, рисует интерфейс.
function createLibrary(ax) {
  const $ = (s, r = document) => r.querySelector(s);
  const { esc, send, favHtml, icon } = ax;

  const PAGES = {
    'lightbrowser://bookmarks': { id: 'bookmarks', title: 'Закладки', icon: 'star' },
    'lightbrowser://history': { id: 'history', title: 'История', icon: 'clock' },
    'lightbrowser://downloads': { id: 'downloads', title: 'Загрузки', icon: 'download' },
  };

  let el = null;
  let page = null;
  let bookmarks = [];
  let history = [];
  let q = '';

  function ensure() {
    if (el) return el;
    el = document.createElement('div');
    el.className = 'library';
    el.id = 'library';
    el.hidden = true;
    $('#content').appendChild(el);
    el.addEventListener('click', onClick);
    el.addEventListener('input', (e) => {
      if (e.target.id === 'libFind') {
        q = e.target.value || '';
        renderBody();
      }
    });
    return el;
  }

  function match(text) {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return needle.split(/\s+/).every((p) => text.toLowerCase().includes(p));
  }

  function when(ts) {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function render(url) {
    const meta = PAGES[url];
    const root = ensure();
    if (!meta) {
      root.hidden = true;
      page = null;
      return false;
    }
    page = meta.id;
    root.hidden = false;
    q = '';
    root.innerHTML = `<div class="lib-card">
      <header class="lib-top">
        <span class="lib-ic" data-i="${meta.icon}"></span>
        <div class="lib-brand"><b>${esc(meta.title)}</b><small>Light Browser</small></div>
        <label class="sfind lib-find">${icon('search')}<input id="libFind" type="search" placeholder="Поиск" spellcheck="false"></label>
        <div class="lib-acts" id="libActs"></div>
      </header>
      <div class="lib-body" id="libBody"></div>
    </div>`;
    ax.fillIcons(root);
    if (page === 'bookmarks') send({ cmd: 'bookmarks_list' });
    else if (page === 'history') send({ cmd: 'history_list' });
    else if (page === 'downloads') renderBody();
    return true;
  }

  function hide() {
    if (el) el.hidden = true;
    page = null;
  }

  function setActions() {
    const acts = $('#libActs', el);
    if (!acts) return;
    if (page === 'history') {
      acts.innerHTML = `<button class="btn ghost" data-act="hist-clear" type="button">Очистить</button>`;
    } else if (page === 'downloads') {
      acts.innerHTML = `<button class="btn ghost" data-act="dl-folder" type="button">Папка</button>
        <button class="btn ghost" data-act="dl-clear" type="button">Очистить</button>`;
    } else {
      acts.innerHTML = '';
    }
  }

  function renderBody() {
    if (!el || !page) return;
    setActions();
    const body = $('#libBody', el);
    if (!body) return;
    if (page === 'bookmarks') {
      const items = bookmarks.filter((b) => match(`${b.title} ${b.url} ${b.folder || ''}`));
      if (!bookmarks.length) {
        body.innerHTML = empty('Пока нет закладок', 'Нажмите ★ в адресной строке или Ctrl+D на любой странице.');
        return;
      }
      if (!items.length) {
        body.innerHTML = empty('Ничего не найдено', 'Попробуйте другой запрос.');
        return;
      }
      body.innerHTML = items.map((b) => row({
        url: b.url,
        title: b.title || b.url,
        sub: b.url.replace(/^https?:\/\/(www\.)?/, ''),
        actions: `<button class="btn ghost" data-act="bm-open" data-url="${esc(b.url)}" type="button">Открыть</button>
          <button class="btn ghost" data-act="bm-del" data-url="${esc(b.url)}" type="button">Убрать</button>`,
      })).join('');
      return;
    }
    if (page === 'history') {
      const items = history.filter((h) => match(`${h.title} ${h.url}`));
      if (!history.length) {
        body.innerHTML = empty('История пуста', 'Посещённые сайты появятся здесь.');
        return;
      }
      if (!items.length) {
        body.innerHTML = empty('Ничего не найдено', 'Попробуйте другой запрос.');
        return;
      }
      body.innerHTML = items.map((h) => row({
        url: h.url,
        title: h.title || h.url,
        sub: `${h.url.replace(/^https?:\/\/(www\.)?/, '')} · ${when(h.last)} · ${h.visits || 1}×`,
        actions: `<button class="btn ghost" data-act="hi-open" data-url="${esc(h.url)}" type="button">Открыть</button>
          <button class="btn ghost" data-act="hi-del" data-url="${esc(h.url)}" type="button">Удалить</button>`,
      })).join('');
      return;
    }
    if (page === 'downloads') {
      const items = (ax.downloads() || []).filter((d) => match(`${d.name || ''} ${d.url || ''}`));
      if (!(ax.downloads() || []).length) {
        body.innerHTML = empty('Загрузок пока нет', 'Файлы с сайтов появятся здесь и в меню Ctrl+J.');
        return;
      }
      if (!items.length) {
        body.innerHTML = empty('Ничего не найдено', 'Попробуйте другой запрос.');
        return;
      }
      body.innerHTML = items.map((d) => {
        const name = d.name || 'Файл';
        const sub = d.status === 'active' ? 'Загрузка…' : (d.status === 'done' ? 'Готово' : (d.status || ''));
        return row({
          url: d.url || '',
          title: name,
          sub,
          letter: true,
          actions: `<button class="btn ghost" data-act="dl-open" data-id="${d.id}" type="button">Открыть</button>
            <button class="btn ghost" data-act="dl-show" data-id="${d.id}" type="button">В папке</button>`,
        });
      }).join('');
    }
  }

  function empty(title, note) {
    return `<div class="lib-empty"><b>${esc(title)}</b><small>${esc(note)}</small></div>`;
  }

  function row({ url, title, sub, actions, letter }) {
    const fav = letter
      ? `<span class="fav" style="--f:var(--s3)"><b>${esc((title[0] || '?').toUpperCase())}</b></span>`
      : favHtml(url);
    return `<div class="lib-row">
      <span class="lib-fav">${fav}</span>
      <span class="lib-t"><b>${esc(title)}</b><small>${esc(sub)}</small></span>
      <span class="lib-a">${actions}</span>
    </div>`;
  }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const url = b.dataset.url || '';
    switch (b.dataset.act) {
      case 'bm-open':
      case 'hi-open':
        if (url) send({ cmd: 'navigate', input: url });
        break;
      case 'bm-del':
        if (url) send({ cmd: 'bookmark_remove', url });
        break;
      case 'hi-del':
        if (url) send({ cmd: 'history_remove', url });
        break;
      case 'hist-clear':
        if (confirm('Очистить всю историю посещений?')) send({ cmd: 'history_clear' });
        break;
      case 'dl-folder':
        send({ cmd: 'downloads_folder' });
        break;
      case 'dl-clear':
        send({ cmd: 'downloads_clear' });
        break;
      case 'dl-open':
        if (b.dataset.id) send({ cmd: 'download_open', id: +b.dataset.id });
        break;
      case 'dl-show':
        if (b.dataset.id) send({ cmd: 'download_show', id: +b.dataset.id });
        break;
      default: break;
    }
  }

  function onBookmarks(m) {
    bookmarks = Array.isArray(m.items) ? m.items : [];
    if (page === 'bookmarks') renderBody();
  }

  function onHistory(m) {
    history = Array.isArray(m.items) ? m.items : [];
    if (page === 'history') renderBody();
  }

  function onDownloads() {
    if (page === 'downloads') renderBody();
  }

  function isOpen() {
    return !!page;
  }

  return { render, hide, onBookmarks, onHistory, onDownloads, isOpen, pages: PAGES };
}