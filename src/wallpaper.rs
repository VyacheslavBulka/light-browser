//! Живые обои новой вкладки: ZIP с видео/картинкой (в т.ч. Wallpaper Engine).

use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};

use crate::storage::{self, Paths};

const DIR: &str = "wallpapers";
const MANIFEST: &str = "manifest.json";
const MAX_ZIP: u64 = 80 * 1024 * 1024;
const MAX_UPLOADS: usize = 2;

static ROOT: OnceLock<PathBuf> = OnceLock::new();
static UPLOADS: Mutex<Option<HashMap<String, Upload>>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    /// `video` или `image`.
    pub kind: String,
    pub file: String,
    pub mime: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Info {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub mime: String,
    /// Путь для `<video>` / `<img>`: `/wallpaper/<id>/<file>`.
    pub url: String,
}

struct Upload {
    path: PathBuf,
    size: u64,
    written: u64,
    name: String,
}

/// Запомнить корень профиля: раздача файлов идёт без `App`.
pub fn init(paths: &Paths) {
    let _ = ROOT.set(paths.root.join(DIR));
}

fn root() -> Result<PathBuf> {
    ROOT.get()
        .cloned()
        .ok_or_else(|| anyhow!("обои ещё не инициализированы"))
}

pub fn list(paths: &Paths) -> Vec<Info> {
    let dir = paths.root.join(DIR);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let folder = entry.path();
        // upgrade_manifest подменит preview.jpg на нормальное видео/картинку.
        let Some(m) = upgrade_manifest(&folder) else {
            continue;
        };
        if !folder.join(&m.file).is_file() {
            continue;
        }
        out.push(Info {
            url: format!("/wallpaper/{}/{}", m.id, m.file),
            id: m.id,
            name: m.name,
            kind: m.kind,
            mime: m.mime,
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    out
}

/// Начало загрузки ZIP чанками (base64).
pub fn import_begin(name: &str, size: u64) -> Result<String> {
    if size == 0 || size > MAX_ZIP {
        bail!("архив слишком большой или пустой (до 80 МБ)");
    }
    let root = root()?;
    fs::create_dir_all(&root).context("папка обоев")?;
    let id = new_id();
    let path = root.join(format!(".{id}.zip.part"));
    File::create(&path).context("временный файл загрузки")?;
    let mut guard = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    map.retain(|_, u| u.path.exists());
    if map.len() >= MAX_UPLOADS {
        bail!("уже идёт импорт обоев — дождитесь окончания");
    }
    let name = clean_name(name);
    map.insert(
        id.clone(),
        Upload {
            path,
            size,
            written: 0,
            name,
        },
    );
    Ok(id)
}

/// Чанк ZIP: `data` — base64 без пробелов.
pub fn import_chunk(id: &str, offset: u64, data: &str) -> Result<()> {
    let bytes = decode_b64(data)?;
    let mut guard = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.as_mut().ok_or_else(|| anyhow!("нет активной загрузки"))?;
    let up = map.get_mut(id).ok_or_else(|| anyhow!("неизвестная загрузка"))?;
    if offset != up.written {
        bail!("чанк обоев пришёл не по порядку");
    }
    let next = up
        .written
        .checked_add(bytes.len() as u64)
        .ok_or_else(|| anyhow!("слишком большой архив"))?;
    if next > up.size {
        bail!("чанк выходит за размер архива");
    }
    let mut file = OpenOptions::new()
        .append(true)
        .open(&up.path)
        .context("запись чанка")?;
    file.write_all(&bytes).context("запись чанка")?;
    up.written = next;
    Ok(())
}

/// Распаковать загруженный ZIP в `wallpapers/<id>/`.
pub fn import_finish(id: &str) -> Result<Info> {
    let upload = {
        let mut guard = UPLOADS.lock().unwrap_or_else(|e| e.into_inner());
        let map = guard.as_mut().ok_or_else(|| anyhow!("нет активной загрузки"))?;
        map.remove(id).ok_or_else(|| anyhow!("неизвестная загрузка"))?
    };
    if upload.written != upload.size {
        let _ = fs::remove_file(&upload.path);
        bail!("архив получен не полностью");
    }
    let result = extract_zip(&upload.path, &upload.name, id);
    let _ = fs::remove_file(&upload.path);
    result
}

pub fn remove(paths: &Paths, id: &str) -> Result<()> {
    if !valid_id(id) {
        bail!("неверный идентификатор обоев");
    }
    let dir = paths.root.join(DIR).join(id);
    if dir.is_dir() {
        fs::remove_dir_all(&dir).context("удаление обоев")?;
    }
    Ok(())
}

/// Ответ раздачи обоев: поддерживает `Range`, чтобы видео не грузилось целиком в RAM.
pub struct Served {
    pub status: u16,
    pub mime: String,
    pub body: Vec<u8>,
    pub content_range: Option<String>,
    pub accept_ranges: bool,
    pub cache: bool,
}

/// Раздача `/wallpaper/<id>/<file>` с проверкой пути.
pub fn serve(path: &str, range_header: Option<&str>) -> Option<Served> {
    let rest = path.strip_prefix("/wallpaper/")?;
    let (id, file) = rest.split_once('/')?;
    if !valid_id(id) || file.is_empty() || file.contains('/') || file.contains('\\') {
        return None;
    }
    if file.contains("..") || Path::new(file).components().any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let root = ROOT.get()?;
    let dir = root.join(id);
    let full = dir.join(file);
    let canon_dir = dir.canonicalize().ok()?;
    let canon_file = full.canonicalize().ok()?;
    if !canon_file.starts_with(&canon_dir) {
        return None;
    }
    // Подтянуть манифест: если когда-то сохранили preview.jpg — выбрать лучший файл.
    let m = upgrade_manifest(&dir)?;
    if m.file != file {
        // Старый URL с preview: отдадим актуальный файл только если совпадает имя;
        // иначе 404, UI возьмёт новый url из wallpaper_list.
        return None;
    }
    let len = fs::metadata(&canon_file).ok()?.len();
    let mime = m.mime.clone();
    let is_video = m.kind == "video";
    if let Some(range) = range_header.and_then(parse_bytes_range)
        && let Some((start, end)) = clamp_range(range, len)
    {
        let body = read_range(&canon_file, start, end)?;
        return Some(Served {
            status: 206,
            mime,
            body,
            content_range: Some(format!("bytes {start}-{end}/{len}")),
            accept_ranges: true,
            cache: true,
        });
    }
    // Картинки и короткие ролики — целиком; большие видео без Range тоже целиком,
    // но с кэшем, чтобы WebView2 не качал их снова на каждый кадр.
    let body = fs::read(&canon_file).ok()?;
    Some(Served {
        status: 200,
        mime,
        body,
        content_range: None,
        accept_ranges: is_video || len > 512 * 1024,
        cache: true,
    })
}

fn parse_bytes_range(h: &str) -> Option<(u64, Option<u64>)> {
    let h = h.trim();
    let rest = h.strip_prefix("bytes=")?;
    // Берём первый диапазон: `bytes=0-1023` или `bytes=1000-`.
    let first = rest.split(',').next()?.trim();
    let (a, b) = first.split_once('-')?;
    let start: u64 = if a.is_empty() { return None } else { a.parse().ok()? };
    let end = if b.is_empty() {
        None
    } else {
        Some(b.parse().ok()?)
    };
    Some((start, end))
}

fn clamp_range(range: (u64, Option<u64>), len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let (start, end) = range;
    if start >= len {
        return None;
    }
    let end = end.unwrap_or(len.saturating_sub(1)).min(len.saturating_sub(1));
    if end < start {
        return None;
    }
    // Не отдаём куски больше 8 МБ за раз — меньше пиков памяти.
    let end = end.min(start.saturating_add(8 * 1024 * 1024 - 1));
    Some((start, end))
}

fn read_range(path: &Path, start: u64, end: u64) -> Option<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(start)).ok()?;
    let need = (end - start + 1) as usize;
    let mut buf = vec![0_u8; need];
    file.read_exact(&mut buf).ok()?;
    Some(buf)
}

