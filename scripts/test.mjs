import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, '.tmp/tests.mjs');

mkdirSync(dirname(out), { recursive: true });

await esbuild.build({
  entryPoints: [resolve(root, 'tests/all.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: out,
  logLevel: 'warning',
  sourcemap: 'inline',
  loader: { '.css': 'empty' },
  supported: { 'top-level-await': true },
});

try {
  execFileSync(process.execPath, [out], { stdio: 'inherit', cwd: root });
} catch (error) {
  process.exit(typeof error.status === 'number' ? error.status : 1);
}
