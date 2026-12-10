# Production deployment

Host: `jinwiiltech` (Ubuntu 24.04.5 LTS, 1 vCPU, 1.9 GB RAM, 2 GB swap) at `37.187.155.95`.
SSH: port `30380`, user `ubuntu` (password auth enabled; key `~/.ssh/bingwa_vps`, comment `bingwa-deploy`).

| Piece | Value |
| --- | --- |
| App directory | `/home/ubuntu/bingwa` |
| Process | `systemd` unit `bingwa.service`, `node dist/index.js` as `ubuntu` |
| Internal port | `127.0.0.1:3100` (port 3000 is taken by the StudyPilot container) |
| Reverse proxy | nginx site `bingwa` → `127.0.0.1:3100`, host `bingwa.jinwiiltech.co.uk` |
| Environment | `/home/ubuntu/bingwa/.env` (mode 600, not in git) |
| Database | TiDB Cloud Starter, `gateway01.eu-central-1.prod.aws.tidbcloud.com:4000/bingwa` |
| APK | `apks/bingwa-executor.apk` in the repo; published at `/api/executor/apk` |

The existing `studypilot` (Docker, 127.0.0.1:3000) and `mdownloader` nginx sites are unrelated and unchanged.

## Redeploy

```bash
ssh -p 30380 ubuntu@37.187.155.95
cd ~/bingwa
git pull                     # source (dist/ is gitignored, so it is not pulled)
# from the development machine: build, then copy the client as a tarball
#   pnpm build
#   tar -czf /tmp/public-<sha>.tar.gz -C dist public
#   scp -P 30380 /tmp/public-<sha>.tar.gz ubuntu@37.187.155.95:/tmp/
# on the host: back up dist/public + dist/index.js, replace dist/public,
# then rebuild the server bundle from the pulled source (the VPS
# node_modules has no vite/esbuild binaries, so build it with npx):
#   tar -xzf /tmp/public-<sha>.tar.gz -C dist
#   npx -y esbuild@0.25.5 server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist
#   sha256sum dist/index.js   # must match the local build exactly
sudo systemctl restart bingwa
systemctl status bingwa --lines=0
curl -sS http://127.0.0.1:3100/api/executor/version
```

Current live state (Phase 29, 2026-12-11): executor 0.4.3 / code 20, APK 3,139,302 bytes, sha256 `0110a0844b4f06d65976eb361dcecef5168d8b3794250266e49c438fa8e882b8`; migration 0026 applied (`__drizzle_migrations` 27 rows).

`dist/` is gitignored, so the build is copied to the host rather than built there (the 1 vCPU box should not run `vite build`). The server bundle externalises packages, so `node_modules` must be present — `pnpm install --prod` is enough because `server/_core/vite.ts` loads `vite` and `vite.config.ts` only at runtime, in development.

## Publishing a new executor build

The platform address is compiled into the app, so every release must name this host. Bump `versionCode`/`versionName` in `android-executor/app/build.gradle.kts` and the `EXECUTOR_VERSION_*` values together.

```bash
cd android-executor
./gradlew assembleDebug --no-daemon -PbingwaServerUrl=https://bingwa.jinwiiltech.co.uk
cp app/build/outputs/apk/debug/app-debug.apk ../apks/bingwa-executor.apk
# verify before uploading
"$ANDROID_HOME/build-tools/35.0.1/aapt" dump badging ../apks/bingwa-executor.apk | head -1
unzip -p ../apks/bingwa-executor.apk classes.dex | grep -a -c 'https://bingwa.jinwiiltech.co.uk'
```

On the host, replace `apks/bingwa-executor.apk`, set `EXECUTOR_VERSION_NAME` / `EXECUTOR_VERSION_CODE` in `.env`, and restart `bingwa`. Phones only see the update when the published `versionCode` is higher than the installed one; a phone that was pointed at another address keeps that override in its preferences, so check **Profile → Platform address** on such devices.

The shop shell (`android-webapp`, `apks/bingwa-web.apk`) takes the same flag. With a compiled address it hides its address bar and opens the site directly; without one it keeps the bar for pointing the phone at a dev server. Its website download was removed 2026-12-05 (Phase 23 follow-up): the executor app already opens the shop, so the separate shop-app download was redundant. The `android-webapp` source and `apks/bingwa-web.apk` still exist if it is ever wanted back.

