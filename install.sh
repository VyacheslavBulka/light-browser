#!/bin/sh
# Установка Light Browser на Linux одной командой:
#   curl -fsSL https://raw.githubusercontent.com/VyacheslavBulka/light-browser/release/install.sh | sh
#
# Ubuntu, Debian, Kali: подключает подписанный репозиторий APT, обновления
# приходят вместе с системой (`sudo apt upgrade`).
# Arch и производные: ставит пакет light-browser-bin из AUR — через yay или paru,
# а без них собирает его makepkg. Систему при этом не обновляет: зависимости
# ставятся через `pacman -S --needed`, как у любого пакета из AUR. Видеокодек,
# который потянул бы обновление gstreamer, откладывается (см. codecs_later).
# Подписанный репозиторий pacman — по желанию, и это `sudo pacman -Syu`
# (обновится вся система):
#   curl -fsSL .../install.sh | sh -s -- --arch-repo     (или LIGHT_BROWSER_ARCH_REPO=1)
# Бета-версии отключены: --beta и LIGHT_BROWSER_BETA игнорируются (ставится обычный выпуск).
set -eu

# Всё тело — в функции, которая вызывается последней строкой: если `curl | sh`
# оборвётся на середине, оболочка не выполнит половину скрипта.
main() {
REPO_URL="https://VyacheslavBulka.github.io/light-browser"
KEY_ID="643C6DE601D4BBB661D5322AF2F379CD75CF5C03"
# SHA-256 файла packaging/keys/light-browser.gpg — для систем без gpg. Обновить вместе с ключом.
KEY_SHA256="1153068b262a99055e59e872b52d587596f907e38fc5ab0202218b4071bc15dd"
AUR_PKG="light-browser-bin"
# Тот же PKGBUILD, что в AUR. LIGHT_BROWSER_PKGBUILD_URL подменяет его в CI.
PKGBUILD_URL=${LIGHT_BROWSER_PKGBUILD_URL:-"https://raw.githubusercontent.com/VyacheslavBulka/light-browser/release/packaging/aur/$AUR_PKG/PKGBUILD"}

say() { printf '\033[1m%s\033[0m\n' "$*"; }
note() { printf '%s\n' "$*"; }
die() { printf 'Ошибка: %s\n' "$*" >&2; exit 1; }

ARCH_REPO=${LIGHT_BROWSER_ARCH_REPO:-}
for arg in "$@"; do
  case $arg in
    --arch-repo) ARCH_REPO=1 ;;
    --beta)
      note "Бета-версии Light Browser отключены — ставлю обычный выпуск."
      ;;
    *) die "неизвестный параметр $arg (есть --arch-repo)" ;;
  esac
done
case $ARCH_REPO in '' | 0 | no | false) ARCH_REPO="" ;; *) ARCH_REPO=1 ;; esac
if [ -n "${LIGHT_BROWSER_BETA:-}" ] && [ "${LIGHT_BROWSER_BETA}" != "0" ] && [ "${LIGHT_BROWSER_BETA}" != "no" ] && [ "${LIGHT_BROWSER_BETA}" != "false" ]; then
  note "LIGHT_BROWSER_BETA игнорируется: бета-версии отключены."
fi

[ "$(uname -s)" = "Linux" ] || die "этот скрипт для Linux. Для Windows: https://github.com/VyacheslavBulka/light-browser#установка"
[ "$(uname -m)" = "x86_64" ] || die "пока есть только сборка для x86_64"

if [ "$(id -u)" -eq 0 ]; then SUDO=""; else
  command -v sudo >/dev/null 2>&1 || die "нужен sudo (или запустите скрипт от root)"
  SUDO="sudo"
fi

fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$2" "$1"
  else die "нужен curl или wget"; fi
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM
chmod 755 "$tmp"

