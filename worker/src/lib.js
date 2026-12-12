const STOPS = [
  [0, [0x0a, 0x2a, 0x4f]],
  [25, [0x1d, 0x4e, 0x89]],
  [50, [0x4a, 0x7d, 0xb8]],
  [75, [0x9d, 0xbc, 0xdd]],
  [100, [0xe4, 0xee, 0xf7]],
];

export function scoreColor(score) {
  const s = Math.max(0, Math.min(100, Number(score) || 0));
  for (let i = 1; i < STOPS.length; i++) {
    const [b, cb] = STOPS[i];
    const [a, ca] = STOPS[i - 1];
    if (s <= b) {
      const t = (s - a) / (b - a);
      const c = ca.map((v, k) => Math.round(v + (cb[k] - v) * t));
      return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return '#e4eef7';
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');

export function fmtCompact(n) {
  n = Number(n || 0);
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
}

export function fmtDate(iso) {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export const pkgPath = (name) => `/p/npm/${name.split('/').map(encodeURIComponent).join('/')}`;

export function plateNo(rank) {
  return `Pl. ${String(rank).padStart(4, '0')}`;
}

export function html(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60', ...headers },
  });
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', ...headers },
  });
}

/** Inline SVG strip: one stripe per value, used for small figures that must print and scale. */
export function stripSvg(values, { height = 40, gap = 0, label = '' } = {}) {
  const n = values.length || 1;
  const w = 1000 / n;
  const rects = values
    .map((v, i) => {
      const color = typeof v === 'string' ? v : scoreColor(v);
      return `<rect x="${(i * w).toFixed(2)}" y="0" width="${Math.max(0.5, w - gap).toFixed(2)}" height="${height}" fill="${color}"/>`;
    })
    .join('');
  return `<svg class="strip" viewBox="0 0 1000 ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${rects}</svg>`;
}
