//! Сколько физической памяти осталось у системы и сколько держит сам браузер.
//!
//! Когда памяти мало, Windows начинает сжимать и выгружать страницы на диск,
//! и тормозит всё подряд — даже видео в активной вкладке. В такой момент
//! фоновые вкладки лучше усыпить сразу, не дожидаясь обычного таймера.

use serde::Serialize;

const GB: u64 = 1024 * 1024 * 1024;

/// Памяти не хватает: свободно меньше 15% (порог не ниже 1 ГБ и не выше 3 ГБ).
pub fn is_low() -> bool {
    physical().is_some_and(|(available, total)| available < threshold(total))
}

fn threshold(total: u64) -> u64 {
    (total * 15 / 100).clamp(GB, 3 * GB)
}

/// Оценка памяти браузера и вкладок для настроек.
#[derive(Debug, Clone, Serialize)]
pub struct Stats {
    /// Сумма *личной* памяти процессов браузера (ближе к колонке «Память» в диспетчере).
    pub total_bytes: u64,
    pub tabs: Vec<TabMem>,
    pub system_avail: u64,
    pub system_total: u64,
    /// Доли вкладок — оценка (JS heap + остаток), не точный счётчик ОС.
    pub estimate: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct TabMem {
    pub id: u64,
    pub title: String,
    pub url: String,
    pub bytes: u64,
}

/// Сводка: дерево процессов браузера + оценка по вкладкам.
pub fn stats(tabs: &[(u64, String, String, Option<u64>)]) -> Stats {
    let (system_avail, system_total) = physical().unwrap_or((0, 0));
    let total_bytes = process_tree_bytes().unwrap_or(0);
    let heap_sum: u64 = tabs.iter().filter_map(|t| t.3).sum();
    let residual = total_bytes.saturating_sub(heap_sum);
    let live = tabs.iter().filter(|t| t.3.is_some() || !t.2.starts_with("lightbrowser://")).count().max(1) as u64;
    let share = residual / live;
    let mut list = Vec::with_capacity(tabs.len());
    for (id, title, url, heap) in tabs {
        let bytes = match heap {
            Some(h) => h.saturating_add(share),
            None if url.starts_with("lightbrowser://") => 0,
            None => share,
        };
        list.push(TabMem {
            id: *id,
            title: title.clone(),
            url: url.clone(),
            bytes,
        });
    }
    Stats {
        total_bytes,
        tabs: list,
        system_avail,
        system_total,
        estimate: true,
    }
}

/// Рабочий набор текущего процесса и потомков (байты).
pub fn process_tree_bytes() -> Option<u64> {
    #[cfg(windows)]
    {
        tree_working_set()
    }
    #[cfg(target_os = "linux")]
    {
        linux_tree_rss()
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        None
    }
}

/// Доступная и общая физическая память в байтах.
#[cfg(windows)]
fn physical() -> Option<(u64, u64)> {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
    }

    let mut status = MemoryStatusEx {
        length: size_of::<MemoryStatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };
    // SAFETY: структура совпадает с MEMORYSTATUSEX, размер записан в `length`.
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) } != 0;
    (ok && status.total_phys > 0).then_some((status.avail_phys, status.total_phys))
}

#[cfg(windows)]
fn tree_working_set() -> Option<u64> {
    use std::collections::{HashMap, HashSet, VecDeque};
    use windows::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
    };

    let self_pid = std::process::id();
    // SAFETY: снимок процессов ОС; хэндл закрываем сами.
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }.ok()?;
    if snap.is_invalid() || snap == INVALID_HANDLE_VALUE {
        return None;
    }
    let mut entry = PROCESSENTRY32W::default();
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    // SAFETY: snap валиден, entry.dwSize задан.
    let mut ok = unsafe { Process32FirstW(snap, &mut entry) }.is_ok();
    while ok {
        children
            .entry(entry.th32ParentProcessID)
            .or_default()
            .push(entry.th32ProcessID);
        ok = unsafe { Process32NextW(snap, &mut entry) }.is_ok();
    }
    let _ = unsafe { CloseHandle(snap) };

    let mut queue = VecDeque::from([self_pid]);
    let mut seen = HashSet::from([self_pid]);
    while let Some(pid) = queue.pop_front() {
        if let Some(kids) = children.get(&pid) {
            for &kid in kids {
                if seen.insert(kid) {
                    queue.push_back(kid);
                }
            }
        }
    }

    let mut total = 0u64;
    for pid in seen {
        if let Some(ws) = working_set(pid) {
            total = total.saturating_add(ws);
        }
    }
    Some(total)
}

