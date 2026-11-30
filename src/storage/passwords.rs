//! Своя база паролей Light Browser + импорт CSV.
//!
//! Файл `passwords.json` в профиле: пароли зашифрованы (Windows — DPAPI).
//! Чужие `Login Data` не читаем. Секреты в лог не пишем.

use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use url::Url;

use super::Paths;

const FILE: &str = "passwords.json";
const MAX_CSV: u64 = 5 * 1024 * 1024;
const MAX_UPLOADS: usize = 1;
const MAX_ROWS: usize = 20_000;
const MAX_ENTRIES: usize = 20_000;

static UPLOADS: Mutex<Option<HashMap<String, Upload>>> = Mutex::new(None);

struct Upload {
    path: PathBuf,
    size: u64,
    written: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub origin: String,
    pub username: String,
    /// Base64 от зашифрованного пароля.
    pub password: String,
    #[serde(default)]
    pub updated: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct EntryView {
    pub id: String,
    pub origin: String,
    pub username: String,
    pub updated: u64,
}

#[derive(Debug, Clone)]
pub struct Credential {
    pub origin: String,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Copy)]
pub struct Report {
    pub imported: usize,
    pub skipped: usize,
    pub restart: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Vault {
    entries: Vec<Entry>,
}

fn vault_path(paths: &Paths) -> PathBuf {
    paths.root.join(FILE)
}

fn load_vault(paths: &Paths) -> Vault {
    let path = vault_path(paths);
    fs::read(&path)
        .ok()
        .and_then(|b| {
            let json = b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b);
            serde_json::from_slice(json).ok()
        })
        .unwrap_or_default()
}

