//! Простой блокировщик рекламы и трекеров по списку доменов (в духе EasyList).
//!
//! На Windows режет запросы в `WebResourceRequested`. Включение — настройка `adblock`.

use std::sync::atomic::{AtomicBool, Ordering};

/// Включено ли (настройка `adblock`). Обработчик живёт в webview и про настройки не знает.
static ENABLED: AtomicBool = AtomicBool::new(true);

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

/// Хост из адреса запроса совпадает с блоклистом (или его поддомен).
pub fn blocked(url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(url) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    DOMAINS.iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// Ставит фильтр запросов. Безопасно рядом с `tracking::install`: свой обработчик.
#[cfg(windows)]
pub fn install(webview: &wry::WebView) {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        WebResourceRequestedEventHandler, take_pwstr,
    };
    use windows_core::{PWSTR, w};
    use wry::WebViewExtWindows;

    let core = webview.webview();
    let env = webview.environment();
    // SAFETY: ядро живёт столько же, сколько webview.
    if unsafe {
        core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)
    }
    .is_err()
    {
        return;
    }
    let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
        if !enabled() {
            return Ok(());
        }
        let Some(args) = args else {
            return Ok(());
        };
        let mut uri = PWSTR::null();
        let request = unsafe { args.Request()? };
        unsafe { request.Uri(&mut uri)? };
        let uri = take_pwstr(uri);
        if blocked(&uri) {
            // Пустой ответ вместо рекламы: у WebResourceRequested нет Cancel.
            unsafe {
                let response =
                    env.CreateWebResourceResponse(None, 204, w!("No Content"), w!(""))?;
                args.SetResponse(&response)?;
            }
        }
        Ok(())
    }));
    let mut token = 0i64;
    let _ = unsafe { core.add_WebResourceRequested(&handler, &mut token) };
}

#[cfg(not(windows))]
pub fn install(_webview: &wry::WebView) {}

/// Урезанный набор доменов из публичных списков (EasyList / EasyPrivacy / ad hosts).
const DOMAINS: &[&str] = &[
    "2mdn.net",
    "ad.doubleclick.net",
    "adform.net",
    "adfox.ru",
    "adhigh.net",
    "adition.com",
    "admob.com",
    "adnxs.com",
    "adobedtm.com",
    "adriver.ru",
    "ads.linkedin.com",
    "ads.yahoo.com",
    "adservice.google.com",
    "adservice.google.ru",
    "adtarget.com.tr",
    "advertising.com",
    "adzerk.net",
    "amazon-adsystem.com",
    "amplitude.com",
    "analytics.google.com",
    "analytics.twitter.com",
    "aniview.com",
    "app-measurement.com",
    "appsflyer.com",
    "aps.amazon.com",
    "bat.bing.com",
    "bidswitch.net",
    "branch.io",
    "casalemedia.com",
    "chartbeat.com",
    "clicktale.net",
    "connect.facebook.net",
    "contextweb.com",
    "creativecdn.com",
    "criteo.com",
    "criteo.net",
    "cxense.com",
    "doubleclick.net",
    "exelator.com",
    "flashtalking.com",
    "fullstory.com",
    "gemius.pl",
    "google-analytics.com",
    "googleadservices.com",
    "googlesyndication.com",
    "googletagmanager.com",
    "googletagservices.com",
    "hotjar.com",
    "imrworldwide.com",
    "innovid.com",
    "krxd.net",
    "lijit.com",
    "live.rezonans.ru",
    "mathtag.com",
    "media.net",
    "mediago.io",
    "mgid.com",
    "mixpanel.com",
    "moatads.com",
    "mouseflow.com",
    "mookie1.com",
    "nr-data.net",
    "omtrdc.net",
    "openx.net",
    "outbrain.com",
    "pagead2.googlesyndication.com",
    "parsely.com",
    "partner.googleadservices.com",
    "pixel.wp.com",
    "pubmatic.com",
    "quantserve.com",
    "rfihub.com",
    "rlcdn.com",
    "rubiconproject.com",
    "scorecardresearch.com",
    "segment.com",
    "segment.io",
    "serving-sys.com",
    "sharethrough.com",
    "sizmek.com",
    "smartadserver.com",
    "snapads.com",
    "statcounter.com",
    "stats.g.doubleclick.net",
    "taboola.com",
    "tapad.com",
    "teads.tv",
    "trafficjunky.net",
    "tremorhub.com",
    "triplelift.com",
    "tns-counter.ru",
    "top-fwz1.mail.ru",
    "tr.outbrain.com",
    "turn.com",
    "w55c.net",
    "yadro.ru",
    "yieldmo.com",
    "yandexadexchange.net",
    "yandexmetrica.com",
    "mc.yandex.ru",
    "mc.yandex.com",
    "advertising.yandex.ru",
    "an.yandex.ru",
    "bs.yandex.ru",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_known_hosts() {
        assert!(blocked("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"));
        assert!(blocked("https://www.google-analytics.com/analytics.js"));
        assert!(blocked("https://mc.yandex.ru/watch/1"));
        assert!(!blocked("https://www.google.com/search?q=ads"));
        assert!(!blocked("https://example.com/"));
    }
}