/// Если в манифесте preview/крошечный файл — перевыбрать лучшее медиа в папке.
fn upgrade_manifest(dir: &Path) -> Option<Manifest> {
    let path = dir.join(MANIFEST);
    let mut m = storage::read_json::<Manifest>(&path)?;
    let current = dir.join(&m.file);
    let bad = is_preview_name(&m.file)
        || !current.is_file()
        || fs::metadata(&current).ok().is_some_and(|meta| {
            m.kind == "image" && meta.len() < 200_000 && dir_has_better(dir, &m.file, meta.len())
        });
    if !bad {
        return Some(m);
    }
    let extracted = collect_files(dir);
    let Ok((rel, kind, mime)) = pick_media(dir, &extracted) else {
        return Some(m);
    };
    if rel == m.file {
        return Some(m);
    }
    m.file = rel;
    m.kind = kind.to_string();
    m.mime = mime.to_string();
    let _ = storage::write_json(&path, &m);
    Some(m)
}

fn collect_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    fn walk_dir(base: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk_dir(base, &path, out);
                continue;
            }
            if let Ok(rel) = path.strip_prefix(base) {
                let rel = rel.to_string_lossy().replace('\\', "/");
                if rel != MANIFEST {
                    out.push((rel, path));
                }
            }
        }
    }
    if dir.is_dir() {
        walk_dir(dir, dir, &mut out);
    }
    out
}