fn save_vault(paths: &Paths, vault: &Vault) -> Result<()> {
    let path = vault_path(paths);
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec_pretty(vault).context("сериализация паролей")?;
    fs::write(&tmp, &data).context("запись паролей")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    if fs::rename(&tmp, &path).is_err() {
        fs::copy(&tmp, &path).context("сохранение паролей")?;
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

static ID_SEQ: AtomicU64 = AtomicU64::new(1);

fn new_id() -> String {
    let seq = ID_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut rnd = [0u8; 8];
    let _ = fill_random(&mut rnd);
    let r = u64::from_le_bytes(rnd);
    format!("{nanos:x}-{seq:x}-{r:x}")
}

/// Починить базу после импорта со схлопнутыми id (старый генератор).
pub fn repair_ids(paths: &Paths) -> Result<usize> {
    let mut v = load_vault(paths);
    let mut seen = std::collections::HashSet::new();
    let mut fixed = 0usize;
    for e in &mut v.entries {
        if !seen.insert(e.id.clone()) || e.id.len() < 8 {
            e.id = new_id();
            fixed += 1;
        }
    }
    if fixed > 0 {
        save_vault(paths, &v)?;
    }
    Ok(fixed)
}

pub fn origin_of(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw)
        .ok()
        .or_else(|| Url::parse(&format!("https://{raw}")).ok())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let origin = parsed.origin().ascii_serialization();
    if origin == "null" {
        None
    } else {
        Some(origin)
    }
}

fn credential_from(raw_url: &str, username: &str, password: &str) -> Option<Credential> {
    let parsed = Url::parse(raw_url)
        .ok()
        .or_else(|| Url::parse(&format!("https://{raw_url}")).ok())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    let origin = parsed.origin().ascii_serialization();
    if origin == "null" {
        return None;
    }
    Some(Credential {
        origin,
        username: username.to_string(),
        password: password.to_string(),
    })
}

/// Список без паролей — для настроек.
pub fn list(paths: &Paths) -> Vec<EntryView> {
    let mut v = load_vault(paths);
    v.entries.sort_by(|a, b| b.updated.cmp(&a.updated).then(a.origin.cmp(&b.origin)));
    v.entries
        .into_iter()
        .map(|e| EntryView {
            id: e.id,
            origin: e.origin,
            username: e.username,
            updated: e.updated,
        })
        .collect()
}

/// Расшифровать пароль по id (только по явному запросу из UI).
pub fn reveal(paths: &Paths, id: &str) -> Result<String> {
    let v = load_vault(paths);
    let e = v
        .entries
        .iter()
        .find(|e| e.id == id)
        .ok_or_else(|| anyhow!("пароль не найден"))?;
    decrypt_secret(&e.password)
}

pub fn delete(paths: &Paths, id: &str) -> Result<()> {
    let mut v = load_vault(paths);
    let before = v.entries.len();
    v.entries.retain(|e| e.id != id);
    if v.entries.len() == before {
        bail!("пароль не найден");
    }
    save_vault(paths, &v)
}

/// Сохранить или обновить пару origin+username.
pub fn upsert(paths: &Paths, origin: &str, username: &str, password: &str) -> Result<EntryView> {
    let origin = origin_of(origin).ok_or_else(|| anyhow!("неверный адрес сайта"))?;
    if password.is_empty() {
        bail!("пустой пароль");
    }
    if username.len() > 512 || password.len() > 4096 {
        bail!("слишком длинный логин или пароль");
    }
    let enc = encrypt_secret(password)?;
    let mut v = load_vault(paths);
    if let Some(e) = v
        .entries
        .iter_mut()
        .find(|e| e.origin == origin && e.username == username)
    {
        e.password = enc;
        e.updated = now_secs();
        let view = EntryView {
            id: e.id.clone(),
            origin: e.origin.clone(),
            username: e.username.clone(),
            updated: e.updated,
        };
        save_vault(paths, &v)?;
        return Ok(view);
    }
    if v.entries.len() >= MAX_ENTRIES {
        bail!("слишком много сохранённых паролей");
    }
    let entry = Entry {
        id: new_id(),
        origin: origin.clone(),
        username: username.to_string(),
        password: enc,
        updated: now_secs(),
    };
    let view = EntryView {
        id: entry.id.clone(),
        origin: entry.origin.clone(),
        username: entry.username.clone(),
        updated: entry.updated,
    };
    v.entries.push(entry);
    save_vault(paths, &v)?;
    Ok(view)
}

/// Учётные данные для страницы: точный origin, «соседи» вроде
/// `lk.dragonhost.org` ↔ `lk.dragonhost.ru`, и семья Google/YouTube.
/// Возвращает (username, password, origin) — origin нужен в меню выбора.
pub fn for_origin(paths: &Paths, page_url: &str) -> Vec<(String, String, String)> {
    let Some(origin) = origin_of(page_url) else {
        return Vec::new();
    };
    let v = load_vault(paths);
    let mut out = collect_for(&v, |e| origins_match(&e.origin, &origin));
    // Точные совпадения раньше «соседей».
    out.sort_by(|a, b| {
        let ae = (a.2 != origin) as u8;
        let be = (b.2 != origin) as u8;
        ae.cmp(&be).then(a.0.cmp(&b.0))
    });
    out
}

fn collect_for(v: &Vault, ok: impl Fn(&Entry) -> bool) -> Vec<(String, String, String)> {
    let mut out = Vec::new();
    for e in &v.entries {
        if !ok(e) {
            continue;
        }
        if let Ok(pw) = decrypt_secret(&e.password) {
            out.push((e.username.clone(), pw, e.origin.clone()));
        }
    }
    out
}

fn origins_match(saved: &str, page: &str) -> bool {
    if saved == page {
        return true;
    }
    if google_family(saved) && google_family(page) {
        return true;
    }
    if steam_family(saved) && steam_family(page) {
        return true;
    }
    sibling_hosts(saved, page)
}

/// `lk.dragonhost.org` и `lk.dragonhost.ru` — один сервис, разные зоны;
/// `steampowered.com` и `store.steampowered.com` — сайт и поддомен.
fn sibling_hosts(a: &str, b: &str) -> bool {
    let Some(ha) = host_of(a) else {
        return false;
    };
    let Some(hb) = host_of(b) else {
        return false;
    };
    if ha == hb {
        return true;
    }
    // Поддомен того же регистраруемого имени: store.steampowered.com ↔ steampowered.com
    if ha.ends_with(&format!(".{hb}")) || hb.ends_with(&format!(".{ha}")) {
        return true;
    }
    match (host_without_tld(&ha), host_without_tld(&hb)) {
        (Some(pa), Some(pb)) => pa == pb,
        _ => false,
    }
}

fn steam_family(origin: &str) -> bool {
    let Some(host) = host_of(origin) else {
        return false;
    };
    matches!(
        host.as_str(),
        "steampowered.com"
            | "steamcommunity.com"
            | "steam.com"
            | "help.steampowered.com"
            | "store.steampowered.com"
            | "checkout.steampowered.com"
            | "login.steampowered.com"
    ) || host.ends_with(".steampowered.com")
        || host.ends_with(".steamcommunity.com")
}

fn host_of(origin: &str) -> Option<String> {
    Url::parse(origin)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_ascii_lowercase()))
}