# Вопросы pacman, makepkg и yay — в терминал, даже при `curl | sh` (там stdin —
# сам скрипт). Без терминала (CI, контейнеры) ставим без вопросов. Проверка
# в подоболочке: ошибка перенаправления у встроенных команд иначе завершила бы весь скрипт.
if (exec </dev/tty) 2>/dev/null; then TTY=/dev/tty; NOCONFIRM=""; else TTY=/dev/null; NOCONFIRM=1; fi

sync_hint() {
  die "установка не удалась. Обычно это значит, что система и базы pacman разошлись (pacman -Sy без -u или ошибка 404 при скачивании): обновите систему (sudo pacman -Syu) и запустите скрипт снова."
}

# Видеокодеки из depends пакета: без них вместо видео чёрный прямоугольник,
# но сам Light Browser работает.
CODECS="gst-plugins-good gst-libav"

# Кодеки, которые сейчас не поставить без обновления системы, — в LATER.
#
# Кодеки — из семейства gstreamer, где пакеты требуют друг друга ровно той же
# версии (gst-libav 1.28 требует gst-plugins-base-libs=1.28). Если базы pacman
# новее системы (pacman -Sy без -u, автообновление баз в pamac), недостающий
# кодек потянул бы обновление всего gstreamer, а установленные gst-plugins-bad
# и прочие держат старую версию: pacman отказывает («breaks dependency»).
codecs_later() {
  LATER=""
  # shellcheck disable=SC2086 # CODECS — список через пробел
  for c in $(pacman -T $CODECS 2>/dev/null || true); do
    # Что поставит pacman ради кодека. Уже установленный пакет в этом списке —
    # обновление, а не установка. pacman -Sp ничего не меняет и root не требует.
    if targets=$(pacman -Sp --needed --noconfirm --print-format '%n' "$c" </dev/null 2>/dev/null); then
      upgrade=""
      for t in $targets; do
        if pacman -Qq "$t" >/dev/null 2>&1; then upgrade=1; break; fi
      done
      [ -z "$upgrade" ] && continue
    fi
    LATER="$LATER $c"
  done
}

# Ставит собранный пакет: pacman -U докачивает зависимости без обновления системы.
# Кодеки из LATER не ставим (--assume-installed): Light Browser встанет, а видео
# заработает, когда система обновится и кодек поставят.
pacman_install() {
  codecs_later
  file=$1
  set --
  for c in $LATER; do set -- "$@" --assume-installed "$c"; done
  $SUDO pacman -U --needed ${NOCONFIRM:+--noconfirm} "$@" "$file" <"$TTY" || sync_hint
  if [ -n "$LATER" ]; then
    say "Внимание: часть видео (mp4, webm) будет чёрной — не поставлено:$LATER."
    note "Эти кодеки сейчас потянули бы обновление gstreamer: базы pacman новее системы, а частичное обновление ломает другие пакеты."
    note "Обновите систему (sudo pacman -Syu), затем: sudo pacman -S --needed --asdeps$LATER"
  fi
}

# Пакет уже есть в AUR? (До первой публикации его там нет.)
in_aur() {
  fetch "https://aur.archlinux.org/rpc/v5/info?arg%5B%5D=$AUR_PKG" "$tmp/aur.json" 2>/dev/null \
    && grep -q '"resultcount":[1-9]' "$tmp/aur.json"
}

