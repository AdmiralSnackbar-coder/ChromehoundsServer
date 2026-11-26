# Chromehounds Server — Neroimus War backend

NestJS (TypeScript) backend that recreates the **Chrome Hounds** online
multiplayer transport for the "Neroimus War" mode. It speaks the reverse-
engineered game protocol over 10 UDP endpoints (SQUAD / GAME / WORLD / AREA /
SHOP) plus an HTTP admin/ops API, and bridges state to a running
Xenia-WebServices (XWS) instance for profile/shop persistence.

The in-game combat path itself is vanilla XNet P2P over host Winsock (see
[`docs/PROTOCOL.md`](docs/PROTOCOL.md)) — this project provides the lobby /
shop / world / war-dynamics server that the protocol map calls for.

## Requirements

- Node.js **>= 20** (developed on 24) and npm
- An emulated title client (Xenia canary) and a **live Xenia-WebServices
  instance on `127.0.0.1:36000`** for the smoke tests and profile/shop
  persistence. The server itself runs without XWS; XWS is only needed for
  bridge / clear-profile features.

## Install & run

```bash
npm install
npm run build
npm run start:prod          # or: npm run start:dev  (watch mode)
```

On boot the HTTP admin API listens on **:5000** and the UDP services bind to
their ports (table below). Configure via environment variables — copy
`.env.example` to `.env` or export them in your shell; every variable has a
sane default.

```bash
npm test                    # jest unit tests
npm run lint                # eslint
python smoke/smoke_udp.py   # requires a live XWS + running server
```

## Ports

| Port | Proto | Service (NestJS) |
|------|-------|------------------|
| **5000** | TCP/HTTP | Admin / ops API (`/war`) |
| **1204** | UDP | Squad |
| **1207** | UDP | Game / Lobby |
| **1215** | UDP | World (no-update) |
| **1216** | UDP | Area |
| **1255** | UDP | World (update) |
| **1257** | UDP | Shop (update) |
| **1388** | UDP | Shop (retail) |
| **1395** | UDP | World (wtf) |
| **1397** | UDP | Shop (retail title-update) |
| **36000** | TCP | Xenia-WebServices (external, not in this repo) |

## Admin / ops API (`:5000`)

Base path `/war`. All endpoints return JSON.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/war` | Current war state snapshot |
| `POST` | `/war/battle` | Start / drive a battle |
| `POST` | `/war/tick` | Advance the war clock one tick |
| `POST` | `/war/reset` | Reset war state |
| `POST` | `/war/sortie` | Record a sortie |
| `POST` | `/war/season/roll` | Roll a new season |
| `POST` | `/war/maintenance` | Enter maintenance mode |
| `POST` | `/war/down` | Take the war offline |
| `POST` | `/war/clear-profile` | Delete cached profile bins (XWS + optional client root) |

## Environment variables

All optional; defaults shown. Set via `.env`, the process env, or shell.

| Variable | Default | Description |
|----------|---------|-------------|
| `WAR_STATE_FILE` | `./war-state.json` | Persistent war-state file (cwd-relative) |
| `XWS_XSTORAGE_ROOT` | `../Xenia-WebServices-main/src/xstorage` | XWS xstorage root for profile ops |
| `CLIENT_XSTORAGE_ROOT` | *(unset → skipped)* | Client-side xstorage root (optional) |
| `WAR_TITLE_ID` | `534507D4` | Title ID (uppercased) |
| `XWS_BRIDGE_POLL_SECONDS` | `5` | XWS bridge poll interval |
| `XWS_BRIDGE_SETTLE_SECONDS` | `10` | XWS bridge settle window |
| `WAR_BATTLE_DELTA` | `1000` | Battle score delta |
| `WAR_WINNER_MODE` | `score` | Winner resolution mode |
| `WAR_AREA_CONTEXT_ID` | `""` | Area context ID |
| `WAR_DEFAULT_AREA` | `0` | Default area index |
| `XWS_MONGO_URI` | *(unset → in-memory)* | Mongo URI for XWS persistence |

## Docs

- [`docs/PROTOCOL.md`](docs/PROTOCOL.md) — transport / patch / relay protocol map
- [`docs/WAR-BACKEND.md`](docs/WAR-BACKEND.md) — war-dynamics backend design
- [`docs/CLIENT-VALIDATION.toml.txt`](docs/CLIENT-VALIDATION.toml.txt) — live client validation transcript
- [`smoke/`](smoke/) — 4 Python smoke suites (bridge, P4, UDP, war)

## License

GPL-3.0 — see [LICENSE](LICENSE).
