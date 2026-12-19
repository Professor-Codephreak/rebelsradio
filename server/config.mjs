import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  root,
  publicDir: path.join(root, 'public'),
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 8787),
  // The public address, used in canonical links, link previews and the sitemap.
  siteUrl: (process.env.SITE_URL || 'https://radio.pythai.net').replace(/\/+$/, ''),
  // Sent to the station directory, to stations and to Wikimedia. Wikimedia asks
  // for a contact URL or address here; set APP_UA in production.
  userAgent: process.env.APP_UA || 'globe-radio/0.1',
  // Set to 1 behind nginx so the listener's address is read from X-Forwarded-For.
  trustProxy: process.env.TRUST_PROXY === '1',
  ingestEveryMs: 24 * 3600 * 1000,
  relayMaxTotal: Number(process.env.RELAY_MAX || 60),
  relayMaxPerIp: Number(process.env.RELAY_MAX_PER_IP || 3),
  relayMaxMs: 6 * 3600 * 1000,
};