# Подписанный репозиторий [light-browser]: обновления через pacman -Syu. Только по просьбе.
arch_repo() {
  say "Внимание: установка из репозитория [light-browser] — это sudo pacman -Syu, обновится вся система, а не только Light Browser."
  note "pacman может предложить заменить или удалить пакеты из AUR и сторонних репозиториев."
  note "Без обновления системы: запустите скрипт без --arch-repo, он поставит $AUR_PKG из AUR."
  say "Добавляю ключ подписи Light Browser…"
  fetch "$REPO_URL/light-browser.asc" "$tmp/light-browser.asc"
  # Свежие контейнеры и некоторые сборки идут без локального ключа pacman.
  if ! $SUDO pacman-key --list-secret-keys >/dev/null 2>&1 \
    || [ -z "$($SUDO pacman-key --list-secret-keys 2>/dev/null)" ]; then
    $SUDO pacman-key --init
  fi
  $SUDO pacman-key --add "$tmp/light-browser.asc"
  # Доверяем только ключу с известным отпечатком: подменённый ключ не пройдёт.
  $SUDO pacman-key --lsign-key "$KEY_ID"
  if ! grep -q '^\[light-browser\]' /etc/pacman.conf; then
    say "Подключаю репозиторий…"
    # shellcheck disable=SC2016 # $arch подставляет сам pacman
    printf '\n[light-browser]\nSigLevel = Required\nServer = %s/arch/$arch\n' "$REPO_URL" | $SUDO tee -a /etc/pacman.conf >/dev/null
  fi
  say "Обновляю систему и устанавливаю Light Browser (pacman -Syu)…"
  # В Arch нельзя делать -Sy без -u (частичное обновление ломает систему).
  $SUDO pacman -Syu --needed ${NOCONFIRM:+--noconfirm} light-browser <"$TTY"
  UPDATES="Обновления придут вместе с системой: sudo pacman -Syu"
}

# Пакет из AUR без обновления системы.
arch_aur() {
  # light-browser (наш репозиторий или сборка из исходников) конфликтует с light-browser-bin.
  # Не доводим до вопроса pacman «удалить?», а объясняем.
  if pacman -Qq light-browser 2>/dev/null | grep -qx light-browser; then
    say "Light Browser уже установлен пакетом light-browser."
    if grep -q '^\[light-browser\]' /etc/pacman.conf; then
      note "Он обновляется вместе с системой: sudo pacman -Syu"
    fi
    note "Перейти на $AUR_PKG из AUR: sudo pacman -R light-browser, затем снова этот скрипт."
    exit 0
  fi

  # Базы уже обновлены (pacman -Sy, автообновление баз в pamac), а система — нет:
  # тогда зависимости придут из более новых баз. Предупреждаем, решает человек.
  pending=$(pacman -Qu 2>/dev/null | grep -vc '\[ignored\]' || true)
  if [ "${pending:-0}" -gt 0 ]; then
    say "Внимание: базы pacman новее системы, не установлено обновлений: $pending (pacman -Qu)."
    note "Если ради зависимостей Light Browser pacman захочет обновить библиотеки, это частичное обновление."
    note "Проверьте список пакетов перед подтверждением или сначала обновите систему."
  fi

  helper=""
  # yay и paru не работают от root.
  if [ -n "$SUDO" ]; then
    for h in yay paru; do
      if command -v "$h" >/dev/null 2>&1; then helper=$h; break; fi
    done
  fi
  # yay и paru поставили бы и те кодеки, что тянут обновление gstreamer, —
  # и упали бы. Тогда собираем сами (arch_makepkg), без этих кодеков.
  codecs_later
  if [ -n "$helper" ] && [ -z "$LATER" ] && in_aur; then
    say "Устанавливаю $AUR_PKG из AUR через $helper…"
    "$helper" -S --needed ${NOCONFIRM:+--noconfirm} "$AUR_PKG" <"$TTY" || sync_hint
    UPDATES="Обновления: $helper -Syu, вместе с остальными пакетами."
  else
    arch_makepkg
    UPDATES="Обновления: запустите этот скрипт снова, когда выйдет новая версия."
  fi

  if grep -q '^\[light-browser\]' /etc/pacman.conf; then
    note "В /etc/pacman.conf остался репозиторий [light-browser] от прежней установки. Пакету из AUR он не нужен, секцию [light-browser] можно удалить."
  fi
}