fn dir_has_better(dir: &Path, current: &str, current_len: u64) -> bool {
    collect_files(dir).iter().any(|(rel, path)| {
        rel != current
            && !is_preview_name(rel)
            && media_meta(rel).is_some()
            && fs::metadata(path).ok().is_some_and(|m| m.len() > current_len.saturating_mul(2))
    })
}

fn extract_zip(zip_path: &Path, display_name: &str, id: &str) -> Result<Info> {
    let root = root()?;
    let out = root.join(id);
    if out.exists() {
        fs::remove_dir_all(&out).ok();
    }
    fs::create_dir_all(&out).context("папка обоев")?;

    let file = File::open(zip_path).context("открытие ZIP")?;
    let mut archive = zip::ZipArchive::new(file).context("чтение ZIP")?;
    let mut extracted: Vec<(String, PathBuf)> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).context("запись ZIP")?;
        if entry.is_dir() {
            continue;
        }
        let Some(name) = entry.enclosed_name() else {
            continue;
        };
        let name = name.to_path_buf();
        if name.components().any(|c| matches!(c, Component::ParentDir | Component::RootDir)) {
            continue;
        }
        let dest = out.join(&name);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out_file = File::create(&dest).context("извлечение файла")?;
        std::io::copy(&mut entry, &mut out_file).context("извлечение файла")?;
        if let Some(rel) = name.to_str() {
            extracted.push((rel.replace('\\', "/"), dest));
        }
    }

    let (rel, kind, mime) = pick_media(&out, &extracted)?;
    let name = if display_name.is_empty() {
        Path::new(&rel)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Обои")
            .to_string()
    } else {
        display_name.to_string()
    };
    let manifest = Manifest {
        id: id.to_string(),
        name: name.clone(),
        kind: kind.to_string(),
        file: rel.clone(),
        mime: mime.to_string(),
    };
    storage::write_json(&out.join(MANIFEST), &manifest)?;
    Ok(Info {
        url: format!("/wallpaper/{id}/{rel}"),
        id: id.to_string(),
        name,
        kind: kind.to_string(),
        mime: mime.to_string(),
    })
}