/// `lk.dragonhost.org` → `lk.dragonhost` (убираем только последнюю метку — зону).
fn host_without_tld(host: &str) -> Option<String> {
    let parts: Vec<&str> = host.split('.').filter(|p| !p.is_empty()).collect();
    if parts.len() < 2 {
        return None;
    }
    Some(parts[..parts.len() - 1].join("."))
}

fn google_family(origin: &str) -> bool {
    let Some(host) = host_of(origin) else {
        return false;
    };
    matches!(
        host.as_str(),
        "google.com"
            | "accounts.google.com"
            | "mail.google.com"
            | "youtube.com"
            | "m.youtube.com"
            | "googleapis.com"
    ) || host.ends_with(".google.com")
        || host.ends_with(".youtube.com")
}

/// Разбор CSV: колонки `url`, `username`, `password`.
pub fn parse_csv(bytes: &[u8]) -> Result<Vec<Credential>> {
    let text = if let Ok(s) = std::str::from_utf8(bytes) {
        s.strip_prefix('\u{feff}').unwrap_or(s).to_string()
    } else if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16(&u16s).map_err(|_| anyhow!("CSV не в UTF-8 и не в UTF-16"))?
    } else {
        bail!("CSV должен быть в UTF-8");
    };

    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let header = lines.next().ok_or_else(|| anyhow!("пустой CSV"))?;
    let cols = split_csv_line(header);
    let lower: Vec<String> = cols.iter().map(|c| c.trim().to_ascii_lowercase()).collect();
    let idx = |name: &str| {
        lower
            .iter()
            .position(|c| c == name)
            .ok_or_else(|| anyhow!("в CSV нет колонки «{name}»"))
    };
    let i_url = idx("url")?;
    let i_user = idx("username")?;
    let i_pass = idx("password")?;

    let mut out = Vec::new();
    for line in lines {
        if out.len() >= MAX_ROWS {
            bail!("слишком много строк в CSV (больше {MAX_ROWS})");
        }
        let cells = split_csv_line(line);
        let url = cells.get(i_url).map(String::as_str).unwrap_or("").trim();
        let username = cells.get(i_user).map(String::as_str).unwrap_or("").trim();
        let password = cells.get(i_pass).map(String::as_str).unwrap_or("");
        if url.is_empty() || password.is_empty() {
            continue;
        }
        if let Some(cred) = credential_from(url, username, password) {
            out.push(cred);
        }
    }
    if out.is_empty() {
        bail!("в CSV нет ни одной строки с адресом и паролем");
    }
    Ok(out)
}

fn split_csv_line(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_q = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                if in_q && chars.peek() == Some(&'"') {
                    cur.push('"');
                    chars.next();
                } else {
                    in_q = !in_q;
                }
            }
            ',' if !in_q => out.push(std::mem::take(&mut cur)),
            _ => cur.push(c),
        }
    }
    out.push(cur);
    out
}

