// Runs the SSH probe from Node against real hosts. node worker/test/sshprobe.check.mjs [--sql] [host[:port] ...]
// --sql prints D1 upserts for servers the Worker cannot reach (SSH on Cloudflare addresses).
import net from 'node:net';
import { Duplex } from 'node:stream';
import { probeSsh } from '../../core/sshprobe.mjs';

const open = (host, port) =>
  new Promise((resolve, reject) => {
    const s = net.connect(port, host, () => {
      const { readable, writable } = Duplex.toWeb(s);
      resolve({ readable, writable, close: () => s.destroy() });
    });
    s.once('error', reject);
  });

const args = process.argv.slice(2);
const sql = args.includes('--sql');
const named = args.filter((a) => a !== '--sql');
const hosts = named.length
  ? named
  : ['github.com', 'gitlab.com', 'bitbucket.org', 'ssh.dev.azure.com', 'codeberg.org', 'git.sr.ht', 'gitea.com', 'ssh.github.com:443'];
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
for (const h of hosts) {
  const [host, port = '22'] = h.split(':');
  try {
    const r = await probeSsh(open, host, Number(port));
    if (sql) {
      const cols = [h, r.verdict, r.chosen, JSON.stringify(r.pq), JSON.stringify(r.kex), JSON.stringify(r.hostKeys), r.banner.slice(0, 200), r.ms, new Date().toISOString(), 'external'];
      console.log(`INSERT OR REPLACE INTO ssh (target, verdict, chosen, pq, kex, host_keys, banner, ms, at, via) VALUES (${cols.map((c) => (typeof c === 'number' ? c : q(c))).join(', ')});`);
    } else {
      console.log(`${h.padEnd(22)} ${r.verdict.padEnd(10)} chosen=${r.chosen} pq=[${r.pq.join(' ')}] ${r.banner}`);
    }
  } catch (e) {
    console.error(`${h.padEnd(22)} ERROR ${e.message}`);
  }
}
