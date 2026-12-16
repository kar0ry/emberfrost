import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.PORT ?? '8787';

const build = spawn(process.execPath, [resolve(root, 'scripts/build.mjs'), '--watch'], {
  cwd: root,
  stdio: 'inherit',
});

let server = null;
const startServer = () => {
  server = spawn(process.execPath, [resolve(root, 'dist-server/relay.mjs')], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PORT: port, HOST: '127.0.0.1', STATIC_DIR: resolve(root, 'dist') },
  });
  server.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.log(`relay exited with ${code}, restarting in 1s`);
      setTimeout(startServer, 1000);
    }
  });
};

setTimeout(startServer, 600);
console.log(`dev server: http://127.0.0.1:${port}  (rebuild on save)`);

const shutdown = () => {
  build.kill('SIGTERM');
  if (server) server.kill('SIGTERM');
  setTimeout(() => process.exit(0), 300);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
