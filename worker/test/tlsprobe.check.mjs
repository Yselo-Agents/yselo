// Runs the TLS probe from Node against real hosts. node worker/test/tlsprobe.check.mjs [host ...]
import net from 'node:net';
import { Duplex } from 'node:stream';
import { probeHost } from '../../core/tlsprobe.mjs';

const open = (host) =>
  new Promise((resolve, reject) => {
    const s = net.connect(443, host, () => {
      const { readable, writable } = Duplex.toWeb(s);
      resolve({ readable, writable, close: () => s.destroy() });
    });
    s.once('error', reject);
  });

const hosts = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['cloudflare.com', 'google.com', 'github.com', 'binance.com', 'coinbase.com', 'robinhood.com', 'kraken.com', 'npmjs.com', 'example.com', 'yselo.com'];
for (const h of hosts) {
  try {
    console.log(JSON.stringify(await probeHost(open, h)));
  } catch (e) {
    console.log(JSON.stringify({ host: h, error: e.message }));
  }
}
