//! Распакованные расширения Chromium для WebView2 / WebKitGTK.
//!
//! Папка профиля `extensions/`: каждая подпапка с `manifest.json` — одно расширение.
//! Включение (`extensions_enabled`) задаётся при создании окружения WebView2 —
//! смена настройки требует перезапуска Light Browser.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};

use serde::Serialize;

use crate::storage::Paths;

static ENABLED: AtomicBool = AtomicBool::new(false);
static DIR: OnceLock<PathBuf> = OnceLock::new();

/// Запоминает папку и флаг до создания первого webview.
pub fn init(paths: &Paths, enabled: bool) {
    let dir = paths.root.join("extensions");
    let _ = fs::create_dir_all(&dir);
    let _ = DIR.set(dir);
    ENABLED.store(enabled, Ordering::Relaxed);
}

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub fn dir() -> Option<&'static Path> {
    DIR.get().map(PathBuf::as_path)
}

/// Список распакованных расширений в папке профиля.
pub fn list() -> Vec<ExtInfo> {
    let Some(root) = dir() else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let manifest = path.join("manifest.json");
        if !manifest.is_file() {
            continue;
        }
        let (name, version) = read_manifest(&manifest).unwrap_or_else(|| {
            (
                entry.file_name().to_string_lossy().into_owned(),
                String::new(),
            )
        });
        out.push(ExtInfo {
            id: entry.file_name().to_string_lossy().into_owned(),
            name,
            version,
            path: path.display().to_string(),
        });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

fn read_manifest(path: &Path) -> Option<(String, String)> {
    let text = fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let name = v
        .get("name")
        .and_then(|n| n.as_str())
        .unwrap_or("Расширение")
        .to_string();
    // Имя иногда `__MSG_extName__` — показываем как есть; без локалей Chrome.
    let version = v
        .get("version")
        .and_then(|n| n.as_str())
        .unwrap_or("")
        .to_string();
    Some((name, version))
}

#[derive(Debug, Clone, Serialize)]
pub struct ExtInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub path: String,
}

/// Открыть папку расширений в проводнике / файловом менеджере.
pub fn open_folder() -> anyhow::Result<()> {
    let Some(dir) = dir() else {
        anyhow::bail!("папка расширений ещё не готова");
    };
    fs::create_dir_all(dir)?;
    open_path(dir)
}

#[cfg(windows)]
fn open_path(path: &Path) -> anyhow::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("explorer.exe")
        .arg(path)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn open_path(path: &Path) -> anyhow::Result<()> {
    std::process::Command::new("xdg-open").arg(path).spawn()?;
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn open_path(_path: &Path) -> anyhow::Result<()> {
    anyhow::bail!("открытие папки на этой системе не поддержано");
}
