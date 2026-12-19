// Audio relay for http-only streams, which an https page is not allowed to
// play directly. Takes a station from our own list (never a URL from the
// listener), so it cannot be used to fetch arbitrary addresses.
import { openStream } from './netguard.mjs';
import { config } from './config.mjs';

let total = 0;
const perIp = new Map();

const AUDIO_TYPE = /^(audio\/|application\/(ogg|octet-stream|x-mpegurl|vnd\.apple\.mpegurl))/i;

export function relayStats() { return { total, listeners: perIp.size }; }

export async function relay(req, res, station, ip, opts = {}) {
  if (total >= config.relayMaxTotal) return fail(res, 503, 'The relay is full. Try again in a minute.');
  if ((perIp.get(ip) || 0) >= config.relayMaxPerIp) return fail(res, 429, 'Too many streams open from this address.');

  total++;
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  let upstream = null;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(cap);
    total--;
    const n = (perIp.get(ip) || 1) - 1;
    if (n <= 0) perIp.delete(ip); else perIp.set(ip, n);
    upstream?.destroy();
  };
  const cap = setTimeout(() => { release(); res.destroy(); }, config.relayMaxMs);
  res.on('close', release);

  try {
    const opened = await openStream(station.url, {
      headers: { 'User-Agent': config.userAgent, Accept: '*/*', 'Icy-MetaData': '0' },
      timeoutMs: 10000,
      ...opts,
    });
    upstream = opened.res;
    if (released) return upstream.destroy();
    const type = String(upstream.headers['content-type'] || 'audio/mpeg').split(';')[0].trim();
    if (upstream.statusCode !== 200 || !AUDIO_TYPE.test(type)) {
      release();
      return fail(res, 502, 'The station did not answer with audio.');
    }
    res.writeHead(200, {
      'Content-Type': type === 'application/octet-stream' ? 'audio/mpeg' : type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    upstream.on('error', () => { release(); res.destroy(); });
    upstream.on('end', release);
    upstream.pipe(res);
  } catch (err) {
    release();
    fail(res, err.code === 'EBLOCKED' ? 403 : 502, err.code === 'EBLOCKED' ? 'This stream address is not allowed.' : 'The station could not be reached.');
  }
}

function fail(res, status, message) {
  if (res.headersSent || res.destroyed) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error: message }));
}
