// What search engines and link previews read: the page for one station
// (/station/<id>), the home page's own description, robots.txt and the sitemap.
// index.html carries a home-page block between <!--head:start--> and
// <!--head:end-->; here it is rewritten for the address being served.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ld = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (cc) => { try { return regions.of(cc) || cc; } catch { return cc || ''; } };
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export const SITE_NAME = 'RebelsRadio';
export const TAGLINE = 'Travel the world of radio';

function head({ title, description, url, site, type = 'website', extra = '' }) {
  const image = `${site}/og.png`;
  return `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${image}">
<meta property="og:image:secure_url" content="${image}">
<meta property="og:image:type" content="image/png">
<meta property="og:locale" content="en_US">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="A globe at night, lit with radio stations">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${image}">
${extra}`;
}

const fill = (template, headHtml, aboutHtml = '') => template
  .replace(/<!--head:start-->[\s\S]*?<!--head:end-->/, () => `<!--head:start-->\n${headHtml}\n<!--head:end-->`)
  .replace('<!--about-->', () => aboutHtml);

export function homePage(template, site, count, { missing = false } = {}) {
  const title = `${SITE_NAME}: ${TAGLINE.toLowerCase()}`;
  const many = count ? `${(Math.floor(count / 1000) * 1000).toLocaleString('en')} live radio stations` : 'live radio stations';
  const description = `${TAGLINE}. Spin the globe and listen to more than ${many} from every corner of the earth, with what is playing now.`;
  const extra = [
    missing ? '<meta name="robots" content="noindex">' : '',
    ld({ '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, alternateName: 'Rebels Radio', url: `${site}/`, description }),
    ld({
      '@context': 'https://schema.org', '@type': 'WebApplication', name: SITE_NAME, url: `${site}/`, description,
      applicationCategory: 'MultimediaApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript and WebGL2',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    }),
  ].filter(Boolean).join('\n');
  return fill(template, head({ title, description, url: `${site}/`, site, extra }));
}

export function stationPage(template, s, site) {
  const country = countryName(s.cc);
  const where = s.place && s.place.toLowerCase() !== country.toLowerCase() ? `${s.place}, ${country}` : country || s.place || '';
  const url = `${site}/station/${s.id}`;
  const styles = s.tags.slice(0, 6).join(', ');
  const title = clip(`${s.name}${where ? `, ${where}` : ''}: listen live | ${SITE_NAME}`, 110);
  const description = clip(`Listen live to ${s.name}${where ? ` from ${where}` : ''}${styles ? ` (${styles})` : ''}. See what is playing now and find the stations around it on the ${SITE_NAME} globe.`, 200);
  const station = {
    '@context': 'https://schema.org', '@type': 'RadioStation', name: s.name, url,
    geo: { '@type': 'GeoCoordinates', latitude: s.lat, longitude: s.lon },
  };
  if (where) station.address = { '@type': 'PostalAddress', ...(s.place ? { addressLocality: s.place } : {}), ...(s.cc ? { addressCountry: s.cc } : {}) };
  if (/^https:\/\//i.test(s.home || '')) station.sameAs = s.home;
  if (/^https:\/\//i.test(s.icon || '')) station.logo = s.icon;
  const crumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: SITE_NAME, item: `${site}/` },
      { '@type': 'ListItem', position: 2, name: s.name, item: url },
    ],
  };
  // The same facts the station card shows once the page's script runs.
  const about = `<article class="sr" id="about">
<h2>${esc(s.name)}</h2>
<p>Live radio${where ? ` from ${esc(where)}` : ''}.${styles ? ` Styles: ${esc(styles)}.` : ''}${s.lang ? ` Language: ${esc(s.lang.replace(/,/g, ', '))}.` : ''}</p>
<p><a href="/">${SITE_NAME}: ${TAGLINE.toLowerCase()}</a></p>
</article>`;
  return fill(template, head({ title, description, url, site, type: 'music.radio_station', extra: `${ld(station)}\n${ld(crumbs)}` }), about);
}

export const robots = (site) => `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${site}/sitemap.xml\n`;

export function sitemap(list, site, v) {
  const day = new Date(v || Date.now()).toISOString().slice(0, 10);
  const urls = [`<url><loc>${site}/</loc><lastmod>${day}</lastmod><priority>1.0</priority></url>`];
  for (const s of list) urls.push(`<url><loc>${site}/station/${s.id}</loc><lastmod>${day}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
