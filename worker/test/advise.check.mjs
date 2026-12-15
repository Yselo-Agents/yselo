import assert from 'node:assert/strict';
import { advise, cmpVer } from '../../core/advise.mjs';
import { parseLockfile } from '../src/scanner.js';

assert.equal(cmpVer('1.2.3', '1.2.3'), 0);
assert.ok(cmpVer('1.2.3', '1.2.4') < 0);
assert.ok(cmpVer('2.0.0', '1.9.9') > 0);
assert.ok(cmpVer('1.0.0-rc.1', '1.0.0') < 0);

const lock = parseLockfile(JSON.stringify({
  packages: {
    '': { name: 'app' },
    'node_modules/jsonwebtoken': { version: '9.0.2' },
    'node_modules/jose': { version: '4.15.4' },
    'node_modules/foo/node_modules/jose': { version: '4.14.0' },
  },
}));
assert.deepEqual(lock.versions.jsonwebtoken, ['9.0.2']);
assert.deepEqual(lock.versions.jose, ['4.15.4', '4.14.0']);

const pnpm = parseLockfile(`lockfileVersion: '9.0'\n\npackages:\n\n  jsonwebtoken@9.0.2:\n    resolution: {integrity: sha512-x}\n\n  '@noble/curves@1.2.0':\n    resolution: {integrity: sha512-x}\n`, 'pnpm-lock.yaml');
assert.deepEqual(pnpm.versions.jsonwebtoken, ['9.0.2']);
assert.deepEqual(pnpm.versions['@noble/curves'], ['1.2.0']);

const pnpm6 = parseLockfile('lockfileVersion: 6.0\n\npackages:\n\n  /jsonwebtoken/9.0.2:\n    resolution: {integrity: sha512-x}\n');
assert.deepEqual(pnpm6.versions.jsonwebtoken, ['9.0.2']);

const yarn = parseLockfile('jsonwebtoken@^9.0.0:\n  version "9.0.2"\n  resolved "https://example.test/x"\n');
assert.deepEqual(yarn.versions.jsonwebtoken, ['9.0.2']);

const berry = parseLockfile('"jsonwebtoken@npm:^9.0.0":\n  version: 9.0.2\n  resolution: "jsonwebtoken@npm:9.0.2"\n');
assert.deepEqual(berry.versions.jsonwebtoken, ['9.0.2']);

assert.equal(advise('jose', ['4.15.4'], '5.9.6', 82).action, 'bump');
assert.match(advise('jose', ['4.15.4'], '5.9.6', 82).text, /4\.15\.4 is behind the indexed release 5\.9\.6, which scores 82/);
assert.equal(
  advise('jose', ['4.15.4'], '5.9.6', 82, { from_version: '4.15.4', to_version: '5.9.6', from_score: 40, to_score: 82 }).text,
  'jose 4.15.4 → 5.9.6, score 40 → 82.',
);
assert.equal(advise('jsonwebtoken', ['9.0.2'], '9.0.2', 10).action, 'patch');
assert.match(advise('jsonwebtoken', ['9.0.2'], '9.0.2', 10).text, /No newer release to bump/);
assert.equal(advise('noble', ['1.0.0'], '1.0.0', 90).action, 'current');
assert.equal(advise('noble', ['2.0.0'], '1.0.0', 90).action, 'unscanned');
assert.equal(advise('x', [], '1.0.0', 10), null);

console.log('advise ok');
