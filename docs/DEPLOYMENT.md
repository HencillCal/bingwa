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
git pull                     # source + public assets
pnpm install --prod --frozen-lockfile   # only when dependencies change
# from the development machine:
#   pnpm build
#   scp -P 30380 dist/index.js ubuntu@37.187.155.95:~/bingwa/dist/index.js
#   scp -r -P 30380 dist/public ubuntu@37.187.155.95:~/bingwa/dist/
sudo systemctl restart bingwa
systemctl status bingwa --lines=0
curl -sS http://127.0.0.1:3100/api/executor/version
```

`dist/` is gitignored, so the build is copied to the host rather than built there (the 1 vCPU box should not run `vite build`). The server bundle externalises packages, so `node_modules` must be present — `pnpm install --prod` is enough because `server/_core/vite.ts` loads `vite` and `vite.config.ts` only at runtime, in development.

## Logs and state

```bash
sudo journalctl -u bingwa -n 100 --no-pager
sudo systemctl restart bingwa
sudo nginx -t && sudo systemctl reload nginx
```

## HTTPS

`bingwa.jinwiiltech.co.uk` is not in DNS yet. The zone `jinwiiltech.co.uk` is on Cloudflare
(`kurt.ns.cloudflare.com`, `jo.ns.cloudflare.com`). Add an `A` record `bingwa` → `37.187.155.95`,
then:

```bash
sudo certbot --nginx -d bingwa.jinwiiltech.co.uk
```

With the record proxied, keep Cloudflare SSL mode at **Full (strict)** once the certificate exists,
or **Flexible** only until then. HTTP-01 validation passes through the proxy on port 80.

## Verification performed

- `GET /` via nginx returns 200 with `<title>Bingwa Multi-Tenant Commerce</title>`; `/login` returns 200; hashed assets return 200.
- Sign-up on the host against TiDB returned 201 (`userId` 1), login returned 200 with a session cookie, `auth.me` returned the account, and `admin.sellers` returned 403 for a non-owner. The test account, storefront and membership were deleted afterwards; TiDB holds 0 users.
- `GET /api/executor/version` reports `0.2.8` / `10` with `apkUrl` `https://bingwa.jinwiiltech.co.uk/api/executor/apk`; the APK endpoint returns 3,097,164 bytes.
