// Reads which key-exchange group a TLS server picks, from one ClientHello and the ServerHello it answers with.
// No handshake is completed and no secret is derived: the key shares are well-formed random values.
// `open(host)` returns { readable, writable } web streams for a TCP connection to host:443.

export const GROUPS = {
  0x11ec: 'X25519MLKEM768',
  0x11eb: 'SecP256r1MLKEM768',
  0x11ed: 'SecP384r1MLKEM1024',
  0x001d: 'X25519',
  0x0017: 'P-256',
  0x0018: 'P-384',
  0x0019: 'P-521',
  0x001e: 'X448',
};
export const PQ_GROUPS = new Set([0x11ec, 0x11eb, 0x11ed]);

const HRR_RANDOM = 'cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c';
const ALERTS = { 40: 'handshake_failure', 47: 'illegal_parameter', 70: 'protocol_version', 71: 'insufficient_security', 80: 'internal_error', 112: 'unrecognized_name' };

const u16 = (n) => [(n >> 8) & 255, n & 255];
const u24 = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const vec16 = (bytes) => [...u16(bytes.length), ...bytes];
const ext = (type, body) => [...u16(type), ...vec16(body)];
const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))];

// ML-KEM-768 encapsulation key: 768 coefficients below q = 3329, 12 bits each, then a 32-byte seed.
function mlkemKey() {
  const out = [];
  const c = new Uint16Array(768);
  crypto.getRandomValues(c);
  for (let i = 0; i < 768; i += 2) {
    const a = c[i] % 3329, b = c[i + 1] % 3329;
    out.push(a & 255, (a >> 8) | ((b & 15) << 4), b >> 4);
  }
  return [...out, ...rand(32)];
}

// A real X25519 public key: strict servers reject random values that are not on the curve.
async function x25519Key() {
  const kp = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  return [...new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))];
}

const share = async (group) => {
  const key = group === 0x11ec ? [...mlkemKey(), ...(await x25519Key())] : await x25519Key();
  return [...u16(group), ...vec16(key)];
};

export async function clientHello(host, groups) {
  const name = [...new TextEncoder().encode(host)];
  const shares = (await Promise.all(groups.filter((g) => g === 0x11ec || g === 0x001d).map(share))).flat();
  const exts = [
    ...ext(0x0000, vec16([0, ...vec16(name)])),
    ...ext(0x000a, vec16(groups.flatMap(u16))),
    ...ext(0x000b, [1, 0]),
    ...ext(0x000d, vec16([0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601, 0x0807].flatMap(u16))),
    ...ext(0x0010, vec16([8, ...new TextEncoder().encode('http/1.1')])),
    ...ext(0x0017, []),
    ...ext(0xff01, [0]),
    ...ext(0x002b, [4, ...u16(0x0304), ...u16(0x0303)]),
    ...ext(0x002d, [1, 1]),
    ...ext(0x0033, vec16(shares)),
  ];
  const suites = [0x1301, 0x1302, 0x1303, 0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8].flatMap(u16);
  const body = [...u16(0x0303), ...rand(32), 32, ...rand(32), ...vec16(suites), 1, 0, ...vec16(exts)];
  const hs = [1, ...u24(body.length), ...body];
  return new Uint8Array([0x16, 3, 1, ...u16(hs.length), ...hs]);
}

function parseServerHello(b) {
  let p = 4 + 2;
  const random = [...b.subarray(p, p + 32)].map((x) => x.toString(16).padStart(2, '0')).join('');
  p += 32;
  p += 1 + b[p];
  const suite = (b[p] << 8) | b[p + 1];
  p += 3;
  const end = p + 2 + ((b[p] << 8) | b[p + 1]);
  p += 2;
  const out = { hrr: random === HRR_RANDOM, suite, version: 'TLS 1.2', group: null };
  while (p + 4 <= end) {
    const type = (b[p] << 8) | b[p + 1];
    const len = (b[p + 2] << 8) | b[p + 3];
    const d = b.subarray(p + 4, p + 4 + len);
    if (type === 0x002b && len === 2 && d[0] === 3 && d[1] === 4) out.version = 'TLS 1.3';
    if (type === 0x0033 && len >= 2) out.group = (d[0] << 8) | d[1];
    p += 4 + len;
  }
  return out;
}

/** One ClientHello offering `groups`; resolves to { version, group, hrr } or { alert }. */
export async function hello(open, host, groups, { timeout = 6000 } = {}) {
  const sock = await open(host);
  const writer = sock.writable.getWriter();
  const reader = sock.readable.getReader();
  const timer = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeout));
  const run = async () => {
    await writer.write(await clientHello(host, groups));
    let buf = new Uint8Array(0);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('connection closed');
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
      if (buf.length < 5) continue;
      const len = (buf[3] << 8) | buf[4];
      if (buf[0] === 0x15 && buf.length >= 7) return { alert: ALERTS[buf[6]] || `alert ${buf[6]}` };
      if (buf[0] !== 0x16) throw new Error('not a TLS server');
      if (buf.length < 5 + Math.min(len, 4)) continue;
      const hs = buf.subarray(5);
      if (hs[0] !== 2) throw new Error('unexpected handshake message');
      const hlen = (hs[1] << 16) | (hs[2] << 8) | hs[3];
      if (hs.length >= 4 + hlen) return parseServerHello(hs);
    }
  };
  try {
    return await Promise.race([run(), timer]);
  } finally {
    reader.releaseLock?.();
    writer.releaseLock?.();
    try { await sock.close?.(); } catch {}
  }
}

const name = (g) => GROUPS[g] || (g === null ? null : `0x${g.toString(16).padStart(4, '0')}`);

/**
 * Two probes: what a current browser gets (hybrid and classical offered), and whether the server
 * accepts the hybrid group when it is the only one offered.
 */
export async function probeHost(open, host) {
  const t = Date.now();
  const browser = await hello(open, host, [0x11ec, 0x001d, 0x0017, 0x0018]);
  const only = browser.group === 0x11ec ? browser : await hello(open, host, [0x11ec]).catch((e) => ({ error: e.message }));
  const preferred = browser.alert ? null : name(browser.group);
  const pqAccepted = !only.alert && !only.error && only.group === 0x11ec;
  const verdict = browser.group === 0x11ec ? 'hybrid' : pqAccepted ? 'supported' : browser.alert ? 'failed' : 'classical';
  return { host, verdict, version: browser.version || null, preferred, pqAccepted, alert: browser.alert || null, ms: Date.now() - t };
}
