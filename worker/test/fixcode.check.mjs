// Runs every fix snippet in a real runtime and expects its last line to be true / True / "leaf.crt: OK".
// node worker/test/fixcode.check.mjs <sandbox> [--go <go.exe>] [--py <python>] [--bash <bash>]
// The sandbox needs node_modules with @noble/post-quantum and jose, and a Python with cryptography.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FIXES } from '../../core/fixes.mjs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const dir = path.resolve(process.argv[2]);
const run = {
  js: (f) => ['node', [f]],
  go: (f) => [arg('go', 'go'), ['run', f]],
  py: (f) => [arg('py', 'python'), [f]],
  sh: (f) => [arg('bash', 'bash'), [f]],
};
const ext = { js: 'mjs', go: 'go', py: 'py', sh: 'sh' };

let failed = 0;
for (const [family, fix] of Object.entries(FIXES)) {
  for (const lang of Object.keys(run)) {
    if (!fix[lang]) continue;
    const work = path.join(dir, `${family}-${lang}`);
    fs.mkdirSync(work, { recursive: true });
    const file = path.join(work, `main.${ext[lang]}`);
    fs.writeFileSync(file, fix[lang]);
    const [cmd, args] = run[lang](file);
    let out;
    try {
      out = execFileSync(cmd, args, { cwd: lang === 'js' ? dir : work, encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch (e) {
      out = `ERROR ${e.stderr || e.message}`.trim();
    }
    const last = out.split('\n').pop().trim();
    const ok = last === 'true' || last === 'True' || last.endsWith(': OK');
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${family}/${lang}  ${ok ? last : out.slice(0, 600)}`);
  }
}
process.exit(failed ? 1 : 0);
