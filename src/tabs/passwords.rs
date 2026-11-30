//! Автозаполнение и предложение сохранить пароль на страницах вкладок.
//!
//! Логины/пароли в страницу передаём в base64 — иначе некоторые движки/сайты
//! обрезают строку на символе `@` в email.

use url::Url;

/// Скрипт главного фрейма: выбор аккаунта и заполнение (в т.ч. Google: email → пароль).
pub const SCRIPT: &str = r#"(() => {
  const W = window;
  const D = document;
  const quiet = (f) => { try { return f(); } catch {} };
  let offer = null;
  let pending = null;
  let choices = null;
  let picker = null;
  let dismissed = false;
  let anchorEl = null;
  const MARK = 'data-lb-pw-picker';

  const dec = (s) => quiet(() => {
    if (typeof s !== 'string' || !s) return '';
    const bin = atob(s);
    if (typeof TextDecoder === 'function') {
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }
    return bin;
  }) || '';

  const isPw = (el) => el instanceof HTMLInputElement && (
    el.type === 'password'
    || /^(current|new)-password$/i.test(el.autocomplete || '')
  );
  const isSearchy = (el) => {
    if (!(el instanceof HTMLInputElement)) return true;
    if (/^search$/i.test(el.type || '')) return true;
    const blob = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.className].join(' ');
    return /search|поиск|query|q\b/i.test(blob);
  };
  const fieldLabel = (el) => quiet(() => {
    if (el.labels && el.labels[0]) return el.labels[0].textContent || '';
    const prev = el.previousElementSibling;
    return prev ? (prev.textContent || '') : '';
  }) || '';
  const isUser = (el) => {
    if (!(el instanceof HTMLInputElement) || isPw(el) || el.type === 'hidden' || isSearchy(el)) return false;
    if (/^(email|username|tel)$/i.test(el.type || '')) return true;
    if (/^(username|email|tel|email-address)$/i.test(el.autocomplete || '')) return true;
    const blob = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('jsname')].join(' ');
    if (/user|login|email|e-?mail|phone|tel|account|identifier|username|аккаунт/i.test(blob)) return true;
    return /e-?mail|логин|login|user|account|почта|аккаунт|имя/i.test(fieldLabel(el));
  };
  const visible = (el) => {
    if (!el || !el.isConnected || el.disabled || el.readOnly) return false;
    if (el.type === 'hidden') return false;
    const st = W.getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < W.innerHeight;
  };
  const fields = () => {
    const inputs = Array.from(D.querySelectorAll('input'));
    return {
      pws: inputs.filter((el) => isPw(el) && visible(el)),
      users: inputs.filter((el) => isUser(el) && visible(el)),
    };
  };
  // Якорь: поле логина рядом с паролем — не поиск в шапке Steam.
  const loginAnchor = (preferred) => {
    if (preferred instanceof HTMLInputElement && visible(preferred) && !isSearchy(preferred) && (isUser(preferred) || isPw(preferred))) {
      return preferred;
    }
    const { users, pws } = fields();
    if (pws[0]) {
      const form = pws[0].form || pws[0].closest('form, [class*="login"], [class*="Login"], [id*="login"]') || D;
      const inForm = users.find((u) => form.contains(u));
      if (inForm) return inForm;
      const near = Array.from((form === D ? D : form).querySelectorAll('input')).find((el) =>
        el instanceof HTMLInputElement && visible(el) && !isPw(el) && !isSearchy(el)
        && /^(text|email|tel|url)$/i.test(el.type || 'text')
      );
      if (near) return near;
      return pws[0];
    }
    if (users[0]) return users[0];
    return null;
  };

  // Только native setter + input/change — без InputEvent.data (на части сайтов ломает «@»).
  const setVal = (el, v) => quiet(() => {
    const str = String(v ?? '');
    el.focus({ preventScroll: true });
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc && desc.set) {
      desc.set.call(el, str);
    } else {
      el.value = str;
    }
    el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
  });

  const fillOne = (user, pass) => {
    const { pws, users } = fields();
    let ok = false;
    const anchor = loginAnchor();
    const u = (anchor && !isPw(anchor)) ? anchor : (users[0] || null);
    if (user && u) { setVal(u, user); ok = true; }
    if (pass && pws[0]) { setVal(pws[0], pass); ok = true; }
    return ok;
  };

  const scheduleFill = () => {
    if (!pending) return;
    fillOne(pending.user, pending.pass);
    quiet(() => requestAnimationFrame(() => {
      fillOne(pending.user, pending.pass);
      requestAnimationFrame(() => fillOne(pending.user, pending.pass));
    }));
    setTimeout(() => pending && fillOne(pending.user, pending.pass), 40);
    setTimeout(() => pending && fillOne(pending.user, pending.pass), 120);
    setTimeout(() => pending && fillOne(pending.user, pending.pass), 300);
  };

  const hidePicker = (keepDismissed) => quiet(() => {
    if (picker && picker.isConnected) picker.remove();
    picker = null;
    anchorEl = null;
    if (keepDismissed) dismissed = true;
  });

  const placePicker = (box, anchor) => quiet(() => {
    const r = anchor.getBoundingClientRect();
    const w = Math.min(380, Math.max(280, r.width));
    const h = Math.min(box.offsetHeight || 220, W.innerHeight - 24);
    box.style.width = w + 'px';
    box.style.maxHeight = h + 'px';
    box.style.transform = 'none';
    let top = r.bottom + 8;
    if (top + h > W.innerHeight - 12) top = Math.max(12, r.top - h - 8);
    let left = r.left;
    if (left + w > W.innerWidth - 12) left = W.innerWidth - w - 12;
    if (left < 12) left = 12;
    box.style.top = Math.round(top) + 'px';
    box.style.left = Math.round(left) + 'px';
  });

  const initial = (label) => {
    const s = String(label || '?').trim();
    const ch = s.charAt(0);
    return ch ? ch.toUpperCase() : '?';
  };

  const showPicker = (list, preferred) => quiet(() => {
    if (!list || !list.length) return;
    const anchor = loginAnchor(preferred);
    // Без поля входа не рисуем поверх страницы (Steam: иначе цеплялись к поиску).
    if (!anchor) return;
    hidePicker(false);
    choices = list;
    dismissed = false;
    anchorEl = anchor;

    const host = quiet(() => location.hostname.replace(/^www\./, '')) || 'сайт';
    const root = D.createElement('div');
    root.setAttribute(MARK, '1');
    root.setAttribute('role', 'listbox');
    root.setAttribute('aria-label', 'Сохранённые пароли');
    root.style.cssText = [
      'position:fixed',
      'z-index:2147483646',
      'box-sizing:border-box',
      'padding:10px',
      'border-radius:16px',
      'background:rgba(22,22,24,.94)',
      'color:#f5f5f7',
      'font:13px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif',
      'backdrop-filter:blur(18px) saturate(1.2)',
      '-webkit-backdrop-filter:blur(18px) saturate(1.2)',
      'box-shadow:0 18px 50px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.1)',
      'overflow:auto',
    ].join(';');

    const head = D.createElement('div');
    head.style.cssText = 'display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:4px 6px 10px;';
    const hTitle = D.createElement('div');
    hTitle.textContent = 'Сохранённые входы';
    hTitle.style.cssText = 'font:650 13px/1.2 system-ui,-apple-system,sans-serif;color:#f5f5f7;letter-spacing:-.01em';
    const hSub = D.createElement('div');
    hSub.textContent = host;
    hSub.style.cssText = 'font:12px/1.2 system-ui,sans-serif;color:rgba(245,245,247,.45)';
    head.appendChild(hTitle);
    head.appendChild(hSub);
    root.appendChild(head);

    const listEl = D.createElement('div');
    listEl.style.cssText = 'display:flex;flex-direction:column;gap:4px;max-height:min(260px,42vh);overflow:auto;';

    list.forEach((item, i) => {
      const row = D.createElement('button');
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.style.cssText = [
        'display:flex',
        'align-items:center',
        'gap:12px',
        'width:100%',
        'box-sizing:border-box',
        'text-align:left',
        'padding:10px',
        'border:0',
        'border-radius:12px',
        'background:transparent',
        'color:#f5f5f7',
        'font:inherit',
        'cursor:pointer',
      ].join(';');

      const av = D.createElement('span');
      av.textContent = initial(item.u);
      av.style.cssText = [
        'flex:none',
        'display:grid',
        'place-items:center',
        'width:34px',
        'height:34px',
        'border-radius:10px',
        'background:linear-gradient(145deg,#3a3a3c,#2c2c2e)',
        'color:#fff',
        'font:650 13px/1 system-ui,sans-serif',
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)',
      ].join(';');

      const meta = D.createElement('span');
      meta.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;';
      const name = D.createElement('span');
      name.textContent = item.u || ('Аккаунт ' + (i + 1));
      name.style.cssText = 'display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:550 13px/1.3 system-ui,sans-serif;color:#f5f5f7';
      const hint = D.createElement('span');
      hint.textContent = item.h ? String(item.h) : 'Нажмите, чтобы подставить';
      hint.style.cssText = 'display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11.5px/1.2 system-ui,sans-serif;color:rgba(245,245,247,.45)';
      meta.appendChild(name);
      meta.appendChild(hint);

      row.appendChild(av);
      row.appendChild(meta);
      row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,.08)'; });
      row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
      row.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      row.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        pending = { user: String(item.u || ''), pass: String(item.p || '') };
        hidePicker(true);
        scheduleFill();
      });
      listEl.appendChild(row);
    });
    root.appendChild(listEl);

    const foot = D.createElement('button');
    foot.type = 'button';
    foot.textContent = 'Не сейчас';
    foot.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin-top:8px;padding:9px;border:0;border-radius:10px;background:transparent;text-align:center;color:rgba(245,245,247,.5);font:12.5px system-ui,sans-serif;cursor:pointer';
    foot.addEventListener('mouseenter', () => { foot.style.background = 'rgba(255,255,255,.05)'; });
    foot.addEventListener('mouseleave', () => { foot.style.background = 'transparent'; });
    foot.addEventListener('click', (e) => { e.preventDefault(); hidePicker(true); });
    root.appendChild(foot);

    D.documentElement.appendChild(root);
    picker = root;
    placePicker(root, anchor);
  });

  const tryFillPending = () => {
    if (pending) fillOne(pending.user, pending.pass);
  };

  quiet(() => {
    const mo = new MutationObserver(() => quiet(() => {
      tryFillPending();
      // Не открываем меню снова после «Не сейчас» — иначе Steam мигает оверлеем.
      if (picker && anchorEl && anchorEl.isConnected) placePicker(picker, anchorEl);
    }));
    mo.observe(D.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class'] });
    W.addEventListener('focusin', (e) => quiet(() => {
      tryFillPending();
      if (!choices || !choices.length) return;
      if (!(e.target instanceof HTMLInputElement)) return;
      if (isSearchy(e.target)) return;
      if (isUser(e.target) || isPw(e.target) || loginAnchor(e.target)) {
        dismissed = false;
        showPicker(choices, e.target);
      }
    }), true);
    W.addEventListener('resize', () => quiet(() => {
      if (picker && anchorEl) placePicker(picker, anchorEl);
    }), true);
    W.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && picker) hidePicker(true);
    }, true);
    D.addEventListener('click', (e) => {
      if (picker && !e.composedPath().includes(picker)) hidePicker(true);
    }, true);
  });

  const capture = (form) => quiet(() => {
    const scope = form instanceof HTMLFormElement ? form : D;
    const pws = Array.from(scope.querySelectorAll('input')).filter(isPw);
    const pw = pws.find(visible) || pws[0];
    if (!pw || !pw.value) return;
    let user = '';
    const all = Array.from(scope.querySelectorAll('input'));
    const u = all.find((el) => el !== pw && isUser(el) && el.value)
      || all.find((el) => el !== pw && el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'email') && el.value);
    if (u) user = u.value;
    offer = {
      origin: location.origin,
      username: String(user || ''),
      password: String(pw.value),
      at: Date.now(),
    };
  });
  quiet(() => {
    D.addEventListener('submit', (e) => { if (e.isTrusted) capture(e.target); }, true);
    D.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      const btn = e.composedPath().find((n) =>
        n instanceof HTMLButtonElement
        || (n instanceof HTMLInputElement && /submit|button/i.test(n.type || ''))
        || (n instanceof HTMLElement && n.getAttribute('role') === 'button'));
      if (btn) quiet(() => capture((btn.form) || D));
    }, true);
  });

  Object.defineProperty(W, '__lightBrowserPw', {
    value: (cmd, a) => quiet(() => {
      if (cmd === 'take') {
        const o = offer;
        offer = null;
        return o && o.password ? o : null;
      }
      if (cmd === 'offer') {
        const raw = Array.isArray(a) ? a : [];
        const list = raw.map((x) => ({
          u: dec(x && x.u),
          p: dec(x && x.p),
          h: dec(x && x.h),
        })).filter((x) => x.u || x.p);
        hidePicker(false);
        pending = null;
        choices = null;
        dismissed = false;
        if (!list.length) return false;
        choices = list;
        // Показать у поля входа; если формы ещё нет — ждём focusin / появление пароля.
        showPicker(list);
        setTimeout(() => { if (choices && !picker && !dismissed) showPicker(choices); }, 80);
        setTimeout(() => { if (choices && !picker && !dismissed) showPicker(choices); }, 250);
        return true;
      }
      return null;
    }),
  });
})();"#;

