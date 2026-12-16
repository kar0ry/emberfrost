import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.TEST_PORT ?? 8899);
const base = `http://127.0.0.1:${port}`;
const wsBase = `ws://127.0.0.1:${port}/ws`;

const failures = [];
let passed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  \u2713 ${name}`);
  } else {
    failures.push(`${name} ${detail}`);
    console.log(`  \u2717 ${name} ${detail}`);
  }
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth(timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) return await res.json();
    } catch {
      /* not up yet */
    }
    await wait(120);
  }
  throw new Error('relay did not become healthy');
}

function open(url) {
  return new Promise((resolveFn, rejectFn) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      const waiter = waiters.shift();
      if (waiter) waiter(msg);
      else inbox.push(msg);
    });
    ws.addEventListener('error', () => rejectFn(new Error('socket error')));
    ws.addEventListener('open', () => {
      resolveFn({
        send: (obj) => ws.send(JSON.stringify(obj)),
        next: (timeoutMs = 3000) =>
          new Promise((res, rej) => {
            if (inbox.length > 0) return res(inbox.shift());
            const timer = setTimeout(() => rej(new Error('timeout waiting for message')), timeoutMs);
            waiters.push((msg) => {
              clearTimeout(timer);
              res(msg);
            });
          }),
        drain: () => inbox.splice(0, inbox.length),
        close: () => ws.close(),
        raw: ws,
      });
    });
  });
}

const script = resolve(root, 'dist-server/relay.mjs');
if (!existsSync(script)) {
  console.error('dist-server/relay.mjs missing, run npm run build first');
  process.exit(1);
}

const TURN_TEST_SECRET = 'ci-test-turn-secret-12345';

const server = spawn(process.execPath, [script], {
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    STATIC_DIR: resolve(root, 'dist'),
    HOST_GRACE_MS: '900',
    SWEEP_MS: '200',
    MAX_WATCHERS: '2',
    TURN_HOST: '114.116.226.176',
    TURN_PORT: '3478',
    TURN_SECRET: TURN_TEST_SECRET,
    TURN_TTL_SEC: '600',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverLog = [];
server.stdout.on('data', (d) => serverLog.push(String(d)));
server.stderr.on('data', (d) => serverLog.push(String(d)));

try {
  const health = await waitForHealth();
  console.log('\n\u25b8 relay');
  check('healthz responds', health.ok === true);
  check('starts with no rooms', health.rooms === 0, JSON.stringify(health));

  const index = await fetch(`${base}/`);
  const html = await index.text();
  check('serves index.html', index.ok && html.includes('id="game"'), `status ${index.status}`);
  const asset = await fetch(`${base}/assets/app.js`);
  check('serves the bundled client', asset.ok, `status ${asset.status}`);
  check(
    'assets are cached immutably',
    String(asset.headers.get('cache-control')).includes('immutable'),
    String(asset.headers.get('cache-control')),
  );
  const missing = await fetch(`${base}/nope/whatever`);
  check('unknown routes fall back to the app shell', missing.ok && (await missing.text()).includes('id="game"'));

  const host = await open(wsBase);
  const welcome = await host.next();
  check('host gets a welcome frame', welcome.t === 'welcome', JSON.stringify(welcome));

  host.send({ t: 'host', level: 3, element: 'water' });
  const room = await host.next();
  check('host creates a room', room.t === 'room' && /^[A-Z0-9]{4}$/.test(room.code), JSON.stringify(room));
  check('room remembers the chosen level', room.level === 3, JSON.stringify(room));
  check('host gets a resume token', typeof room.token === 'string' && room.token.length > 6, JSON.stringify(room.token));
  check('host picks its character', room.hostElement === 'water', JSON.stringify(room.hostElement));

  const guest = await open(wsBase);
  await guest.next();
  guest.send({ t: 'join', code: room.code.toLowerCase(), level: 1 });
  const joined = await guest.next();
  check('guest joins with a lowercase code', joined.t === 'joined', JSON.stringify(joined));
  check('guest receives the host level, not its own', joined.level === 3, JSON.stringify(joined));
  check('guest gets the other character', joined.element === 'fire', JSON.stringify(joined.element));
  check('guest gets its own resume token', typeof joined.token === 'string' && joined.token.length > 6, JSON.stringify(joined.token));

  const peerNotice = await host.next();
  check('host is notified about the new peer', peerNotice.t === 'peer' && peerNotice.joined === true, JSON.stringify(peerNotice));

  guest.send({ t: 'input', i: 5 });
  const relayedInput = await host.next();
  check('guest input reaches the host', relayedInput.t === 'input' && relayedInput.i === 5, JSON.stringify(relayedInput));

  const snapshot = { players: [{ x: 1, y: 2, vx: 0, vy: 0, flags: 2, anim: 0 }, { x: 3, y: 4, vx: 0, vy: 0, flags: 2, anim: 0 }], gems: 0, latched: 0, movers: [0], boxes: [], time: 42, status: 'playing', deaths: 0, beams: [] };
  host.send({ t: 'state', s: snapshot, i: 1, e: [] });
  const relayedState = await guest.next();
  check('host snapshot reaches the guest', relayedState.t === 'state' && relayedState.s.time === 42, JSON.stringify(relayedState).slice(0, 120));

  host.send({ t: 'level', n: 5 });
  const levelMsg = await guest.next();
  check('host can advance the guest level', levelMsg.t === 'level' && levelMsg.n === 5, JSON.stringify(levelMsg));

  host.send({ t: 'restart' });
  const restart = await guest.next();
  check('host restart is relayed', restart.t === 'restart');

  const third = await open(wsBase);
  await third.next();
  third.send({ t: 'join', code: room.code, level: 1 });
  const full = await third.next();
  check('a third player is rejected', full.t === 'error' && full.code === 'room_full', JSON.stringify(full));
  third.close();

  const stranger = await open(wsBase);
  await stranger.next();
  stranger.send({ t: 'join', code: 'ZZZZ', level: 1 });
  const noRoom = await stranger.next();
  check('unknown room codes are rejected', noRoom.t === 'error' && noRoom.code === 'no_room', JSON.stringify(noRoom));
  stranger.close();

  const oversized = await open(wsBase);
  await oversized.next();
  oversized.send({ t: 'input', i: 1, junk: 'x'.repeat(20000) });
  await wait(300);
  check('oversized frames are dropped without killing the server', (await waitForHealth()).ok === true);

  guest.close();
  const left = await host.next(4000);
  check('host learns that the guest left', left.t === 'peer' && left.joined === false, JSON.stringify(left));

  const watcher = await open(wsBase);
  await watcher.next();
  watcher.send({ t: 'watch', code: room.code });
  const watching = await watcher.next();
  check('a spectator can attach to a live room', watching.t === 'watching', JSON.stringify(watching));
  host.send({ t: 'state', s: snapshot, i: 1, e: [] });
  const mirrored = await watcher.next();
  check('spectators receive the same snapshots', mirrored.t === 'state' && mirrored.s.time === 42, JSON.stringify(mirrored).slice(0, 80));

  watcher.send({ t: 'chat', m: '  这波稳了  ' });
  const watcherEcho = await watcher.next();
  check(
    'spectator danmaku comes back to the sender',
    watcherEcho.t === 'chat' && watcherEcho.m === '这波稳了',
    JSON.stringify(watcherEcho),
  );
  check(
    'danmaku carries a colour index',
    typeof watcherEcho.c === 'number' && watcherEcho.c >= 0 && watcherEcho.c < 5,
    JSON.stringify(watcherEcho),
  );
  const hostChat = await host.next();
  check('players see the spectator danmaku', hostChat.t === 'chat' && hostChat.m === '这波稳了', JSON.stringify(hostChat));

  watcher.send({ t: 'chat', m: 'x'.repeat(200) });
  const longChat = await watcher.next();
  check('long danmaku is clamped', longChat.t === 'chat' && longChat.m.length === 60, String(longChat.m?.length));
  await host.next();

  watcher.send({ t: 'chat', m: '   \n  ' });
  await wait(150);
  check('blank danmaku is dropped', watcher.drain().every((msg) => msg.t !== 'chat'));

  await wait(1100);
  watcher.drain();
  host.drain();
  for (let i = 0; i < 8; i++) watcher.send({ t: 'chat', m: `刷屏${i}` });
  await wait(250);
  const flood = watcher.drain().filter((msg) => msg.t === 'chat');
  check('chat is rate limited', flood.length > 0 && flood.length < 8, String(flood.length));
  host.drain();

  host.send({ t: 'ping', ts: 123456 });
  const pong = await host.next();
  check('ping is echoed so the client can measure rtt', pong.t === 'pong' && pong.ts === 123456, JSON.stringify(pong));

  const guest2 = await open(wsBase);
  await guest2.next();
  guest2.send({ t: 'join', code: room.code, level: 3 });
  const joined2 = await guest2.next();
  check('a fresh guest fills the freed slot', joined2.t === 'joined', JSON.stringify(joined2));
  host.send({ t: 'state', s: snapshot, i: 1, e: [] });
  const mirrored2 = await guest2.next();
  check('the fresh guest receives snapshots', mirrored2.t === 'state', JSON.stringify(mirrored2).slice(0, 80));

  host.close();
  const paused = await guest2.next(4000).catch(() => null);
  check('the guest is told the host paused instead of being kicked', paused?.t === 'peerPaused', JSON.stringify(paused));

  const probe = await open(wsBase);
  await probe.next();
  probe.send({ t: 'watch', code: room.code });
  const probeRes = await probe.next(2000).catch(() => null);
  check(
    'the room stays alive during the host grace window',
    probeRes !== null && probeRes.t === 'watching',
    JSON.stringify(probeRes),
  );

  const hostBack = await open(wsBase);
  await hostBack.next();
  hostBack.send({ t: 'resume', code: room.code, token: room.token });
  const resumed = await hostBack.next();
  check(
    'the host resumes the same room with its token',
    resumed.t === 'resumed' && resumed.role === 'host',
    JSON.stringify(resumed),
  );
  const peerBack = await guest2.next(4000).catch(() => null);
  check('the guest is reconnected after the resume', peerBack?.t === 'peer' && peerBack.joined === true, JSON.stringify(peerBack));

  hostBack.send({ t: 'state', s: snapshot, i: 1, e: [] });
  const resumedStream = await guest2.next(4000).catch(() => null);
  check('snapshots flow again after the resume', resumedStream?.t === 'state', JSON.stringify(resumedStream).slice(0, 80));

  guest2.close();
  await wait(200);
  const guestSelf = await open(wsBase);
  await guestSelf.next();
  guestSelf.send({ t: 'resume', code: room.code, token: joined2.token });
  const guestResumed = await guestSelf.next(3000).catch(() => null);
  check(
    'the guest can resume with its own token',
    guestResumed?.t === 'resumed' && guestResumed.role === 'guest',
    JSON.stringify(guestResumed),
  );
  guestSelf.close();

  hostBack.close();
  probe.close();
  watcher.close();
  await wait(1500);
  const afterGrace = await waitForHealth();
  check('the room is reaped once the host grace expires', afterGrace.rooms === 0, JSON.stringify(afterGrace));

  const finalHealth = await waitForHealth();
  check('rooms are cleaned up after everyone leaves', finalHealth.rooms === 0, JSON.stringify(finalHealth));

  // WebRTC signaling, TURN short-term credentials, and watcher-only routing
  check('healthz exposes turnConfigured without leaking TURN_SECRET', health.turnConfigured === true && !JSON.stringify(health).includes(TURN_TEST_SECRET));
  const clientBundle = readFileSync(resolve(root, 'dist/assets/app.js'), 'utf8');
  check('client bundle does not contain TURN_SECRET', !clientBundle.includes(TURN_TEST_SECRET));

  const rtcHost = await open(wsBase);
  await rtcHost.next();
  rtcHost.send({ t: 'host', level: 2, element: 'fire', rtc: true });
  const rtcRoom = await rtcHost.next();
  const hostTurn = rtcRoom.iceServers?.find((s) => Boolean(s.username));
  const hostExpectedCred = hostTurn?.username
    ? createHmac('sha1', TURN_TEST_SECRET).update(hostTurn.username).digest('base64')
    : '';
  check(
    'room returns STUN + HMAC-SHA1 TURN credentials without static secrets',
    Array.isArray(rtcRoom.iceServers) &&
      rtcRoom.iceServers.length >= 2 &&
      Boolean(hostTurn && hostTurn.credential === hostExpectedCred),
    JSON.stringify(rtcRoom.iceServers),
  );

  const rtcGuest = await open(wsBase);
  await rtcGuest.next();
  rtcGuest.send({ t: 'join', code: rtcRoom.code, level: 1, rtc: true });
  const rtcJoined = await rtcGuest.next();
  const guestTurn = rtcJoined.iceServers?.find((s) => Boolean(s.username));
  check('joined returns TURN credentials for the guest', Boolean(guestTurn?.username && guestTurn?.credential));
  await rtcHost.next(); // peer joined

  const rtcWatcher = await open(wsBase);
  await rtcWatcher.next();
  rtcWatcher.send({ t: 'watch', code: rtcRoom.code });
  await rtcWatcher.next(); // watching
  const watcherNotice = await rtcHost.next();
  check('rtc-capable host receives watcher count updates', watcherNotice.t === 'watchers' && watcherNotice.count === 1, JSON.stringify(watcherNotice));

  rtcHost.send({ t: 'rtc', sig: { kind: 'offer', sdp: 'v=0-offer', gen: 1 } });
  const relayedOffer = await rtcGuest.next();
  check('rtc offer is relayed from host to guest', relayedOffer.t === 'rtc' && relayedOffer.sig.kind === 'offer', JSON.stringify(relayedOffer));
  rtcGuest.send({ t: 'rtc', sig: { kind: 'answer', sdp: 'v=0-answer', gen: 1 } });
  const relayedAnswer = await rtcHost.next();
  check('rtc answer is relayed from guest to host', relayedAnswer.t === 'rtc' && relayedAnswer.sig.kind === 'answer', JSON.stringify(relayedAnswer));

  rtcWatcher.send({ t: 'rtc', sig: { kind: 'offer', sdp: 'fake', gen: 9 } });
  await wait(120);
  check('watchers cannot inject rtc signaling frames', rtcHost.drain().every((m) => m.t !== 'rtc') && rtcWatcher.drain().every((m) => m.t !== 'rtc'));

  rtcHost.send({ t: 'state', s: snapshot, i: 1, e: [], watchersOnly: true });
  const watcherOnlyState = await rtcWatcher.next();
  await wait(120);
  check(
    'watchersOnly state reaches spectators without duplicating to guest',
    watcherOnlyState.t === 'state' && rtcGuest.drain().every((m) => m.t !== 'state'),
  );

  rtcHost.send({ t: 'level', n: 7, watchersOnly: true });
  const watcherLevel = await rtcWatcher.next();
  await wait(120);
  check(
    'watchersOnly level updates spectators without duplicating to guest',
    watcherLevel.t === 'level' && watcherLevel.n === 7 && rtcGuest.drain().every((m) => m.t !== 'level'),
  );

  rtcHost.send({ t: 'iceReq' });
  const refreshedIce = await rtcHost.next();
  check('iceReq issues refreshed ICE credentials', refreshedIce.t === 'ice' && Array.isArray(refreshedIce.iceServers));

  rtcHost.close();
  await rtcGuest.next(); // peerPaused
  const rtcHost2 = await open(wsBase);
  await rtcHost2.next();
  rtcHost2.send({ t: 'resume', code: rtcRoom.code, token: rtcRoom.token, rtc: true });
  const rtcResumed = await rtcHost2.next();
  check(
    'host resume reports hasPeer, watchers count, and fresh iceServers',
    rtcResumed.t === 'resumed' && rtcResumed.hasPeer === true && rtcResumed.watchers === 1 && Array.isArray(rtcResumed.iceServers),
    JSON.stringify(rtcResumed),
  );

  rtcHost2.close();
  rtcGuest.close();
  rtcWatcher.close();
  await wait(1300);
} catch (error) {
  failures.push(`unexpected error: ${error.message}`);
  console.error(error);
} finally {
  server.kill('SIGTERM');
  await wait(200);
  if (failures.length === 0) {
    console.log(`\n${passed} passed, 0 failed\n`);
    process.exit(0);
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  failures.forEach((f) => console.log(`  - ${f}`));
  if (process.env.VERBOSE) console.log(serverLog.join(''));
  process.exit(1);
}
