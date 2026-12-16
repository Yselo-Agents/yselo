// node worker/test/prdiff.check.mjs
import assert from 'node:assert/strict';
import { diffFiles, commentMarkdown, MARKER } from '../../core/prdiff.mjs';

const sign = "const crypto = require('crypto');\nconst sig = crypto.createSign('RSA-SHA256');\n";
const ecdh = "const crypto = require('crypto');\nconst ecdh = crypto.createECDH('prime256v1');\n";
const pq = "import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';\nconst { publicKey } = ml_kem768.keygen();\n";

const d = diffFiles([
  { path: 'src/sign.js', before: sign, after: `// moved down\n\n${sign}` },
  { path: 'src/kex.js', before: null, after: ecdh },
  { path: 'src/pq.js', before: null, after: pq },
  { path: 'README.md', before: null, after: 'createECDH' },
]);
assert.ok(d.added.some((x) => x.rule.startsWith('kex-') && x.file === 'src/kex.js' && x.line === 2), 'ECDH reported at kex.js:2');
assert.ok(!d.added.some((x) => x.file === 'src/sign.js'), 'a moved line is not new');
assert.ok(!d.added.some((x) => x.file === 'README.md'), 'docs are not scanned');
assert.ok(d.added.some((x) => x.file === 'src/pq.js'), 'post-quantum import reported');

const removed = diffFiles([{ path: 'src/sign.js', before: sign, after: "const x = 1;\n" }]);
assert.equal(removed.added.length, 0);
assert.ok(removed.removed.length > 0);

const md = commentMarkdown({ base: 64, head: 70, diff: d, api: 'https://yselo.com', link: (f, l) => `https://github.com/o/r/blob/abc/${f}#L${l}` });
assert.ok(md.startsWith(MARKER));
assert.match(md, /\*\*64 → 70\*\* \(\+6\)/);
assert.match(md, /\[`src\/kex\.js:2`\]\(https:\/\/github\.com\/o\/r\/blob\/abc\/src\/kex\.js#L2\)/);

const none = commentMarkdown({ base: 80, head: 80, diff: { added: [], removed: [] }, api: 'https://yselo.com' });
assert.match(none, /does not add or remove/);

console.log('prdiff ok');