## Logs and state

```bash
sudo journalctl -u bingwa -n 100 --no-pager
sudo systemctl restart bingwa
sudo nginx -t && sudo systemctl reload nginx
```

## DNS and HTTPS

`bingwa.jinwiiltech.co.uk` is an `A` record to `37.187.155.95` **proxied** through Cloudflare
(zone nameservers `kurt.ns.cloudflare.com`, `jo.ns.cloudflare.com`), so public DNS answers with
Cloudflare's addresses and the VPS IP is not published.

The origin has a Let's Encrypt certificate (`/etc/letsencrypt/live/bingwa.jinwiiltech.co.uk/`),
issued 2026-11-22 with `certbot --nginx`, renewed automatically by `certbot.timer`. The vhost
listens on 80 **and** 443 and proxies both, because Cloudflare announces the client scheme in
`X-Forwarded-Proto`; `/etc/nginx/conf.d/forwarded-proto.conf` maps it to `$forwarded_proto` so the
app sees HTTPS even when Cloudflare connects to the origin on port 80.

Keep Cloudflare **SSL/TLS → Overview** at **Full (strict)**. Flexible also works but sends
traffic from Cloudflare to the VPS unencrypted, and any origin-level HTTP→HTTPS redirect loops
forever under Flexible. Do not add `return 301 https://…` to the origin vhost; Edge Certificates →
**Always Use HTTPS** already redirects visitors.

```bash
sudo certbot renew --dry-run          # confirm renewal still passes through the proxy
```

## Verification performed

- `GET /` via nginx returns 200 with `<title>Bingwa Multi-Tenant Commerce</title>`; `/login` returns 200; hashed assets return 200.
- Sign-up on the host against TiDB returned 201 (`userId` 1), login returned 200 with a session cookie, `auth.me` returned the account, and `admin.sellers` returned 403 for a non-owner. The test account, storefront and membership were deleted afterwards; TiDB holds 0 users.
- `GET /api/executor/version` reports `0.2.9` / `11` with `apkUrl` `https://bingwa.jinwiiltech.co.uk/api/executor/apk`; the APK endpoint returns 3,097,176 bytes.

## Notes from 2026-11-22

- The VPS was rebooted and its SSH host keys were regenerated; `known_hosts` had to be refreshed. Files, the systemd unit and the TiDB connection survived.
- `studypilot` owns port 443 on the host with a self-signed certificate (`CN=study.jinwiiltech.co.uk`). Certificate selection is by SNI, so the Bingwa vhost is unaffected; do not point Bingwa at port 443 without SNI.
- Cloudflare's proxy was briefly serving a `308` redirect to the same URL while the origin was mid-change; it cleared once the vhost and certificate were in place. If it returns, check that the origin answers on both 80 and 443 and that no origin-level HTTPS redirect exists.

## White screen after deploy (2026-11-23)

The first production build shipped `wouter` inside the `react` rollup chunk. `wouter` imports from the large `vendor` chunk, so `react` and `vendor` imported each other; at runtime `vendor` evaluated first and threw `TypeError: Cannot read properties of undefined (reading 'createContext')`, leaving `#root` empty (the page looked white, API calls still worked).

- Fix: `manualChunks` in `vite.config.ts` keeps only `react`/`react-dom`/`scheduler` in the `react` chunk so it stays a leaf, and `wouter` falls into `vendor`.
- Check after any chunking change: the `react-*.js` chunk must contain no `from"./<other-chunk>-*.js"` imports, and `vendor-*.js` may import `react` but nothing may import `vendor` from `react`.
- Rebuild with `./node_modules/.bin/vite build`; if Windows reports `EPERM` on `dist/public/assets`, delete `dist/public` first (a stale handle from Explorer or an antivirus scan blocks the empty-out step).
- Deploy only `dist/public` for a client-only change: `tar czf` the folder, upload, `rm -rf dist/public` on the host, untar, `sudo systemctl restart bingwa`.
- Verified: served HTML references the new hashed chunks, `#root` holds ~30 KB of markup on `/`, `/login` renders the email/password form, console is clean, and `/api/executor/version` + APK still return 200.
