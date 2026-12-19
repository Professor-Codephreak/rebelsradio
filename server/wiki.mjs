// Station background from Wikidata + Wikipedia. A match is only reported when
// the entry is a radio station or broadcaster, its name agrees with the
// station's, and its country agrees too. Results, including "no match", are
// cached on disk.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.mjs';

const TTL = 30 * 24 * 3600 * 1000;
const WD = 'https://www.wikidata.org/w/api.php';
const inflight = new Map();

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');

/** Strip decorations directories add to names: "(128k)", "[AAC]", "- HD". */
export function searchName(name) {
  return String(name)
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(/\b\d{2,3}\s?k(bps|b)?\b/gi, ' ')
    .replace(/\b(aac\+?|mp3|ogg|opus|hd|hq|live stream|stream)\b/gi, ' ')
    .replace(/[\s\-–|:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameAgrees(stationName, label, aliases = []) {
  const a = norm(searchName(stationName));
  if (a.length < 3) return { ok: false, exact: false };
  for (const cand of [label, ...aliases]) {
    const b = norm(cand || '');
    if (!b) continue;
    if (a === b) return { ok: true, exact: true };
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    if (short.length >= 5 && long.includes(short) && short.length / long.length >= 0.75) return { ok: true, exact: false };
  }
  return { ok: false, exact: false };
}

// Wikimedia throttles bursts, so calls go out one at a time with a gap, and a
// "slow down" answer is honoured and retried.
const GAP_MS = 1100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let queue = Promise.resolve();
let waiting = 0;

function getJson(url) {
  if (waiting > 40) return Promise.reject(new Error('lookup queue is full'));
  waiting++;
  const run = async () => {
    try {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(url, {
          headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) return await res.json();
        await res.arrayBuffer().catch(() => {});
        if (res.status !== 429 || attempt >= 2) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
        await sleep(Math.min(15, Number(res.headers.get('retry-after')) || 5) * 1000 + 250);
      }
    } finally {
      waiting--;
      await sleep(GAP_MS);
    }
  };
  const job = queue.then(run);
  queue = job.catch(() => {});
  return job;
}

const wd = (params) => getJson(`${WD}?${new URLSearchParams({ format: 'json', ...params })}`);
const values = (entity, prop) => (entity.claims?.[prop] || [])
  .filter((c) => c.rank !== 'deprecated')
  .map((c) => c.mainsnak?.datavalue?.value)
  .filter((v) => v !== undefined);
const qid = (unitUrl) => /Q\d+$/.exec(String(unitUrl || ''))?.[0];

async function lookup(station) {
  const term = searchName(station.name);
  if (norm(term).length < 3) return { match: false };

  const found = await wd({ action: 'wbsearchentities', search: term, language: 'en', uselang: 'en', type: 'item', limit: '8' });
  const ids = (found.search || []).map((s) => s.id);
  if (!ids.length) return { match: false };

  const got = await wd({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|descriptions|claims|sitelinks', languages: 'en', sitefilter: 'enwiki' });

  const candidates = [];
  for (const id of ids) {
    const e = got.entities?.[id];
    if (!e) continue;
    const description = e.descriptions?.en?.value || '';
    const isRadio = values(e, 'P31').some((v) => v.id === 'Q14350') || /\bradio\b|broadcast/i.test(description);
    if (!isRadio) continue;
    const agree = nameAgrees(station.name, e.labels?.en?.value, (e.aliases?.en || []).map((a) => a.value));
    if (!agree.ok) continue;
    candidates.push({ e, description, agree, countries: values(e, 'P17').map((v) => v.id) });
  }
  if (!candidates.length) return { match: false };

  // One more call resolves countries (to ISO codes) and the labels we display.
  const refs = new Set();
  for (const c of candidates) {
    c.countries.forEach((id) => refs.add(id));
    values(c.e, 'P127').slice(0, 2).forEach((v) => refs.add(v.id));
    values(c.e, 'P2144').slice(0, 1).forEach((v) => { const u = qid(v.unit); if (u) refs.add(u); });
  }
  const refEntities = refs.size
    ? (await wd({ action: 'wbgetentities', ids: [...refs].slice(0, 50).join('|'), props: 'labels|claims', languages: 'en' })).entities || {}
    : {};
  const label = (id) => refEntities[id]?.labels?.en?.value || '';
  const iso = (id) => values(refEntities[id] || {}, 'P297')[0] || '';

  const chosen = candidates.find((c) => {
    if (c.countries.length) return c.countries.some((id) => iso(id).toUpperCase() === station.cc);
    return c.agree.exact; // no country on record: only an exact name is trusted
  });
  if (!chosen) return { match: false };

  const e = chosen.e;
  const out = {
    match: true,
    qid: e.id,
    label: e.labels?.en?.value || station.name,
    description: chosen.description,
    wikidataUrl: `https://www.wikidata.org/wiki/${e.id}`,
  };
  const owners = values(e, 'P127').slice(0, 2).map((v) => label(v.id)).filter(Boolean);
  if (owners.length) out.owner = owners.join(', ');
  const inception = values(e, 'P571')[0]?.time;
  const year = inception && /^[+-](\d{4})/.exec(inception)?.[1];
  if (year && year !== '0000') out.founded = year;
  const freq = values(e, 'P2144')[0];
  if (freq?.amount) {
    const unit = label(qid(freq.unit));
    out.frequency = `${String(freq.amount).replace(/^\+/, '')}${unit ? ` ${unit}` : ''}`;
  }
  const site = values(e, 'P856')[0];
  if (typeof site === 'string' && /^https?:\/\//.test(site)) out.website = site;

  const title = e.sitelinks?.enwiki?.title;
  if (title) {
    try {
      const sum = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
      if (sum.type !== 'disambiguation' && sum.extract) {
        out.extract = String(sum.extract).slice(0, 1200);
        out.wikipediaUrl = sum.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
        const thumb = sum.thumbnail?.source;
        if (typeof thumb === 'string' && thumb.startsWith('https://upload.wikimedia.org/')) out.image = thumb;
      }
    } catch { /* the Wikidata facts still stand */ }
  }
  return out;
}

export async function wikiFor(station, dataDir = config.dataDir) {
  const dir = path.join(dataDir, 'wiki');
  const file = path.join(dir, `${station.id}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Date.now() - cached.t < TTL && cached.name === station.name) return cached.data;
  } catch { /* not cached */ }

  if (inflight.has(station.id)) return inflight.get(station.id);
  const job = (async () => {
    const data = await lookup(station);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, JSON.stringify({ t: Date.now(), name: station.name, data }));
    return data;
  })().finally(() => inflight.delete(station.id));
  inflight.set(station.id, job);
  return job;
}
