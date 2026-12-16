import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { extname, join, normalize, resolve } from 'node:path';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? join(process.cwd(), 'dist'));
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 400);
const ROOM_IDLE_MS = Number(process.env.ROOM_IDLE_MS ?? 20 * 60 * 1000);
const MAX_MSG_BYTES = Number(process.env.MAX_MSG_BYTES ?? 16 * 1024);
const MAX_CONN_PER_IP = Number(process.env.MAX_CONN_PER_IP ?? 8);
const STATE_PER_SEC = 40;
const INPUT_PER_SEC = 60;

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

type Role = 'host' | 'guest';

interface Client {
  id: number;
  socket: Socket;
  ip: string;
  roomCode: string | null;
  role: Role | null;
  buffer: Buffer;
  fragments: Buffer[];
  fragmentOpcode: number;
  closed: boolean;
  alive: boolean;
  windowStart: number;
  windowCount: number;
  windowLimit: number;
}

interface Room {
  code: string;
  level: number;
  host: Client | null;
  guest: Client | null;
  createdAt: number;
  lastActive: number;
}

const clients = new Set<Client>();
const rooms = new Map<string, Room>();
const ipCounts = new Map<string, number>();
let nextClientId = 1;

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), ...args);
}

function randomCode(): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function sendText(client: Client, text: string): void {
  if (client.closed || client.socket.destroyed) return;
  const payload = Buffer.from(text, 'utf8');
  const header: Buffer[] = [];
  const length = payload.length;
  if (length < 126) {
    header.push(Buffer.from([0x81, length]));
  } else if (length < 65536) {
    header.push(Buffer.from([0x81, 126, length >> 8, length & 0xff]));
  } else {
    const buf = Buffer.alloc(10);
    buf[0] = 0x81;
    buf[1] = 127;
    buf.writeUInt32BE(Math.floor(length / 2 ** 32), 2);
    buf.writeUInt32BE(length >>> 0, 6);
    header.push(buf);
  }
  try {
    client.socket.write(Buffer.concat([...header, payload]));
  } catch {
    closeClient(client, 1011, 'write failed');
  }
}

function sendFrame(client: Client, opcode: number, payload: Buffer): void {
  if (client.closed || client.socket.destroyed) return;
  const length = payload.length;
  let head: Buffer;
  if (length < 126) {
    head = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    head = Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff]);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeUInt32BE(Math.floor(length / 2 ** 32), 2);
    head.writeUInt32BE(length >>> 0, 6);
  }
  try {
    client.socket.write(Buffer.concat([head, payload]));
  } catch {
    closeClient(client, 1011, 'write failed');
  }
}

function closeClient(client: Client, code = 1000, reason = ''): void {
  if (client.closed) return;
  client.closed = true;
  try {
    const body = Buffer.alloc(2 + Buffer.byteLength(reason));
    body.writeUInt16BE(code, 0);
    body.write(reason, 2, 'utf8');
    sendFrame(client, 0x8, body);
    client.socket.end();
  } catch {
    client.socket.destroy();
  }
  detach(client);
}

function detach(client: Client): void {
  clients.delete(client);
  const count = ipCounts.get(client.ip) ?? 0;
  if (count <= 1) ipCounts.delete(client.ip);
  else ipCounts.set(client.ip, count - 1);
  const code = client.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) return;
  client.roomCode = null;
  if (room.host === client) {
    room.host = null;
    if (room.guest) {
      sendText(room.guest, JSON.stringify({ t: 'peerLeft' }));
      room.guest.roomCode = null;
      room.guest.role = null;
      room.guest = null;
    }
    rooms.delete(code);
    log('room closed', code);
    return;
  }
  if (room.guest === client) {
    room.guest = null;
    if (room.host) sendText(room.host, JSON.stringify({ t: 'peerLeft' }));
    room.lastActive = Date.now();
    log('guest left room', code);
  }
}

function rateOk(client: Client, limit: number): boolean {
  const now = Date.now();
  if (client.windowLimit !== limit) {
    client.windowLimit = limit;
    client.windowStart = now;
    client.windowCount = 0;
  }
  if (now - client.windowStart >= 1000) {
    client.windowStart = now;
    client.windowCount = 0;
  }
  client.windowCount++;
  return client.windowCount <= limit;
}