#[cfg(windows)]
fn working_set(pid: u32) -> Option<u64> {
    use windows::Win32::{
        Foundation::CloseHandle,
        System::{
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
            Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        },
    };
    // SAFETY: запрос только сведений о памяти; хэндл закрываем.
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    counters.cb = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    // SAFETY: counters.cb задан, handle валиден.
    let ok = unsafe { GetProcessMemoryInfo(handle, &mut counters, counters.cb) }.is_ok();
    let _ = unsafe { CloseHandle(handle) };
    // PagefileUsage ≈ личная/commit память (колонка «Память» в диспетчере).
    // WorkingSetSize включает общие DLL WebView2 и раздувает сумму в разы.
    ok.then_some(counters.PagefileUsage as u64)
}

#[cfg(target_os = "linux")]
fn physical() -> Option<(u64, u64)> {
    parse_meminfo(&std::fs::read_to_string("/proc/meminfo").ok()?)
}

#[cfg(target_os = "linux")]
fn linux_tree_rss() -> Option<u64> {
    let self_pid = std::process::id();
    let mut total = 0u64;
    let mut stack = vec![self_pid];
    let mut seen = std::collections::HashSet::from([self_pid]);
    while let Some(pid) = stack.pop() {
        if let Some(rss) = linux_rss(pid) {
            total = total.saturating_add(rss);
        }
        if let Ok(children) = std::fs::read_to_string(format!("/proc/{pid}/task/{pid}/children")) {
            for part in children.split_whitespace() {
                if let Ok(child) = part.parse::<u32>()
                    && seen.insert(child)
                {
                    stack.push(child);
                }
            }
        }
    }
    Some(total)
}

#[cfg(target_os = "linux")]
fn linux_rss(pid: u32) -> Option<u64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("VmRSS:") {
            let kib: u64 = rest.split_whitespace().next()?.parse().ok()?;
            return Some(kib * 1024);
        }
    }
    None
}

#[cfg(not(any(windows, target_os = "linux")))]
fn physical() -> Option<(u64, u64)> {
    None
}

/// `MemAvailable` и `MemTotal` из `/proc/meminfo` (там они в КиБ).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_meminfo(text: &str) -> Option<(u64, u64)> {
    let field = |name: &str| -> Option<u64> {
        let line = text.lines().find(|l| l.starts_with(name))?;
        let kib: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
        Some(kib * 1024)
    };
    let total = field("MemTotal:").filter(|&t| t > 0)?;
    Some((field("MemAvailable:")?, total))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn threshold_is_fifteen_percent_within_bounds() {
        assert_eq!(threshold(4 * GB), GB);
        assert_eq!(threshold(16 * GB), 16 * GB * 15 / 100);
        assert_eq!(threshold(64 * GB), 3 * GB);
    }

    #[test]
    fn meminfo_parsing() {
        let text = "MemTotal:       16303456 kB\nMemFree:          812344 kB\n\
                    MemAvailable:    2516780 kB\nBuffers:          123 kB\n";
        assert_eq!(
            parse_meminfo(text),
            Some((2_516_780 * 1024, 16_303_456 * 1024))
        );
        assert_eq!(parse_meminfo("MemTotal: 100 kB\n"), None);
        assert_eq!(parse_meminfo("garbage"), None);
    }

    #[test]
    fn reads_this_machine() {
        if cfg!(any(windows, target_os = "linux")) {
            let (available, total) = physical().unwrap_or_default();
            assert!(total > 0 && available <= total);
            let _ = process_tree_bytes();
        }
    }
}
