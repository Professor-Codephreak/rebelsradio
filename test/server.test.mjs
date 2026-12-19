import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isPrivateAddress, openStream } from '../server/netguard.mjs';
import { IcyReader, parseStreamTitle, decodeText, probe } from '../server/nowplaying.mjs';
import { normalise, dedupe, toCompact, toMapJson, FLAG_HTTPS, FLAG_HLS } from '../server/ingest.mjs';
import { nameAgrees, searchName } from '../server/wiki.mjs';
import { encode, encodeDelta, simplify, labelPoint } from '../scripts/build-geo.mjs';
import { homePage, stationPage, sitemap, robots } from '../server/pages.mjs';

const listen = (handler) => new Promise((resolve) => {
  const srv = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(srv));
});
const allowLoopback = (ip) => ip !== '127.0.0.1';

test('netguard blocks private, loopback and special addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'ff02::1', '2002:7f00:1::', 'not-an-ip']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('openStream refuses private targets and bad schemes', async () => {
  await assert.rejects(openStream('http://127.0.0.1:9/'), { code: 'EBLOCKED' });
  await assert.rejects(openStream('http://[::1]:9/'), { code: 'EBLOCKED' });
  await assert.rejects(openStream('http://localhost:9/'), { code: 'EBLOCKED' });
  await assert.rejects(openStream('file:///etc/passwd'), { code: 'EBLOCKED' });
});

test('openStream follows redirects and re-checks every hop', async () => {
  const target = await listen((req, res) => res.end('audio'));
  const hop = await listen((req, res) => {
    const to = req.url === '/bad' ? 'http://127.0.0.2:9/' : `http://127.0.0.1:${target.address().port}/`;
    res.writeHead(302, { Location: to }).end();
  });
  const base = `http://127.0.0.1:${hop.address().port}`;
  try {
    const { res } = await openStream(`${base}/ok`, { guard: allowLoopback });
    assert.equal(res.statusCode, 200);
    res.destroy();
    await assert.rejects(openStream(`${base}/bad`, { guard: allowLoopback }), { code: 'EBLOCKED' });
  } finally { target.close(); hop.close(); }
});

test('ICY reader finds metadata across chunk boundaries', () => {
  const meta = Buffer.from("StreamTitle='Artist - Song';StreamUrl='';");
  const padded = Buffer.concat([meta, Buffer.alloc(Math.ceil(meta.length / 16) * 16 - meta.length)]);
  const stream = Buffer.concat([Buffer.alloc(10, 1), Buffer.from([0]), Buffer.alloc(10, 2), Buffer.from([padded.length / 16]), padded, Buffer.alloc(5, 3)]);
  for (const size of [1, 3, 7, stream.length]) {
    const reader = new IcyReader(10);
    const blocks = [];
    for (let o = 0; o < stream.length; o += size) blocks.push(...reader.push(stream.subarray(o, o + size)));
    assert.equal(blocks.length, 2, `chunk size ${size}`);
    assert.equal(blocks[0], '');
    assert.equal(parseStreamTitle(blocks[1]), 'Artist - Song');
  }
});

test('stream titles: quotes, empties and encodings', () => {
  assert.equal(parseStreamTitle("StreamTitle='Don't Stop';StreamUrl='x';"), "Don't Stop");
  assert.equal(parseStreamTitle("StreamTitle='It's; here';"), "It's; here");
  assert.equal(parseStreamTitle("StreamTitle='';"), null);
  assert.equal(parseStreamTitle("StreamTitle=' - ';"), null);
  assert.equal(parseStreamTitle('nothing'), null);
  assert.equal(decodeText(Buffer.from('Björk', 'utf8')), 'Björk');
  assert.equal(decodeText(Buffer.from('Björk', 'latin1')), 'Björk');
});

test('probe reads the title from a live ICY response', async () => {
  const meta = Buffer.alloc(32);
  meta.write("StreamTitle='Test - Tone';");
  const srv = await listen((req, res) => {
    assert.equal(req.headers['icy-metadata'], '1');
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'icy-metaint': '64', 'icy-name': 'Test FM' });
    res.write(Buffer.concat([Buffer.alloc(64), Buffer.from([2]), meta, Buffer.alloc(64)]));
  });
  try {
    const info = await probe(`http://127.0.0.1:${srv.address().port}/`, { guard: allowLoopback });
    assert.deepEqual({ title: info.title, supported: info.supported, name: info.name }, { title: 'Test - Tone', supported: true, name: 'Test FM' });
  } finally { srv.closeAllConnections(); srv.close(); }
});