# Тот же PKGBUILD, что в AUR, собранный makepkg. Сборка — это распаковка
# архива из релиза, компилятор не нужен.
arch_makepkg() {
  build="$tmp/$AUR_PKG"
  mkdir "$build"
  say "Скачиваю PKGBUILD пакета $AUR_PKG…"
  fetch "$PKGBUILD_URL" "$build/PKGBUILD"
  if ! command -v fakeroot >/dev/null 2>&1; then
    say "Ставлю fakeroot, он нужен makepkg…"
    $SUDO pacman -S --needed --asdeps ${NOCONFIRM:+--noconfirm} fakeroot <"$TTY" || sync_hint
  fi
  # Собираем без проверки зависимостей (--nodeps): их поставит pacman_install.
  # Всё, что качает и собирает makepkg, — во временной папке, даже если
  # в makepkg.conf заданы свои BUILDDIR, PKGDEST или SRCDEST.
  say "Собираю пакет…"
  if [ -z "$SUDO" ]; then
    # makepkg не запускается от root: собираем от nobody.
    command -v runuser >/dev/null 2>&1 || die "нужен runuser (util-linux)"
    chown -R nobody "$build"
    (cd "$build" && runuser -u nobody -- env HOME="$build" \
      BUILDDIR="$build" PKGDEST="$build" SRCDEST="$build" makepkg --nodeps --noconfirm) \
      || die "makepkg не собрал пакет"
  else
    (cd "$build" && env BUILDDIR="$build" PKGDEST="$build" SRCDEST="$build" \
      makepkg --nodeps --noconfirm) || die "makepkg не собрал пакет"
  fi
  # .pkg.tar* — и без сжатия: PKGEXT='.pkg.tar' в makepkg.conf ускоряет сборку.
  set -- "$build/$AUR_PKG"-*.pkg.tar*
  say "Устанавливаю (pacman -U, без обновления системы)…"
  pacman_install "$1"
}

if command -v pacman >/dev/null 2>&1; then
  if [ -n "$ARCH_REPO" ]; then arch_repo
  else arch_aur; fi
elif command -v apt-get >/dev/null 2>&1; then
  say "Добавляю ключ подписи Light Browser…"
  fetch "$REPO_URL/light-browser.gpg" "$tmp/light-browser.gpg"
  # apt доверяет каждому ключу из файла signed-by, поэтому в файле должен быть
  # ровно один ключ — наш. Без gpg (минимальная система) сверяем файл целиком.
  if command -v gpg >/dev/null 2>&1; then
    keys=$(gpg --batch --show-keys --with-colons "$tmp/light-browser.gpg" 2>/dev/null) || die "не удалось прочитать ключ подписи"
    # shellcheck disable=SC2015 # die завершает скрипт
    [ "$(printf '%s\n' "$keys" | grep -c '^pub:')" = 1 ] \
      && printf '%s\n' "$keys" | grep -q "^fpr:::::::::$KEY_ID:" \
      || die "ключ подписи не совпал"
  else
    printf '%s  %s\n' "$KEY_SHA256" "$tmp/light-browser.gpg" | sha256sum -c --status - \
      || die "ключ подписи не совпал"
  fi
  $SUDO install -Dm644 "$tmp/light-browser.gpg" /usr/share/keyrings/light-browser.gpg
  echo "deb [arch=amd64 signed-by=/usr/share/keyrings/light-browser.gpg] $REPO_URL/apt stable main" \
    | $SUDO tee /etc/apt/sources.list.d/light-browser.list >/dev/null
  # При запуске через `curl | sh` stdin — это сам скрипт: вопросы debconf
  # (например, tzdata в чистой системе) читали бы его и зависали. Ставим без вопросов.
  say "Обновляю списки пакетов…"
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get update </dev/null
  say "Устанавливаю…"
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y light-browser </dev/null
  UPDATES="Обновления придут вместе с системой: sudo apt upgrade"
else
  die "не нашёл apt или pacman. Возьмите архив light-browser-linux-x86_64.tar.gz: https://github.com/VyacheslavBulka/light-browser/releases/latest"
fi

say "Готово. Light Browser есть в меню приложений, запуск из терминала: light-browser"
say "$UPDATES"
}

main "$@"
