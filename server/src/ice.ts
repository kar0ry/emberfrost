import { createHmac } from 'node:crypto';

export const DEFAULT_STUN_URLS = [
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function parseTurnUrls(env: Record<string, string | undefined>): string[] {
  const explicit = env.TURN_URLS?.trim();
  if (explicit) {
    return explicit
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const host = env.TURN_HOST?.trim();
  if (host) {
    const port = env.TURN_PORT?.trim() || '3478';
    return [`turn:${host}:${port}?transport=udp`, `turn:${host}:${port}?transport=tcp`];
  }
  return [];
}

export function isTurnConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return parseTurnUrls(env).length > 0 && Boolean(env.TURN_SECRET?.trim());
}

export function buildIceServers(
  tag: string,
  env: Record<string, string | undefined> = process.env,
  nowSec = Math.floor(Date.now() / 1000),
): IceServerConfig[] {
  const stunRaw = env.STUN_URLS?.trim();
  const stunUrls = stunRaw
    ? stunRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_STUN_URLS;

  const servers: IceServerConfig[] = [];
  if (stunUrls.length > 0) {
    servers.push({ urls: stunUrls });
  }

  const secret = env.TURN_SECRET?.trim() ?? '';
  const turnUrls = parseTurnUrls(env);
  if (turnUrls.length > 0 && secret) {
    const rawTtl = Number(env.TURN_TTL_SEC ?? 3600);
    const ttl = Number.isFinite(rawTtl) ? Math.max(60, Math.min(86400, Math.floor(rawTtl))) : 3600;
    const expiry = nowSec + ttl;
    const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'peer';
    const username = `${expiry}:${safeTag}`;
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    servers.push({ urls: turnUrls, username, credential });
  }

  return servers;
}
