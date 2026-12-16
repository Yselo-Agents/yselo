// Reads the key-exchange methods an SSH server offers. The server sends its KEXINIT in clear text right
// after the version banners, so one read answers the question; nothing is negotiated or authenticated.
// `open(host, port)` returns { readable, writable } web streams for a TCP connection.

export const PQ_KEX = {
  'mlkem768x25519-sha256': 'ML-KEM-768 + X25519',
  'mlkem768nistp256-sha256': 'ML-KEM-768 + P-256',
  'mlkem1024nistp384-sha384': 'ML-KEM-1024 + P-384',
  'sntrup761x25519-sha512': 'NTRU Prime + X25519',
  'sntrup761x25519-sha512@openssh.com': 'NTRU Prime + X25519',
};

// Preference order of the OpenSSH 10 client; the first one the server also offers is what that client gets.
const CLIENT_ORDER = [
  'mlkem768x25519-sha256',
  'sntrup761x25519-sha512',
  'sntrup761x25519-sha512@openssh.com',
  'curve25519-sha256',
  'curve25519-sha256@libssh.org',
  'ecdh-sha2-nistp256',
  'ecdh-sha2-nistp384',
  'ecdh-sha2-nistp521',
  'diffie-hellman-group-exchange-sha256',
  'diffie-hellman-group16-sha512',
  'diffie-hellman-group18-sha512',
  'diffie-hellman-group14-sha256',
];

const BANNER = new TextEncoder().encode('SSH-2.0-YseloProbe_1.0\r\n');

function nameLists(payload) {
  let p = 1 + 16;
  const lists = [];
  for (let i = 0; i < 10; i++) {
    const len = ((payload[p] << 24) >>> 0) + (payload[p + 1] << 16) + (payload[p + 2] << 8) + payload[p + 3];
    p += 4;
    lists.push(new TextDecoder().decode(payload.subarray(p, p + len)).split(',').filter(Boolean));
    p += len;
  }
  return lists;
}

export async function probeSsh(open, host, port = 22, { timeout = 6000 } = {}) {
  const t = Date.now();
  const sock = await open(host, port);
  const writer = sock.writable.getWriter();
  const reader = sock.readable.getReader();
  const timer = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeout));
  const run = async () => {
    await writer.write(BANNER);
    let buf = new Uint8Array(0);
    let banner = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('connection closed');
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
      while (!banner) {
        const nl = buf.indexOf(10);
        if (nl === -1) break;
        const line = new TextDecoder().decode(buf.subarray(0, nl)).replace(/\r$/, '');
        buf = buf.subarray(nl + 1);
        if (line.startsWith('SSH-')) banner = line;
      }
      if (!banner) {
        if (buf.length > 8192) throw new Error('not an SSH server');
        continue;
      }
      if (buf.length < 6) continue;
      const len = ((buf[0] << 24) >>> 0) + (buf[1] << 16) + (buf[2] << 8) + buf[3];
      if (len > 65536) throw new Error('unexpected packet');
      if (buf.length < 4 + len) continue;
      const pad = buf[4];
      const payload = buf.subarray(5, 4 + len - pad);
      if (payload[0] !== 20) throw new Error('unexpected message');
      const [kex, hostKeys] = nameLists(payload);
      return { banner, kex, hostKeys };
    }
  };
  try {
    const { banner, kex, hostKeys } = await Promise.race([run(), timer]);
    const offered = kex.filter((k) => !k.startsWith('ext-info') && !k.startsWith('kex-strict'));
    const pq = offered.filter((k) => k in PQ_KEX);
    const chosen = CLIENT_ORDER.find((k) => offered.includes(k)) || offered[0] || null;
    const verdict = chosen in PQ_KEX ? (chosen.startsWith('mlkem') ? 'mlkem' : 'sntrup') : pq.length ? 'supported' : 'classical';
    return { host, port, verdict, chosen, pq, kex: offered, hostKeys, banner, ms: Date.now() - t };
  } finally {
    reader.releaseLock?.();
    writer.releaseLock?.();
    try { await sock.close?.(); } catch {}
  }
}
