(() => {
  const toggle = document.querySelector('[data-mobile-toggle]');
  const menu = document.querySelector('[data-mobile-menu]');
  if (toggle && menu) {
    toggle.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  document.querySelectorAll('.lang-switch a[data-lang]').forEach((link) => {
    link.addEventListener('click', () => {
      const value = link.dataset.lang;
      if (value !== 'zh' && value !== 'en') return;
      document.cookie = `uu_lang=${value}; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`;
      try {
        sessionStorage.setItem('uu_geo_lang', value);
      } catch {}
    });
  });

  document.querySelectorAll('[data-billing]').forEach((group) => {
    const buttons = group.querySelectorAll('button[data-period]');
    const priceEls = document.querySelectorAll('[data-price-monthly]');
    const billedEls = document.querySelectorAll('[data-billed]');
    const periodEls = document.querySelectorAll('[data-period-label]');

    const apply = (period) => {
      buttons.forEach((b) => b.classList.toggle('active', b.dataset.period === period));
      priceEls.forEach((el) => {
        el.textContent = period === 'yearly' ? el.dataset.priceYearly : el.dataset.priceMonthly;
      });
      billedEls.forEach((el) => {
        el.textContent = period === 'yearly' ? el.dataset.billedYearly : el.dataset.billedMonthly;
      });
      periodEls.forEach((el) => {
        el.textContent = period === 'yearly' ? el.dataset.periodYearly : el.dataset.periodMonthly;
      });
    };

    buttons.forEach((button) => {
      button.addEventListener('click', () => apply(button.dataset.period));
    });
  });

  document.querySelectorAll('.codeblock').forEach((block) => {
    const button = block.querySelector('.copy-btn');
    const code = block.querySelector('pre code') || block.querySelector('pre');
    if (!button || !code) return;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = button.dataset.copied || 'Copied';
        setTimeout(() => {
          button.textContent = button.dataset.copy || 'Copy';
        }, 1600);
      } catch {
        button.textContent = 'Copy failed';
      }
    });
  });

  const apiFilter = document.querySelector('[data-api-filter]');
  if (apiFilter) {
    apiFilter.addEventListener('input', () => {
      const query = apiFilter.value.trim().toLowerCase();
      document.querySelectorAll('[data-api]').forEach((node) => {
        node.style.display = !query || node.dataset.api.includes(query) ? '' : 'none';
      });
    });
  }

  const statusPage = document.querySelector('[data-status-page]');
  if (statusPage) {
    const endpoint = statusPage.dataset.statusEndpoint || '/status/health';
    const stateEl = statusPage.querySelector('[data-status-state]');
    const updatedEl = statusPage.querySelector('[data-status-updated]');
    const versionEl = statusPage.querySelector('[data-status-version]');
    const apiEl = statusPage.querySelector('[data-status-check="api"]');
    const dbEl = statusPage.querySelector('[data-status-check="database"]');
    const labels = {
      ok: statusPage.dataset.labelOk || 'Operational',
      degraded: statusPage.dataset.labelDegraded || 'Degraded',
      unknown: statusPage.dataset.labelUnknown || 'Unavailable',
      checking: statusPage.dataset.labelChecking || 'Checking…',
      updated: statusPage.dataset.labelUpdated || 'Updated',
    };
    const setCheck = (el, text, ok) => {
      if (!el) return;
      el.textContent = text;
      el.classList.toggle('ok', ok === true);
      el.classList.toggle('bad', ok === false);
    };
    const apply = (state, apiOk, dbOk, version) => {
      statusPage.classList.remove('ok', 'degraded', 'unknown');
      statusPage.classList.add(state);
      if (stateEl) {
        stateEl.textContent =
          state === 'ok' ? labels.ok : state === 'degraded' ? labels.degraded : labels.unknown;
      }
      setCheck(apiEl, apiOk === null ? labels.unknown : apiOk ? labels.ok : labels.degraded, apiOk);
      setCheck(dbEl, dbOk === null ? labels.unknown : dbOk ? labels.ok : labels.degraded, dbOk);
      if (versionEl && version) versionEl.textContent = version;
      if (updatedEl) {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        updatedEl.textContent = `${labels.updated} ${time}`;
      }
    };
    const load = () => {
      if (stateEl) stateEl.textContent = labels.checking;
      fetch(endpoint, { cache: 'no-store', credentials: 'omit' })
        .then((res) => res.json())
        .then((data) => {
          const dbOk = !!(data && data.checks && data.checks.database === 'ok');
          const healthy = !!(data && data.status === 'ok') && dbOk;
          apply(healthy ? 'ok' : 'degraded', true, dbOk, data && data.version);
        })
        .catch(() => apply('unknown', null, null, null));
    };
    load();
    setInterval(load, 60000);
  }

  const form = document.querySelector('[data-contact-form]');
  if (form) {
    const planParam = new URLSearchParams(window.location.search).get('plan');
    if (planParam) {
      const select = form.querySelector('select[name="plan"]');
      if (select) select.value = planParam;
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const email = String(data.get('email') || '').trim();
      const name = String(data.get('name') || '').trim();
      const company = String(data.get('company') || '').trim();
      const plan = String(data.get('plan') || '').trim();
      const message = String(data.get('message') || '').trim();
      const subject = encodeURIComponent(`[UnionUser] ${plan || 'Demo'} · ${company || name || email}`);
      const body = encodeURIComponent(
        `Name: ${name}\nEmail: ${email}\nCompany: ${company}\nPlan: ${plan}\n\n${message}`,
      );
      const target = form.dataset.mailto || 'sales@unionuser.com';
      window.location.href = `mailto:${target}?subject=${subject}&body=${body}`;
      const note = form.querySelector('[data-form-note]');
      if (note) note.textContent = note.dataset.sentText || note.textContent;
    });
  }
})();