pub fn import_begin(size: u64) -> Result<String> {
    if size == 0 || size > MAX_CSV {
        bail!("файл пуст или больше 5 МБ");
    }
    let dir = std::env::temp_dir().join("light-browser-pw-import");
    fs::create_dir_all(&dir).context("временная папка")?;
    let id = format!("{:x}", now_secs().saturating_mul(1_000_000).wrapping_add(size));
    let path = dir.join(format!("{id}.csv.part"));
    File::create(&path).context("временный CSV")?;
    let mut guard = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    map.retain(|_, u| u.path.exists());
    if map.len() >= MAX_UPLOADS {
        bail!("уже идёт импорт паролей — дождитесь окончания");
    }
    map.insert(
        id.clone(),
        Upload {
            path,
            size,
            written: 0,
        },
    );
    Ok(id)
}

pub fn import_chunk(id: &str, offset: u64, data: &str) -> Result<()> {
    let bytes = decode_b64(data)?;
    let mut guard = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.as_mut().ok_or_else(|| anyhow!("нет активной загрузки"))?;
    let up = map.get_mut(id).ok_or_else(|| anyhow!("неизвестная загрузка"))?;
    if offset != up.written {
        bail!("чанк пришёл не по порядку");
    }
    let next = up
        .written
        .checked_add(bytes.len() as u64)
        .ok_or_else(|| anyhow!("слишком большой файл"))?;
    if next > up.size {
        bail!("чанк выходит за размер файла");
    }
    let mut file = OpenOptions::new()
        .append(true)
        .open(&up.path)
        .context("запись чанка")?;
    file.write_all(&bytes).context("запись чанка")?;
    up.written = next;
    Ok(())
}

pub fn import_finish(paths: &Paths, id: &str) -> Result<Report> {
    let upload = {
        let mut guard = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
        let map = guard.as_mut().ok_or_else(|| anyhow!("нет активной загрузки"))?;
        map.remove(id).ok_or_else(|| anyhow!("неизвестная загрузка"))?
    };
    if upload.written != upload.size {
        let _ = fs::remove_file(&upload.path);
        bail!("файл получен не полностью");
    }
    let bytes = fs::read(&upload.path).context("чтение CSV")?;
    let _ = fs::remove_file(&upload.path);
    let creds = parse_csv(&bytes)?;
    let total = creds.len();
    let mut imported = 0usize;
    for c in creds {
        if upsert(paths, &c.origin, &c.username, &c.password).is_ok() {
            imported += 1;
        }
    }
    let _ = repair_ids(paths);
    Ok(Report {
        imported,
        skipped: total.saturating_sub(imported),
        restart: false,
    })
}

/// Раньше CSV писал в Login Data.import — больше не нужно.
pub fn apply_pending(_paths: &Paths) {}

fn decode_b64(data: &str) -> Result<Vec<u8>> {
    let clean: String = data.chars().filter(|c| !c.is_whitespace()).collect();
    base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &clean)
        .or_else(|_| {
            base64::Engine::decode(&base64::engine::general_purpose::STANDARD_NO_PAD, &clean)
        })
        .context("base64")
}

fn fill_random(buf: &mut [u8]) -> Result<()> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
        let status = unsafe { BCryptGenRandom(None, buf, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
        if status.is_ok() {
            Ok(())
        } else {
            bail!("BCryptGenRandom: {status:?}")
        }
    }
    #[cfg(not(windows))]
    {
        // Достаточно для id; не для криптографии секретов.
        let t = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, b) in buf.iter_mut().enumerate() {
            *b = ((t >> (i * 8)) as u8).wrapping_add(i as u8);
        }
        Ok(())
    }
}

fn encrypt_secret(plain: &str) -> Result<String> {
    #[cfg(windows)]
    {
        let blob = dpapi_protect(plain.as_bytes())?;
        Ok(base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            &blob,
        ))
    }
    #[cfg(not(windows))]
    {
        // Профиль уже 0600; без DPAPI храним UTF-8 в base64 с префиксом.
        let mut raw = b"plain:".to_vec();
        raw.extend_from_slice(plain.as_bytes());
        Ok(base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            &raw,
        ))
    }
}

