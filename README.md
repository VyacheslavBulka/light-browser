<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="Light Browser">
</p>

<h1 align="center">Light Browser</h1>

<p align="center">
  Моя сборка лёгкого браузера на Rust + WebView2.<br>
  Минимум лишнего, свой менеджер паролей, своя история, обновления с GitHub.
</p>

<p align="center">
  <a href="https://github.com/VyacheslavBulka/light-browser/releases/latest"><b>Скачать</b></a>
  ·
  <a href="https://github.com/VyacheslavBulka/light-browser/tree/release">ветка release</a>
  ·
  <a href="https://github.com/VyacheslavBulka/light-browser/tree/debug">ветка debug</a>
</p>

---

## Зачем это

Chrome и Яндекс тяжёлые и лезут куда не просят. Мне нужен браузер, который:

- быстро открывается и не жрёт память на фоновых вкладках;
- хранит пароли у меня на диске, а не в чужом облаке;
- умеет ИИ-поиск рядом, без отдельного приложения;
- обновляется сам с моего репозитория.

Это и есть эта сборка.

## Что внутри

### Основа
- Rust, окно на `tao`, страницы на WebView2 (Windows) / WebKitGTK (Linux)
- Вкладки засыпают и выгружаются, сессия поднимается лениво
- Двойной поиск: адресная строка + панель Google AI Mode (`Ctrl+K`), прокси только для ИИ
- Перевод страниц, загрузки, полный экран, темы и свой CSS
- Перенос закладок и истории из Chrome, Edge, Яндекс, Firefox и других
- Браузер по умолчанию, чистка `utm_*` из ссылок, подтверждение `steam:` / `tg:` и т.п.

### Что я доработал
- **Пароли.** Своё хранилище `passwords.json` (Windows DPAPI). Импорт CSV из Яндекса/Chrome/Edge. Автозаполнение с меню аккаунтов, поиск в настройках, соседние домены (`.org` / `.ru`), Google и Steam
- **История.** Формат `history.lbh` (LBH1) — свой текстовый файл в профиле, не чужой JSON
- **Память.** Чип в шапке и раздел в настройках — личная память процессов, без раздутого Working Set
- **Обновления.** Проверка сразу после запуска + по расписанию с `github.com/VyacheslavBulka/light-browser`

## Установка (Windows)

```powershell
irm https://raw.githubusercontent.com/VyacheslavBulka/light-browser/release/install.ps1 | iex
```

Или скачай [`LightBrowser-windows-x64.exe`](https://github.com/VyacheslavBulka/light-browser/releases/latest/download/LightBrowser-windows-x64.exe) из [Releases](https://github.com/VyacheslavBulka/light-browser/releases/latest).

Нужен WebView2 Runtime (в Windows 10/11 обычно уже есть).

Удаление: `light-browser.exe --uninstall`, профиль остаётся в `%LOCALAPPDATA%\LightBrowser`.

### Обновления

После старта браузер сам смотрит последний релиз. Можно выключить в **Настройки → Система** или нажать «Проверить» вручную. На Windows новая версия скачивается, сверяется по SHA256 и ставится на место текущего exe.

## Сборка

```powershell
git clone -b release https://github.com/VyacheslavBulka/light-browser
cd light-browser
cargo run              # отладка, ui/ читается с диска
cargo build --release  # релизный exe
```

Ветки:
- **`release`** — стабильная линия и то, что уходит в релизы
- **`debug`** — черновики и эксперименты

Нужны Rust и Visual Studio Build Tools (C++).

## Где лежат данные

`%LOCALAPPDATA%\LightBrowser\data\`

| Файл | Что это |
|---|---|
| `settings.json` | настройки |
| `passwords.json` | пароли (DPAPI) |
| `history.lbh` | история (LBH1) |
| `bookmarks.json` | закладки |
| `session.json` | вкладки |
| `webview\` | куки и кэш движка |

Подробнее про безопасность — [SECURITY.md](SECURITY.md).

## Планы

- блокировка рекламы и трекеров
- нормальные страницы закладок / истории / загрузок
- macOS-сборки
- довести Linux до «поставил и забыл»

## Авторство

Развиваю и публикую эту сборку я — **VyacheslavBulka**.  
Исходный проект Light Browser написан автором **mylifeitsbest**; здесь — моя ветка с доработками (пароли, история, обновления, UI и прочее).

## Связь со мной

- Telegram: [@senzor1x](https://t.me/senzor1x)
- Telegram (запасной): [@senzoriixas](https://t.me/senzoriixas)
- Email: [zopak929@gmail.com](mailto:zopak929@gmail.com)