fn pick_media(out: &Path, files: &[(String, PathBuf)]) -> Result<(String, &'static str, &'static str)> {
    // Wallpaper Engine: только настоящий `file`, никогда preview (там крошечный jpg).
    if let Some(rel) = from_project_json(out, files)
        && let Some((kind, mime)) = media_meta(&rel)
        && !is_preview_name(&rel)
    {
        return Ok((rel, kind, mime));
    }
    let mut videos: Vec<(u64, String, &'static str)> = Vec::new();
    let mut images: Vec<(u64, String, &'static str)> = Vec::new();
    for (rel, path) in files {
        if is_preview_name(rel) {
            continue;
        }
        let Ok(meta) = fs::metadata(path) else {
            continue;
        };
        let size = meta.len();
        match media_meta(rel) {
            Some(("video", mime)) => videos.push((size, rel.clone(), mime)),
            Some(("image", mime)) => images.push((size, rel.clone(), mime)),
            _ => {}
        }
    }
    // Самый большой файл = обычно исходник, а не превью.
    videos.sort_by(|a, b| b.0.cmp(&a.0));
    images.sort_by(|a, b| b.0.cmp(&a.0));
    if let Some((_, rel, mime)) = videos.into_iter().next() {
        return Ok((rel, "video", mime));
    }
    if let Some((_, rel, mime)) = images.into_iter().next() {
        return Ok((rel, "image", mime));
    }
    bail!("в архиве нет видео (mp4/webm) или картинки (jpg/png/gif/webp) — не считая preview");
}

fn is_preview_name(path: &str) -> bool {
    let name = Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(path)
        .to_ascii_lowercase();
    name == "preview"
        || name == "thumb"
        || name == "thumbnail"
        || name == "icon"
        || name.starts_with("preview_")
        || name.starts_with("thumb_")
        || name.ends_with("_preview")
        || name.ends_with("_thumb")
}

fn from_project_json(out: &Path, files: &[(String, PathBuf)]) -> Option<String> {
    let path = files
        .iter()
        .find(|(r, _)| r.eq_ignore_ascii_case("project.json"))
        .map(|(_, p)| p.clone())
        .or_else(|| {
            let p = out.join("project.json");
            p.is_file().then_some(p)
        })?;
    let text = fs::read_to_string(path).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    // Не трогаем `preview` — в WE это всегда маленький jpg.
    for key in ["/file", "/general/file"] {
        if let Some(s) = json.pointer(key).and_then(|v| v.as_str()) {
            let rel = s.replace('\\', "/");
            if !is_preview_name(&rel) && files.iter().any(|(r, _)| r == &rel) {
                return Some(rel);
            }
        }
    }
    None
}

fn media_meta(path: &str) -> Option<(&'static str, &'static str)> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => Some(("video", "video/mp4")),
        "webm" => Some(("video", "video/webm")),
        "jpg" | "jpeg" => Some(("image", "image/jpeg")),
        "png" => Some(("image", "image/png")),
        "gif" => Some(("image", "image/gif")),
        "webp" => Some(("image", "image/webp")),
        _ => None,
    }
}

fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    (8..=32).contains(&b.len()) && b.iter().all(|c| c.is_ascii_alphanumeric())
}

fn new_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{nanos:x}")
}

fn clean_name(name: &str) -> String {
    let base = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(name);
    let trimmed: String = base
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    let trimmed = trimmed.trim();
    if trimmed.is_empty() {
        "Обои".into()
    } else {
        trimmed.into()
    }
}

fn decode_b64(data: &str) -> Result<Vec<u8>> {
    // Без отдельного crate: стандартный base64 alphabet.
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = data
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 != 0 {
        bail!("битый base64");
    }
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks_exact(4) {
        let (a, b, c, d) = (chunk[0], chunk[1], chunk[2], chunk[3]);
        let pad = (c == b'=') as usize + (d == b'=') as usize;
        let av = val(a).ok_or_else(|| anyhow!("битый base64"))?;
        let bv = val(b).ok_or_else(|| anyhow!("битый base64"))?;
        let cv = if c == b'=' {
            0
        } else {
            val(c).ok_or_else(|| anyhow!("битый base64"))?
        };
        let dv = if d == b'=' {
            0
        } else {
            val(d).ok_or_else(|| anyhow!("битый base64"))?
        };
        let n = ((av as u32) << 18) | ((bv as u32) << 12) | ((cv as u32) << 6) | (dv as u32);
        out.push(((n >> 16) & 0xFF) as u8);
        if pad < 2 {
            out.push(((n >> 8) & 0xFF) as u8);
        }
        if pad < 1 {
            out.push((n & 0xFF) as u8);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_ids() {
        assert!(!valid_id("../x"));
        assert!(!valid_id(""));
        assert!(valid_id("abc12345"));
    }

    #[test]
    fn b64_roundtrip_like() {
        let raw = b"hello zip";
        // "aGVsbG8gemlw"
        let enc = "aGVsbG8gemlw";
        assert_eq!(decode_b64(enc).unwrap_or_default(), raw);
    }
}