/// Забрать предложение сохранить (объект или null).
pub const TAKE: &str =
    "typeof window.__lightBrowserPw === 'function' ? window.__lightBrowserPw('take') : null";

/// Предложить заполнение. Всегда показывает меню выбора (даже для 1 аккаунта).
/// `u`/`p` — base64; `h` — хост сайта (для подписи в списке).
pub fn offer_script(creds: &[(String, String, String)]) -> String {
    use base64::Engine;
    let list: Vec<serde_json::Value> = creds
        .iter()
        .map(|(u, p, origin)| {
            let host = Url::parse(origin)
                .ok()
                .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
                .unwrap_or_default();
            serde_json::json!({
                "u": base64::engine::general_purpose::STANDARD.encode(u.as_bytes()),
                "p": base64::engine::general_purpose::STANDARD.encode(p.as_bytes()),
                "h": base64::engine::general_purpose::STANDARD.encode(host.as_bytes()),
            })
        })
        .collect();
    let json = serde_json::to_string(&list).unwrap_or_else(|_| "[]".into());
    format!("typeof window.__lightBrowserPw === 'function' && window.__lightBrowserPw('offer', {json})")
}

#[derive(Debug, Clone)]
pub struct Offer {
    pub origin: String,
    pub username: String,
    pub password: String,
}

pub fn parse_offer(raw: &str) -> Option<Offer> {
    let mut v: serde_json::Value = serde_json::from_str(raw.trim()).ok()?;
    if let serde_json::Value::String(s) = v {
        v = serde_json::from_str(&s).ok()?;
    }
    if v.is_null() {
        return None;
    }
    let origin = v.get("origin")?.as_str()?.to_string();
    let password = v.get("password")?.as_str()?.to_string();
    if origin.is_empty() || password.is_empty() {
        return None;
    }
    let username = v
        .get("username")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    Some(Offer {
        origin,
        username,
        password,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offer_keeps_at_sign() {
        let js = offer_script(&[("akk@gmail.com".into(), "p@ss".into(), "https://mail.example".into())]);
        assert!(js.contains("offer"));
        // В скрипте не должно быть сырого email — только base64.
        assert!(!js.contains("akk@gmail.com"));
        assert!(js.contains("offer"));
        assert!(SCRIPT.contains("atob"));
        assert!(SCRIPT.contains("Сохранённые входы"));
    }

    #[test]
    fn parse_offer_ok() {
        assert!(parse_offer(r#"{"origin":"https://x.test","username":"u","password":"p"}"#).is_some());
        assert!(parse_offer("null").is_none());
    }
}
