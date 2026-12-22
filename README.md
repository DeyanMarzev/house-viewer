# House viewer

A 3D model of the house to look around, isolate, cut and attach information to.

| Folder | What it is |
|---|---|
| `models/` | Revit exports, plus `model.config.json`: layers, floor heights and colours |
| `web/` | The viewer (Vue, three.js) and the small Cloudflare Worker that passes `/api/*` to the Pi |
| `api/` | The Pi service (FastAPI, SQLite): sign-in, roles, links, files and notes, bin, backups |

## Run it on this computer

```
cd web
npm install
npm run dev
```

Then open http://localhost:5180. The viewer works without the Pi service.

To run the service as well (use a short folder path on Windows):

```
cd api
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt
DATA_DIR=C:/house-viewer-data DEV_USER=you@example.com ADMINS=you@example.com .venv/Scripts/python -m uvicorn main:create_app --factory --port 8001
```

`DEV_USER` switches sign-in off. Never set it on the Pi.

## Tests

`npm test` and `npm run typecheck` in `web/`; `python -m pytest` in `api/`.

## The house model is not in this repository

This repository is public, so the Revit exports (`models/revit-json/`) and the files made from them
(`web/public/models/`) are ignored by git. They stay on the owner's computer, **which needs its own
backup of them**. Without them the code builds, but there is no house to show.

## Updating the model

Replace the files in `models/revit-json/`, then run `npm run models` in `web/`. Objects are keyed by
Revit `UniqueId`, which stays the same between exports unless an object is deleted and redrawn.
The exports carry no level, so an object's floor is worked out from its height
(`levels` in `model.config.json`).

## Links, files and notes

Each belongs to one object (Revit `UniqueId`) or to every object of one Revit type. If an object
disappears from the model its documents are kept, listed first under Documents, and can be attached
to another object. Files: PDF, JPEG, PNG and WebP up to 25 MB, checked by content. Deleting moves
things to the bin; only an admin can delete for good. Every change keeps the previous version.

Everything is in `/mnt/ssd/house-viewer/data` on the Pi: `house.db` and `files/`.

**Backups:** `scripts/backup.sh` runs early on Sundays. If anything has changed it saves a checked copy
of the database (the newest 12 are kept, however old) and every file they mention; if not, nothing.

## On the Pi and Cloudflare

The service runs in Docker, on the dashboard's network and through its tunnel. The website is a
Cloudflare Worker, deployed from the owner's computer because the model is only there. Setting up, updating and restoring: [docs/pi-setup.md](docs/pi-setup.md).
What's next: [docs/todo.md](docs/todo.md).

Roles: `ADMINS` and `EDITORS` in the Pi's `.env`, separated by commas. Everyone else Access lets in is a viewer.
New API routes go on the `private` router in `api/main.py`; anything that changes data also needs
`Depends(require("editor"))` or `require("admin")`.
