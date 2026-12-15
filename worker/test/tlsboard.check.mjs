// Probes every board domain from outside Cloudflare and confirms that each Cloudflare-served one negotiates
// X25519MLKEM768, which is what the Worker assumes when it cannot open a socket to a Cloudflare address.
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns/promises';
import { Duplex } from 'node:stream';
import { probeHost } from '../../core/tlsprobe.mjs';

const src = fs.readFileSync(new URL('../src/tls.js', import.meta.url), 'utf8');
const board = [...src.slice(src.indexOf('export const BOARD'), src.indexOf('];\n', src.indexOf('export const BOARD'))).matchAll(/'([a-z0-9.-]+\.[a-z]+)'/g)].map((m) => m[1]);
const cf = JSON.parse(src.match(/const CF_V4 = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
const ip4 = (s) => s.split('.').reduce((a, b) => a * 256 + Number(b), 0);
const inCf = (ip) => cf.some((c) => { const [b, n] = c.split('/'); const size = 2 ** (32 - n); return Math.floor(ip4(ip) / size) === Math.floor(ip4(b) / size); });

const open = (host) =>
  new Promise((resolve, reject) => {
    const s = net.connect(443, host, () => {
      const { readable, writable } = Duplex.toWeb(s);
      resolve({ readable, writable, close: () => s.destroy() });
    });
    s.once('error', reject);
  });

let bad = 0;
for (const h of board) {
  const ips = (await dns.lookup(h, { all: true, family: 4 }).catch(() => [])).map((a) => a.address);
  const onCf = ips.length > 0 && ips.every(inCf);
  const r = await probeHost(open, h).catch((e) => ({ verdict: 'failed', alert: e.message }));
  if (onCf && r.verdict !== 'hybrid') bad++;
  console.log(`${onCf ? 'CF ' : '   '} ${h.padEnd(34)} ${r.verdict.padEnd(10)} ${r.preferred || r.alert || ''}`);
}
console.log(bad ? `${bad} Cloudflare-served domains are not hybrid` : 'every Cloudflare-served domain is hybrid');
process.exit(bad ? 1 : 0);
