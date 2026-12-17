(() => {
  const STOPS = [[0, [10, 42, 79]], [25, [29, 78, 137]], [50, [74, 125, 184]], [75, [157, 188, 221]], [100, [228, 238, 247]]];
  const color = (s) => {
    s = Math.max(0, Math.min(100, s));
    for (let i = 1; i < STOPS.length; i++) {
      const [b, cb] = STOPS[i], [a, ca] = STOPS[i - 1];
      if (s <= b) { const t = (s - a) / (b - a); return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * t)).join(',')})`; }
    }
    return 'rgb(228,238,247)';
  };
  const RULES = {
    'kex-ecdh': 'ECDH / X25519 key agreement', 'kex-rsa': 'RSA encryption', 'sig-node': 'Node crypto sign / verify',
    'sig-keygen': 'Classical key generation', 'sig-webcrypto': 'WebCrypto ECDSA / RSA / Ed25519', 'sig-curves': 'Elliptic-curve library', 'sig-go-py': 'Go / Python signing', 'kex-go-py': 'Go / Python key exchange',
    'sig-rust': 'Rust signing', 'kex-rust': 'Rust key exchange', 'sig-bls': 'BLS12-381',
    'jwt-ec': 'JWT ECDSA', 'jwt-rsa': 'JWT RSA', 'jwt-eddsa': 'JWT EdDSA', 'evm-ecrecover': 'ecrecover / recovery',
    'evm-712': 'EIP-712 signing', 'evm-permit': 'Permit signatures', 'evm-sign': 'Wallet signing', 'cert-curve': 'P-256 / P-384 certificates',
  };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fieldCache = {};
  const getField = (date) => (fieldCache[date || ''] ||= fetch(`/api/field${date ? `?date=${date}` : ''}`).then((r) => r.json()));
  const pkgHref = (n) => `/p/npm/${n.split('/').map(encodeURIComponent).join('/')}`;

  function mountField(el) {
    const canvas = el.querySelector('canvas');
    const tip = el.querySelector('.field-tip');
    const ctx = canvas.getContext('2d');
    const state = { data: null, extra: null, focus: -1, painted: 0 };
    const line = document.createElement('div');
    line.className = 'field-line';
    line.hidden = true;
    el.appendChild(line);

    function maxStripes() { return innerWidth < 720 ? 200 : Infinity; }
    function items() {
      if (!state.data) return [];
      const n = Math.min(state.data.names.length, maxStripes());
      const arr = [];
      for (let i = 0; i < n; i++) arr.push({ name: state.data.names[i], score: state.data.scores[i], worst: state.data.worst[i], rank: i + 1 });
      if (state.extra) arr.splice(Math.min(state.extra.at, arr.length), 0, state.extra);
      return arr;
    }

    function draw(upto = Infinity) {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, devicePixelRatio || 1);
      if (canvas.width !== Math.round(r.width * dpr)) { canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); }
      const list = items();
      const w = canvas.width / Math.max(1, list.length);
      ctx.fillStyle = '#0A2A4F';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const lim = Math.min(list.length, upto);
      for (let i = 0; i < lim; i++) {
        const it = list[i];
        ctx.fillStyle = it.self ? '#C2410C' : color(it.score);
        const x = Math.floor(i * w);
        ctx.fillRect(x, 0, Math.max(1, Math.floor((i + 1) * w) - x), canvas.height);
      }
      const self = list.findIndex((it) => it.self);
      if (self >= 0 && self < lim) {
        const sw = Math.max(4 * dpr, w);
        ctx.fillStyle = '#C2410C';
        ctx.fillRect(Math.min(canvas.width - sw, Math.floor(self * w + w / 2 - sw / 2)), 0, sw, canvas.height);
      }
    }

    function paintIn() {
      const total = items().length;
      if (reduced) return draw();
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 900);
        draw(Math.ceil(total * k));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    function show(i, clientX) {
      const list = items();
      const it = list[i];
      if (!it) return hide();
      state.focus = i;
      const r = el.getBoundingClientRect();
      const x = ((i + 0.5) / list.length) * r.width;
      line.hidden = false;
      line.style.left = `${x}px`;
      tip.hidden = false;
      tip.innerHTML = it.self
        ? `<b>${it.name}</b>your repository · score ${it.score ?? '—'}`
        : `<b>${it.name}</b>rank ${it.rank} · score ${it.score}<br>${RULES[it.worst] || (it.worst ? it.worst : 'post-quantum only')}`;
      const tw = tip.offsetWidth;
      tip.style.left = `${Math.min(Math.max(8, x + 12), r.width - tw - 8)}px`;
      tip.style.top = '16px';
    }
    function hide() { tip.hidden = true; line.hidden = true; }
    function indexAt(clientX) {
      const r = el.getBoundingClientRect();
      return Math.floor(((clientX - r.left) / r.width) * items().length);
    }

    el.addEventListener('mousemove', (e) => show(indexAt(e.clientX)));
    el.addEventListener('mouseleave', hide);
    el.addEventListener('click', (e) => {
      const it = items()[indexAt(e.clientX)];
      if (it) location.href = it.self ? it.href : pkgHref(it.name);
    });
    el.addEventListener('keydown', (e) => {
      const n = items().length;
      if (!n) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const d = e.key === 'ArrowRight' ? 1 : -1;
        show(Math.max(0, Math.min(n - 1, (state.focus < 0 ? 0 : state.focus + d * (e.shiftKey ? 10 : 1)))));
      } else if (e.key === 'Enter' && state.focus >= 0) {
        const it = items()[state.focus];
        location.href = it.self ? it.href : pkgHref(it.name);
      } else if (e.key === 'Escape') hide();
    });
    el.addEventListener('blur', hide);
    addEventListener('resize', () => draw());

    getField(el.dataset.date).then((d) => { state.data = d; paintIn(); });

    return {
      setDate(date) { getField(date).then((d) => { state.data = d; draw(); }); },
      insert(entry) {
        if (!state.data) return;
        const at = state.data.scores.filter((s) => s < (entry.score ?? 100)).length;
        const pos = Math.round((at / state.data.scores.length) * Math.min(state.data.names.length, maxStripes()));
        state.extra = { ...entry, self: true, at: pos };
        draw();
        show(pos);
        return { below: at, total: state.data.scores.length };
      },
    };
  }

  const fields = [...document.querySelectorAll('[data-field]')].map((el) => ({ el, api: mountField(el) }));

  // Day scrubber
  const scrub = document.querySelector('[data-scrub] input');
  if (scrub && fields[0]) {
    const dates = (scrub.dataset.dates || '').split(',').filter(Boolean);
    const out = scrub.parentElement.querySelector('output');
    scrub.addEventListener('input', () => {
      const d = dates[Number(scrub.value)];
      if (!d) return;
      out.textContent = new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      fields[0].api.setDate(Number(scrub.value) === dates.length - 1 ? '' : d);
    });
  }

  // Hero scan: scan in place, then drop the repo's stripe into the field at its rank
  const hero = document.querySelector('[data-hero-scan]');
  if (hero && fields[0]) {
    const result = document.querySelector('.hero-result');
    hero.addEventListener('submit', async (e) => {
      e.preventDefault();
      const repo = hero.repo.value.trim();
      const btn = hero.querySelector('button');
      btn.disabled = true;
      btn.textContent = 'Scanning';
      result.hidden = false;
      result.textContent = 'Reading the repository…';
      try {
        const r = await fetch('/api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Scan failed');
        const res = j.result;
        if (res.score === null) {
          result.innerHTML = `No signing or key-exchange code in <b>${res.target}</b>. <a href="/scan/${j.id}">Open the report</a>`;
        } else {
          const pos = fields[0].api.insert({ name: res.target, score: res.score, href: `/scan/${j.id}` });
          const pct = pos ? Math.round((pos.below / pos.total) * 100) : null;
          result.innerHTML = `<b>${res.target}</b> scores ${res.score}${pct !== null ? `, ahead of ${pct}% of indexed packages` : ''}. Its stripe is marked in the field. <a href="/scan/${j.id}">Open the report</a>`;
        }
      } catch (err) {
        result.textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Scan';
      }
    });
  }

  // Scan page: keep the plain POST, show progress
  document.querySelectorAll('[data-scan-form], [data-lock-form]').forEach((f) =>
    f.addEventListener('submit', () => {
      const b = f.querySelector('button');
      b.textContent = f.matches('[data-lock-form]') ? 'Checking' : 'Scanning';
      b.disabled = true;
    })
  );
  const file = document.querySelector('.file input');
  if (file) file.addEventListener('change', () => { file.nextElementSibling.textContent = file.files[0]?.name || 'Choose file'; });

  // Slim bar after 600px
  const slim = document.querySelector('.slim');
  const title = document.querySelector('main')?.dataset.title;
  if (slim) {
    slim.querySelector('.slim-title').textContent = title || '';
    let on = false;
    addEventListener('scroll', () => {
      const next = scrollY > 600;
      if (next !== on) { on = next; slim.classList.toggle('on', on); }
    }, { passive: true });
  }

  // Menu sheet
  const menuBtn = document.querySelector('.menu-btn');
  const sheet = document.getElementById('sheet');
  if (menuBtn && sheet) {
    menuBtn.addEventListener('click', () => {
      const open = sheet.hidden;
      sheet.hidden = !open;
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.textContent = open ? 'Close' : 'Menu';
      menuBtn.style.position = open ? 'relative' : '';
      menuBtn.style.zIndex = open ? '41' : '';
    });
  }

  // Copy
  document.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1400); } catch {}
    })
  );

  // Fix code tabs
  document.querySelectorAll('.fixcode').forEach((box) => {
    const tabs = [...box.querySelectorAll('[role="tab"]')];
    const blocks = [...box.querySelectorAll('pre[data-lang]')];
    tabs.forEach((t) =>
      t.addEventListener('click', () => {
        tabs.forEach((x) => x.setAttribute('aria-selected', String(x === t)));
        blocks.forEach((p) => (p.hidden = p.dataset.lang !== t.dataset.lang));
      })
    );
    const copy = box.querySelector('.fix-copy');
    copy?.addEventListener('click', async () => {
      const shown = blocks.find((p) => !p.hidden);
      try { await navigator.clipboard.writeText(shown.textContent); copy.textContent = 'Copied'; setTimeout(() => (copy.textContent = 'Copy'), 1400); } catch {}
    });
  });
})();
