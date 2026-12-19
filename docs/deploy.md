# Deploying RebelsRadio to a VPS

The service unit and the nginx and Apache site files are in [`deploy/`](../deploy/).

Needs: Node 20 or newer, nginx, certbot, and a DNS `A` (and `AAAA`, if the
VPS has IPv6) record for `radio.pythai.net` pointing at the server.
There is nothing to `npm install`.

```sh
# 1. Code and a dedicated user
sudo useradd --system --home /opt/rebelsradio --shell /usr/sbin/nologin rebelsradio
sudo mkdir -p /opt/rebelsradio
sudo rsync -a --delete --exclude data --exclude .git ./ /opt/rebelsradio/
sudo chown -R root:root /opt/rebelsradio

# 2. Service (creates /var/lib/rebelsradio for the station list and caches)
sudo cp deploy/rebelsradio.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now rebelsradio
curl -s localhost:8787/api/health        # {"ok":true,"stations":25000+,...}

# 3. nginx + certificate
sudo cp deploy/nginx.conf /etc/nginx/sites-available/radio.pythai.net
sudo ln -s ../sites-available/radio.pythai.net /etc/nginx/sites-enabled/
sudo certbot certonly --webroot -w /var/www/html -d radio.pythai.net
sudo nginx -t && sudo systemctl reload nginx
```

**As deployed (December 2026):** radio.pythai.net runs on the pythai VPS
(168.231.126.58) from `/opt/rebelsradio` as `rebelsradio.service` on port
8797 (8787 was taken), behind Apache. The site files are
`/etc/apache2/sites-available/radio.pythai.net.conf` and
`radio.pythai.net-le-ssl.conf`; the certificate came from
`certbot --apache -d radio.pythai.net -d www.radio.pythai.net` and renews
with the server's other certificates. DNS: `radio` is an A record to the VPS
(it was an ALIAS to Hostinger's CDN), and `www.radio` redirects to it.

On a server that runs Apache instead of nginx, use `deploy/apache.conf` in
place of step 3's nginx file (`a2enmod proxy proxy_http headers ssl rewrite`,
`a2ensite radio.pythai.net`). If port 8787 is already taken on the server,
change `PORT` in the unit file and the port in the proxy lines to match.

The first start downloads the station list (about a minute); after that it
refreshes itself every 24 hours and keeps the previous list if a refresh fails.

`public/geo/*.bin` (the map, overview and 1:10m detail) is committed build
output. Regenerate it with `npm run geo` only if you want newer Natural Earth
data; the build downloads about 100 MB and takes a minute or two.

## Updating

```sh
sudo rsync -a --delete --exclude data --exclude .git ./ /opt/rebelsradio/
sudo systemctl restart rebelsradio
```

From a working copy on another machine, the live site is updated with:

```sh
rsync -a --delete --exclude data --exclude .git --exclude .claude \
  --exclude /stations.json --exclude node_modules ./ root@168.231.126.58:/opt/rebelsradio/
ssh root@168.231.126.58 'chown -R root:root /opt/rebelsradio && systemctl restart rebelsradio'
curl -s https://radio.pythai.net/api/health
```

A restart takes a few seconds; the log line `static files ready` means the
map files are compressed and pages are fast again.

Listeners on a relayed stream are cut off by a restart and reconnect when
they press Listen again. Logs: `journalctl -u rebelsradio -f`.

## Settings (environment variables)

| Name | Default | Meaning |
|---|---|---|
| `PORT`, `HOST` | `8787`, `127.0.0.1` | Where Node listens. |
| `SITE_URL` | `https://radio.pythai.net` | Public address, used in canonical links, link previews, `robots.txt` and the sitemap. |
| `DATA_DIR` | `./data` | Station list and Wikipedia cache. |
| `TRUST_PROXY` | off | Set to `1` behind nginx so limits apply per listener. |
| `APP_UA` | `globe-radio/0.1` | How the server identifies itself to the station directory, stations and Wikimedia. Wikimedia throttles anonymous callers hard; give a contact URL. |
| `RELAY_MAX`, `RELAY_MAX_PER_IP` | `60`, `3` | Caps on simultaneous relayed (http-only) streams. |

## Bandwidth

Only http-only stations (about one in ten) pass through the server; a
listener on one uses roughly 60 MB an hour at 128 kbps. `RELAY_MAX=60` bounds
the worst case at about 1 MB/s. Everything else streams straight from the
station to the listener.