const raw = (over = {}) => ({
  stationuuid: '11111111-2222-3333-4444-555555555555', name: '  Radio   One ', url_resolved: 'https://a.example/stream',
  homepage: 'javascript:alert(1)', favicon: 'http://a.example/i.png', tags: 'Jazz, jazz,soul,,a,b,c,d,e', countrycode: 'fr',
  state: 'Paris', language: 'french', codec: 'mp3', bitrate: 128, hls: 0, lastcheckok: 1, geo_lat: 48.85661, geo_long: 2.35222,
  votes: 5, clickcount: 9, ...over,
});

test('ingest normalises and rejects unusable records', () => {
  const s = normalise(raw());
  assert.equal(s.name, 'Radio One');
  assert.equal(s.cc, 'FR');
  assert.equal(s.home, '', 'non-http homepage dropped');
  assert.deepEqual(s.tags, ['jazz', 'soul', 'a', 'b', 'c', 'd']);
  assert.deepEqual([s.lat, s.lon], [48.8566, 2.3522]);
  assert.equal(normalise(raw({ lastcheckok: 0 })), null);
  assert.equal(normalise(raw({ geo_lat: 0, geo_long: 0 })), null);
  assert.equal(normalise(raw({ geo_lat: null })), null);
  assert.equal(normalise(raw({ geo_lat: 91 })), null);
  assert.equal(normalise(raw({ url_resolved: 'ftp://x/y', url: '' })), null);
  assert.equal(normalise(raw({ name: '   ' })), null);
});

test('ingest de-duplicates by stream and keeps the most listened-to', () => {
  const a = normalise(raw({ clickcount: 1 }));
  const b = normalise(raw({ stationuuid: '21111111-2222-3333-4444-555555555555', url_resolved: 'http://A.example/stream/', clickcount: 50, name: 'Copy' }));
  const c = normalise(raw({ stationuuid: '31111111-2222-3333-4444-555555555555', url_resolved: 'https://b.example/hls.m3u8', hls: 1, clickcount: 7, name: 'Other' }));
  const list = dedupe([a, b, c]);
  assert.deepEqual(list.map((s) => s.name), ['Copy', 'Other']);
  const compact = toCompact(list, 42);
  assert.equal(compact.n, 2);
  assert.deepEqual(compact.fl, [0, FLAG_HTTPS | FLAG_HLS]);
  assert.deepEqual(JSON.parse(JSON.stringify(compact)).name, ['Copy', 'Other']);
});

test('wikipedia name matching is strict', () => {
  assert.equal(searchName('Radio Paradise Main Mix (EU) 320k AAC'), 'Radio Paradise Main Mix');
  assert.deepEqual(nameAgrees('KEXP', 'KEXP'), { ok: true, exact: true });
  assert.equal(nameAgrees('KEXP 90.3 FM (128k)', 'KEXP-FM', ['KEXP 90.3 FM']).exact, true);
  assert.equal(nameAgrees('Radio Nova Lisboa', 'Radio Nova').ok, false);
  assert.equal(nameAgrees('FM', 'FM').ok, false);
});

test('geo encoding round-trips within one quantisation step', () => {
  const { buf, rings, points } = encode([[[-180, -90], [0, 0], [179.99, 45.5]], [[1, 1]]]);
  assert.deepEqual([rings, points], [1, 3]);
  assert.equal(buf.readUInt32LE(0), 1);
  assert.equal(buf.readUInt32LE(4), 3);
  const lon = buf.readInt16LE(8 + 8) / 32767 * 180, lat = buf.readInt16LE(8 + 10) / 32767 * 90;
  assert.ok(Math.abs(lon - 179.99) < 0.006 && Math.abs(lat - 45.5) < 0.003);
});

