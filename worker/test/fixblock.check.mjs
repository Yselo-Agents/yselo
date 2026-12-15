// Fix code renders for sig / kex / jwt / cert findings only, with the tab picked from file extensions.
import assert from 'node:assert/strict';
import { findingsTable } from '../src/components.js';

const f = (rule, family, file) => ({ rule, family, severity: 'high', count: 1, samples: [{ file, line: 1, snippet: 'x' }] });
const html = findingsTable([
  f('sig-go-py', 'sig', 'pkg/sign.go'),
  f('evm-sign', 'evm', 'src/wallet.js'),
  f('cert-curve', 'cert', 'src/tls.js'),
  f('kex-ecdh', 'kex', 'lib/box.js'),
  f('pq-mldsa', 'pq', 'lib/pq.js'),
]);
assert.equal(html.match(/class="fixcode"/g).length, 3);
assert.deepEqual(html.match(/aria-selected="true">[^<]+/g), ['aria-selected="true">Go', 'aria-selected="true">OpenSSL', 'aria-selected="true">JavaScript']);
console.log('fix blocks ok');
