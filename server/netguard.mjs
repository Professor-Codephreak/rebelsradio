// Outbound request guard. Everything the server fetches on a listener's behalf
// (stream probes, the relay) goes through openStream(), which refuses
// loopback, private and otherwise non-public addresses, including after
// redirects and at DNS resolution time (so a hostname cannot be re-pointed
// between the check and the connection).
import net from 'node:net';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';

function v4Blocked(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

// Expand an IPv6 literal to eight 16-bit groups, or null if malformed.
function expandV6(input) {
  let ip = input.split('%')[0];
  const lastColon = ip.lastIndexOf(':');
  if (ip.includes('.')) {
    const v4 = ip.slice(lastColon + 1).split('.').map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    ip = ip.slice(0, lastColon + 1) +
      ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...tail].map((g) => parseInt(g, 16));
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null;
  return groups;
}

function v6Blocked(ip) {
  const g = expandV6(ip);
  if (!g) return true;
  const embedded = () => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  if (g.slice(0, 5).every((x) => x === 0)) {
    if (g[5] === 0xffff) return v4Blocked(embedded()); // ::ffff:a.b.c.d
    if (g[5] === 0) return true; // ::, ::1 and the deprecated v4-compatible range
  }
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4Blocked(embedded()); // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x2002) return v4Blocked(`${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}`); // 6to4
  return false;
}

/** True when the address must not be contacted on a listener's behalf. */
export function isPrivateAddress(ip) {
  const fam = net.isIP(ip.split('%')[0]);
  if (fam === 4) return v4Blocked(ip);
  if (fam === 6) return v6Blocked(ip);
  return true;
}

export class BlockedError extends Error {
  constructor(msg) { super(msg); this.code = 'EBLOCKED'; }
}

function guardedLookup(guard) {
  return (hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!addrs.length) return cb(new Error('no address'));
      if (addrs.some((a) => guard(a.address))) return cb(new BlockedError('address not allowed'));
      if (options.all) cb(null, addrs);
      else cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

/**
 * Open a GET to `url`, following redirects, with every hop checked.
 * Resolves with { res, url } once response headers arrive; the caller owns
 * the response stream and must destroy it.
 */
export function openStream(url, opts = {}) {
  const { headers = {}, timeoutMs = 10000, maxRedirects = 5, guard = isPrivateAddress } = opts;
  const lookup = guardedLookup(guard);

  const hop = (target, left) => new Promise((resolve, reject) => {
    let u;
    try { u = new URL(target); } catch { return reject(new BlockedError('bad url')); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new BlockedError('bad scheme'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && guard(host)) return reject(new BlockedError('address not allowed'));

    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { headers, lookup, agent: false });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.on('response', (res) => {
      req.setTimeout(0);
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.destroy();
        if (left <= 0) return reject(new Error('too many redirects'));
        let next;
        try { next = new URL(loc, u).href; } catch { return reject(new BlockedError('bad redirect')); }
        return resolve(hop(next, left - 1));
      }
      resolve({ res, url: u.href });
    });
  });

  return hop(url, maxRedirects);
}