test('detail map format: steps decode back to the points, long steps are split', () => {
  const ring = [[-122.3321, 47.6062], [-122.3301, 47.6097], [-110, 47.6097], [179.9999, -89.9999]];
  const { buf, rings, points } = encodeDelta([ring]);
  assert.equal(rings, 1);
  assert.ok(points > ring.length, 'the 12 degree step needs intermediate points');
  let x = buf.readInt32LE(8), y = buf.readInt32LE(12);
  const seen = [[x / 1e4, y / 1e4]];
  for (let i = 1, o = 16; i < points; i++, o += 4) { x += buf.readInt16LE(o); y += buf.readInt16LE(o + 2); seen.push([x / 1e4, y / 1e4]); }
  assert.equal(buf.length, 16 + (points - 1) * 4);
  for (const [lon, lat] of ring) assert.ok(seen.some(([a, b]) => Math.abs(a - lon) < 1e-4 && Math.abs(b - lat) < 1e-4), `${lon},${lat}`);
});

test('simplify drops points on a straight run and keeps real corners', () => {
  const line = [[0, 0], [1, 0.0001], [2, 0], [2, 1], [2.0001, 2], [2, 3]];
  assert.deepEqual(simplify(line, 0.0015), [[0, 0], [2, 0], [2, 3]]);
  const tiny = [[0, 0], [0.0001, 0], [0.0001, 0.0001], [0, 0]];
  assert.equal(simplify(tiny, 0.0015, 4).length, 4, 'small islands are kept whole');
});

test('station map JSON is valid and keyed by id', () => {
  const list = dedupe([normalise(raw())]);
  const doc = JSON.parse(toMapJson(list, 1700000000000));
  assert.equal(doc.count, 1);
  assert.equal(doc.generated, '2023-11-14T22:13:20.000Z');
  const s = doc.stations['11111111-2222-3333-4444-555555555555'];
  assert.deepEqual([s.name, s.country, s.lat, s.stream], ['Radio One', 'FR', 48.8566, 'https://a.example/stream']);
});

test('a name is placed at the centre of the largest part of a shape', () => {
  const square = (x, y, size) => [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]];
  const c = labelPoint({ type: 'MultiPolygon', coordinates: [square(100, 50, 1), square(10, 20, 4)] });
  assert.deepEqual([c.lon, c.lat], [12, 22]);
  assert.equal(labelPoint({ type: 'Point', coordinates: [0, 0] }), null);
});

test('station pages carry their own tags and escape what stations send', () => {
  const template = '<head><!--head:start--><title>x</title><!--head:end--></head><body><!--about--></body>';
  const s = { id: '42c0308b-908d-4243-92e5-05d658ecb781', name: 'Radio <b>"Uno"</b> & $1', cc: 'AR', place: 'Salta', lat: -24.8, lon: -65.4,
    tags: ['folk', '</script><script>alert(1)</script>'], lang: 'spanish', home: 'https://uno.example/', icon: 'http://insecure.example/logo.png' };
  const html = stationPage(template, s, 'https://radio.example');
  assert.match(html, /<title>Radio &lt;b&gt;&quot;Uno&quot;&lt;\/b&gt; &amp; \$1, Salta, Argentina: listen live \| RebelsRadio<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/radio\.example\/station\/42c0308b-908d-4243-92e5-05d658ecb781">/);
  assert.match(html, /"@type":"RadioStation"/);
  assert.ok(!html.includes('<b>') && !html.includes('<script>alert'), 'station text is never markup');
  assert.ok(!html.includes('insecure.example'), 'only https logos are published');
  assert.match(html, /<article class="sr" id="about">/);

  const home = homePage(template, 'https://radio.example', 25101);
  assert.match(home, /more than 25,000 live radio stations/);
  assert.ok(!home.includes('noindex') && !home.includes('<!--about-->'));
  assert.match(homePage(template, 'https://radio.example', 0, { missing: true }), /noindex/);

  const map = sitemap([s], 'https://radio.example', Date.UTC(2026, 0, 2));
  assert.match(map, /<loc>https:\/\/radio\.example\/station\/42c0308b-908d-4243-92e5-05d658ecb781<\/loc><lastmod>2026-01-02<\/lastmod>/);
  assert.match(robots('https://radio.example'), /Sitemap: https:\/\/radio\.example\/sitemap\.xml/);
});