function relay(target: Client | null, message: unknown): void {
  if (!target) return;
  sendText(target, JSON.stringify(message));
}

function handleMessage(client: Client, raw: string): void {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    sendText(client, JSON.stringify({ t: 'error', code: 'bad_json' }));
    return;
  }
  const type = msg.t;
  if (type === 'ping') {
    sendText(client, JSON.stringify({ t: 'pong', ts: Date.now() }));
    return;
  }
  if (type === 'host') {
    if (client.roomCode) return;
    if (rooms.size >= MAX_ROOMS) {
      sendText(client, JSON.stringify({ t: 'error', code: 'server_full' }));
      return;
    }
    const code = randomCode();
    const room: Room = {
      code,
      level: Number(msg.level ?? 1),
      host: client,
      guest: null,
      createdAt: Date.now(),
      lastActive: Date.now(),
    };
    rooms.set(code, room);
    client.roomCode = code;
    client.role = 'host';
    sendText(client, JSON.stringify({ t: 'room', code, level: msg.level ?? 1 }));
    log('room created', code, 'rooms:', rooms.size);
    return;
  }
  if (type === 'join') {
    const code = String(msg.code ?? '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room || !room.host) {
      sendText(client, JSON.stringify({ t: 'error', code: 'no_room' }));
      return;
    }
    if (room.guest) {
      sendText(client, JSON.stringify({ t: 'error', code: 'room_full' }));
      return;
    }
    room.guest = client;
    room.lastActive = Date.now();
    client.roomCode = code;
    client.role = 'guest';
    sendText(client, JSON.stringify({ t: 'joined', code, level: room.level }));
    relay(room.host, { t: 'peer', joined: true });
    log('room joined', code);
    return;
  }
  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  if (!room) {
    sendText(client, JSON.stringify({ t: 'error', code: 'not_in_room' }));
    return;
  }
  room.lastActive = Date.now();
  if (type === 'state') {
    if (client.role !== 'host' || !rateOk(client, STATE_PER_SEC)) return;
    relay(room.guest, { t: 'state', s: msg.s, i: msg.i, e: msg.e });
    return;
  }
  if (type === 'input') {
    if (client.role !== 'guest' || !rateOk(client, INPUT_PER_SEC)) return;
    relay(room.host, { t: 'input', i: msg.i });
    return;
  }
  if (type === 'restart' || type === 'level' || type === 'ready') {
    if (client.role !== 'host') return;
    if (type === 'level') room.level = Number(msg.n ?? room.level);
    relay(room.guest, msg);
    return;
  }
  if (type === 'leave') {
    detach(client);
    return;
  }
  sendText(client, JSON.stringify({ t: 'error', code: 'unknown_type' }));
}

function onUpgrade(req: IncomingMessage, socket: Socket): void {
  const key = req.headers['sec-websocket-key'];
  const upgrade = req.headers['upgrade'];
  if (typeof key !== 'string' || String(upgrade).toLowerCase() !== 'websocket') {
    socket.destroy();
    return;
  }
  const ip = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? 'unknown');
  const count = ipCounts.get(ip) ?? 0;
  if (count >= MAX_CONN_PER_IP) {
    socket.end('HTTP/1.1 429 Too Many Requests\r\n\r\n');
    return;
  }
  const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.setNoDelay(true);
  const client: Client = {
    id: nextClientId++,
    socket,
    ip,
    roomCode: null,
    role: null,
    buffer: Buffer.alloc(0),
    fragments: [],
    fragmentOpcode: 0,
    closed: false,
    alive: true,
    windowStart: Date.now(),
    windowCount: 0,
    windowLimit: STATE_PER_SEC,
  };
  clients.add(client);
  ipCounts.set(ip, count + 1);
  sendText(client, JSON.stringify({ t: 'welcome', id: client.id }));

  socket.on('data', (chunk: Buffer) => {
    client.alive = true;
    client.buffer = client.buffer.length === 0 ? chunk : Buffer.concat([client.buffer, chunk]);
    if (client.buffer.length > MAX_MSG_BYTES * 4) {
      closeClient(client, 1009, 'too much data');
      return;
    }
    try {
      drainFrames(client);
    } catch {
      closeClient(client, 1002, 'protocol error');
    }
  });
  socket.on('error', () => closeClient(client, 1011, 'socket error'));
  socket.on('close', () => {
    client.closed = true;
    detach(client);
  });
}

