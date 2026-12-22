# Putting it online

One time, about an hour, **in this order**: the sign-in goes in before anything it protects.

```
person -> Access (house.deyan.uk) -> Cloudflare Worker -> Access (house-api.deyan.uk)
       -> the dashboard's tunnel -> house-api container on the Pi -> SSD
```

## 1. GitHub

The repository is **public**. The Revit model is in it; `.env`, documents, room scans and videos never
are. Check `git status` before every commit.

## 2. Cloudflare sign-in (Zero Trust)

Note four values for step 3: two AUD tags, the client ID, and the client secret (shown once; keep it
in a password manager).

1. **Service token:** Access → Service credentials → Service Tokens → Create, name `house-website`.
   Note its expiry date: when it runs out, documents stop loading.
2. **House:** Access → Applications → Add → Self-hosted. Hostname `house.deyan.uk`, no path. Policy
   *Allow*, Include → Emails → you and the family. Copy its AUD tag.
3. **House API:** another self-hosted application. Hostname `house-api.deyan.uk`, no path. One policy,
   action **Service Auth**, Include → Service Token → `house-website`. No people. Copy its AUD tag.

## 3. The Pi

Signed in as your normal user. First check the SSD, the user id and the dashboard's network:

```bash
findmnt /mnt/ssd && id -u && docker network inspect home --format '{{.Name}}' && df -h /mnt/ssd
```

It should show the SSD, `1000`, `home`, and a few GB free. Stop here if not.

Get the code and make its folders:

```bash
sudo install -d -o $USER -g $USER /opt/house-viewer
git clone https://github.com/DeyanMarzev/house-viewer.git /opt/house-viewer
sudo install -d -o 1000 -g 1000 -m 700 /mnt/ssd/house-viewer /mnt/ssd/house-viewer/data /mnt/ssd/house-viewer/backups
cd /opt/house-viewer && cp .env.example .env && chmod 600 .env && nano .env
```

Fill in the team address, both AUD tags, the client **ID** (not the secret) and `ADMINS`. Then:

```bash
docker compose config --quiet && docker compose up -d --build
docker compose ps
docker compose exec house-api python -c "import urllib.request as u; print(u.urlopen('http://127.0.0.1:8001/api/health').read())"
```

It should say `healthy` and `{"ok":true}`.

**Tunnel:** Zero Trust → Networks → Tunnels → the **dashboard's** tunnel (`home-pi`, not the family
tree's) → add a public hostname: subdomain `house-api`, domain `deyan.uk`, type HTTP, URL
`house-api:8001`. In a private window `https://house-api.deyan.uk` must refuse you.

**Backups:**

```bash
bash scripts/backup.sh && bash scripts/install-backup.sh
```

## 4. The website

Cloudflare → Workers & Pages → Create application → GitHub → allow only `house-viewer`.

| Setting | Value |
|---|---|
| Name | `house-viewer` (must match `web/wrangler.jsonc`) |
| Root directory | `web` |
| Build command | `npm run build && npm test` |
| Deploy command | `npx wrangler deploy` |

The deploy makes `house.deyan.uk` itself. If a CNAME record for `house` already exists the deploy
fails: look at what uses it before deleting it. If it fails with a permissions error on the domain,
run `npx wrangler login` and `npm run deploy` once from `web/` on your computer. Then in the Worker's
Settings:

- **Variables and secrets:** add two of type **Secret**: `API_CLIENT_ID` and `API_CLIENT_SECRET`.
- **Build → Branch control:** turn preview builds off.

## 5. Check

- Private window: `https://house.deyan.uk` asks for sign-in. An email not on the list never gets a code.
- Signed in: the model loads, and your name at the top right says `admin`.
- Add a small document, reload, open it, delete it.
- As a family member: documents open, and there are no Add buttons.
- Restart the Pi, then `docker compose ps` in `/opt/house-viewer` still says `healthy`.
- `home.deyan.uk` and `tree.deyan.uk` still work.

## Updating

The website rebuilds itself on every push to `main`. The Pi, only when `api/` has changed:

```bash
cd /opt/house-viewer && git pull && docker compose up -d --build
```

## Copy off the Pi (recommended)

The backups are on the same SSD as the data, so they don't help if it fails. The Pi already has
rclone for the dashboard. `rclone config` → new remote `house-crypt`, type **crypt**, remote
`gdrive:house-viewer-backups`, encrypt file names. Keep both passwords in a password manager: without
them the copy can't be read. Then set `BACKUP_RCLONE_REMOTE=house-crypt:` in `.env` and run
`bash scripts/backup.sh`.

## Restoring

```bash
cd /opt/house-viewer && docker compose stop house-api
ls /mnt/ssd/house-viewer/backups/db
mv /mnt/ssd/house-viewer/data /mnt/ssd/house-viewer/data-before-restore
mkdir -m 700 /mnt/ssd/house-viewer/data
cp /mnt/ssd/house-viewer/backups/db/house-YYYY-MM-DD.db /mnt/ssd/house-viewer/data/house.db
cp -r /mnt/ssd/house-viewer/backups/files /mnt/ssd/house-viewer/data/files
docker compose start house-api
```
