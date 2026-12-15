const fs = require('fs');
const path = require('path');
const { encodeFunctionData, parseAbi } = require('viem');

const src = fs.readFileSync(path.join(__dirname, '../../worker/public/bounty.js'), 'utf8');
const block = src.slice(src.indexOf('const SEL'), src.indexOf('// Wallet'));
const { enc, parseEth, fmt } = new Function(`${block}; return { enc, parseEth, fmt };`)();

const abi = parseAbi([
  'function fund(string target, uint256 duration)',
  'function claim(uint256 bountyId, string pullRequest)',
  'function approve(address, uint256)',
  'function allowance(address, address)',
  'function balanceOf(address)',
  'function stakeFor(address)',
]);
const A = '0xa08B49eE7500fD0075f9a2D1549aA6F040ff8385';
const B = '0x6020bd1e43cd7905e8663700c75769c9bb030cd1';
const cases = [
  [enc.fund('npm:@privy-io/react-auth#kex-rsa', 90 * 86400), ['fund', ['npm:@privy-io/react-auth#kex-rsa', 90n * 86400n]]],
  [enc.fund('x'.repeat(64), 7 * 86400), ['fund', ['x'.repeat(64), 7n * 86400n]]],
  [enc.claim(2n, 'https://github.com/openpgpjs/openpgpjs/pull/1801'), ['claim', [2n, 'https://github.com/openpgpjs/openpgpjs/pull/1801']]],
  [enc.approve(B, 25000n * 10n ** 18n), ['approve', [B, 25000n * 10n ** 18n]]],
  [enc.allowance(A, B), ['allowance', [A, B]]],
  [enc.balanceOf(A), ['balanceOf', [A]]],
  [enc.stakeFor(A), ['stakeFor', [A]]],
];
let bad = 0;
for (const [got, [functionName, args]] of cases) {
  const want = encodeFunctionData({ abi, functionName, args });
  const ok = got.toLowerCase() === want.toLowerCase();
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', functionName);
}
const pe = [['0.01', 10n ** 16n], ['1', 10n ** 18n], ['0.001', 10n ** 15n], ['1.5', 15n * 10n ** 17n], ['abc', null], ['1.', 10n ** 18n]];
for (const [i, w] of pe) { const ok = parseEth(i) === w; if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', 'parseEth', i); }
const f = [[25000n * 10n ** 18n, 0, '25,000'], [10n ** 16n, 4, '0.01']];
for (const [v, dp, w] of f) { const ok = fmt(v, dp) === w; if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', 'fmt', w, fmt(v, dp)); }
process.exit(bad ? 1 : 0);
