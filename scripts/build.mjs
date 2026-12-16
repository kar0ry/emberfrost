import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const serverDist = resolve(root, 'dist-server');
const watching = process.argv.includes('--watch');
const hasClient = existsSync(resolve(root, 'src/main.ts'));

if (!watching) {
  rmSync(dist, { recursive: true, force: true });
  rmSync(serverDist, { recursive: true, force: true });
}
mkdirSync(join(dist, 'assets'), { recursive: true });
mkdirSync(serverDist, { recursive: true });

const clientOptions = {
  entryPoints: [resolve(root, 'src/main.ts')],
  bundle: true,
  format: 'esm',
  target: ['es2020'],
  outfile: join(dist, 'assets/app.js'),
  minify: !watching,
  sourcemap: watching ? 'inline' : false,
  logLevel: 'info',
  loader: { '.png': 'file', '.ogg': 'file', '.wav': 'file' },
  assetNames: 'assets/[name]-[hash]',
};

const serverOptions = {
  entryPoints: [resolve(root, 'server/src/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: join(serverDist, 'relay.mjs'),
  minify: !watching,
  logLevel: 'info',
};

function stampHtml() {
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  const jsHash = hashOf(join(dist, 'assets/app.js'));
  const cssPath = join(dist, 'assets/app.css');
  const cssHash = hashOf(cssPath);
  const stamped = html
    .replace('__JS__', `assets/app.js?v=${jsHash}`)
    .replace('__CSS__', `assets/app.css?v=${cssHash}`);
  writeFileSync(join(dist, 'index.html'), stamped);
}

function hashOf(path) {
  try {
    return createHash('sha1').update(readFileSync(path)).digest('hex').slice(0, 10);
  } catch {
    return 'dev';
  }
}

function copyPublic() {
  const publicDir = resolve(root, 'public');
  try {
    if (statSync(publicDir).isDirectory()) cpSync(publicDir, dist, { recursive: true });
  } catch {
    /* no public directory */
  }
}

if (!hasClient) {
  await esbuild.build(serverOptions);
  const html = resolve(root, 'index.html');
  if (existsSync(html)) copyFileSync(html, join(dist, 'index.html'));
  console.log('built server only: src/main.ts is not present in this tree');
} else if (watching) {
  const clientCtx = await esbuild.context({
    ...clientOptions,
    plugins: [
      {
        name: 'stamp-html',
        setup(build) {
          build.onEnd(() => {
            copyPublic();
            stampHtml();
          });
        },
      },
    ],
  });
  const serverCtx = await esbuild.context(serverOptions);
  await clientCtx.watch();
  await serverCtx.watch();
  copyPublic();
  stampHtml();
  console.log('watching for changes');
  const list = readdirSync(join(dist, 'assets'));
  console.log('assets:', list.join(', '));
} else {
  await esbuild.build(clientOptions);
  await esbuild.build(serverOptions);
  copyPublic();
  stampHtml();
  const files = readdirSync(join(dist, 'assets'));
  console.log('built dist/assets:', files.join(', '));
}