function drainFrames(client: Client): void {
  for (;;) {
    const buf = client.buffer;
    if (buf.length < 2) return;
    const fin = (buf[0] & 0x80) !== 0;
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let length = buf[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buf.length < 4) return;
      length = buf.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buf.length < 10) return;
      const high = buf.readUInt32BE(2);
      const low = buf.readUInt32BE(6);
      length = high * 2 ** 32 + low;
      offset = 10;
    }
    if (length > MAX_MSG_BYTES) {
      closeClient(client, 1009, 'message too large');
      return;
    }
    const maskOffset = offset;
    if (masked) offset += 4;
    if (buf.length < offset + length) return;
    let payload = buf.subarray(offset, offset + length);
    if (masked) {
      const mask = buf.subarray(maskOffset, maskOffset + 4);
      const copy = Buffer.allocUnsafe(length);
      for (let i = 0; i < length; i++) copy[i] = payload[i] ^ mask[i & 3];
      payload = copy;
    }
    client.buffer = buf.subarray(offset + length);

    if (opcode === 0x8) {
      closeClient(client, 1000, 'bye');
      return;
    }
    if (opcode === 0x9) {
      sendFrame(client, 0xa, payload);
      continue;
    }
    if (opcode === 0xa) {
      client.alive = true;
      continue;
    }
    if (opcode === 0x0) {
      client.fragments.push(payload);
      if (!fin) continue;
      const full = Buffer.concat(client.fragments);
      client.fragments = [];
      const text = full.toString('utf8');
      if (client.fragmentOpcode === 0x1) handleMessage(client, text);
      continue;
    }
    if (opcode === 0x1 || opcode === 0x2) {
      if (!fin) {
        client.fragments = [payload];
        client.fragmentOpcode = opcode;
        continue;
      }
      handleMessage(client, payload.toString('utf8'));
      continue;
    }
    closeClient(client, 1002, 'unsupported opcode');
    return;
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith('/')) pathname += 'index.html';
  const full = normalize(join(STATIC_DIR, pathname));
  if (!full.startsWith(STATIC_DIR)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  let stat;
  try {
    stat = statSync(full);
  } catch {
    const fallback = join(STATIC_DIR, 'index.html');
    try {
      const body = statSync(fallback);
      res.writeHead(200, { 'content-type': MIME['.html'], 'content-length': body.size, 'cache-control': 'no-cache' });
      createReadStream(fallback).pipe(res);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
    return;
  }
  if (stat.isDirectory()) {
    res.writeHead(302, { location: pathname + '/' }).end();
    return;
  }
  const ext = extname(full).toLowerCase();
  const immutable = pathname.startsWith('/assets/') || pathname.startsWith('/art/');
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    etag: `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`,
    'x-content-type-options': 'nosniff',
  });
  createReadStream(full).pipe(res);
}

const server = createServer((req, res) => {
  const url = req.url ?? '/';
  if (url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, clients: clients.size, uptime: process.uptime() }));
    return;
  }
  if (url === '/metrics') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        rooms: rooms.size,
        clients: clients.size,
        memoryMb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
      }),
    );
    return;
  }
  serveStatic(req, res);
});

server.on('upgrade', onUpgrade);

setInterval(() => {
  for (const client of clients) {
    if (!client.alive) {
      closeClient(client, 1001, 'timeout');
      continue;
    }
    client.alive = false;
    sendFrame(client, 0x9, Buffer.alloc(0));
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.lastActive > ROOM_IDLE_MS) {
      if (room.host) closeClient(room.host, 1000, 'idle');
      if (room.guest) closeClient(room.guest, 1000, 'idle');
      rooms.delete(code);
      log('room expired', code);
    }
  }
}, 25_000);

server.listen(PORT, HOST, () => {
  log(`relay listening on http://${HOST}:${PORT} (static: ${STATIC_DIR})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log('shutting down', signal);
    for (const client of clients) closeClient(client, 1001, 'shutdown');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500);
  });
}