fn decrypt_secret(b64: &str) -> Result<String> {
    let blob = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, b64)
        .context("пароль повреждён")?;
    #[cfg(windows)]
    {
        let plain = dpapi_unprotect(&blob)?;
        String::from_utf8(plain).context("пароль не UTF-8")
    }
    #[cfg(not(windows))]
    {
        let plain = blob
            .strip_prefix(b"plain:")
            .ok_or_else(|| anyhow!("неизвестный формат пароля"))?;
        String::from_utf8(plain.to_vec()).context("пароль не UTF-8")
    }
}

#[cfg(windows)]
fn dpapi_protect(bytes: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptProtectData},
    };
    use windows_core::PCWSTR;
    let mut inn = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    unsafe {
        CryptProtectData(&mut inn, PCWSTR::null(), None, None, None, 0, &mut out)
            .context("CryptProtectData")?;
        if out.pbData.is_null() || out.cbData == 0 {
            bail!("CryptProtectData вернул пусто");
        }
        let slice = std::slice::from_raw_parts(out.pbData, out.cbData as usize);
        let v = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as _)));
        Ok(v)
    }
}

#[cfg(windows)]
fn dpapi_unprotect(bytes: &[u8]) -> Result<Vec<u8>> {
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptUnprotectData},
    };
    let mut inn = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    unsafe {
        CryptUnprotectData(&mut inn, None, None, None, None, 0, &mut out)
            .context("CryptUnprotectData")?;
        if out.pbData.is_null() || out.cbData == 0 {
            bail!("CryptUnprotectData вернул пусто");
        }
        let slice = std::slice::from_raw_parts(out.pbData, out.cbData as usize);
        let v = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as _)));
        Ok(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_yandex_header() {
        let csv = b"url,username,password,comment,tags\nhttps://example.com/login,alice,s3cret,,\n";
        let rows = parse_csv(csv).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].username, "alice");
        assert!(rows[0].origin.contains("example.com"));
    }

    #[test]
    fn origin_exact() {
        assert_eq!(
            origin_of("https://example.com/a"),
            Some("https://example.com".into())
        );
        assert_ne!(
            origin_of("https://example.com"),
            origin_of("https://other.example.com")
        );
    }

    #[test]
    fn dragonhost_org_ru_are_siblings() {
        assert!(sibling_hosts(
            "https://lk.dragonhost.org",
            "https://lk.dragonhost.ru"
        ));
        assert!(origins_match(
            "https://lk.dragonhost.org",
            "https://lk.dragonhost.ru"
        ));
        assert!(!sibling_hosts(
            "https://lk.dragonhost.org",
            "https://other.dragonhost.org"
        ));
    }

    #[test]
    fn steam_store_matches_imported_apex() {
        assert!(origins_match(
            "https://steampowered.com",
            "https://store.steampowered.com"
        ));
        assert!(origins_match(
            "https://steampowered.com",
            "https://steamcommunity.com/login"
        ));
        assert!(steam_family("https://store.steampowered.com"));
    }

    #[test]
    fn live_vault_dragonhost_decrypts() {
        let Some(dir) = std::env::var_os("LOCALAPPDATA") else {
            return;
        };
        let root = PathBuf::from(dir).join("LightBrowser").join("data");
        if !root.join("passwords.json").is_file() {
            return;
        }
        let paths = Paths { root };
        let all = list(&paths);
        assert!(!all.is_empty(), "vault empty but file exists");
        let creds = for_origin(&paths, "https://lk.dragonhost.org/login");
        assert!(
            !creds.is_empty(),
            "no autofill for lk.dragonhost.org (list={})",
            all.len()
        );
        assert!(
            creds.iter().any(|(u, _, _)| u == "Zender"),
            "missing Zender: {:?}",
            creds.iter().map(|(u, _, o)| (u, o)).collect::<Vec<_>>()
        );
        assert!(
            creds
                .iter()
                .any(|(u, _, _)| u.contains("bulkaslava")),
            "missing sibling ru account"
        );
    }
}
