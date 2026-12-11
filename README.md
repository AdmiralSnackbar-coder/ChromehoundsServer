# Chromehounds Server

A persistent-world (**Neroimus War**) backend for Chrome Hounds, built on the
[OpenCombas](https://github.com/OpenCombas) revival stack. This repository is a
fork of OpenCombas's `open-combas-server-js` that implements the war itself —
dynamic territory ownership, squads, the war economy, seasons, presidents,
maintenance windows, and match results feeding back into the map — which the
upstream free-battle stack serves only as static placeholders.

Validated end-to-end against the genuine game client running in the Xenia
Canary netplay emulator: boot handshake, profile saves, the discovery bridge,
title-archive downloads, live war state on the wire, a registered player in
the persistent war registry, and the dynamic status clock.

## What this adds over upstream

OpenCombas (public since the 2025 revival) currently supports 6v6 "free"
battles. Its world/area/squad/shop services are static: hardcoded factions,
a fixed map, always-empty squads, no result ingestion. This fork replaces
them with a real persistent war:

- **Dynamic `FactionData`** (per-area owner, revenue, capital) read from a
  persistent JSON state instead of hardcoded bytes.
- **Area ownership flips** driven by real match arbitration: the XWS bridge
  watches Xenia-WebServices' MongoDB for `ARBITRATION`-status sessions,
  applies TrueSkill-style scoring (RELATIVE_SCORE statId 100 / SESSION_TEAM
  statId 101), and flips the target area. Idempotent per session.
- **Battle-to-area mapping** via the session-context convention, war-side
  sortie targets (`POST /war/sortie`), and a `WAR_DEFAULT_AREA` fallback.
- **Squad persistence** (upsert, byte-0 status + name at +1) and
  squad-targeted sorties.
- **Contributions** (per-player and per-squad merit) and **presidents**
  (one per faction).
- **War economy** — economy-driven shops, capture lot `D`, stock/price
  rendering from live state.
- **Seasons** — manual and auto rollover with president rotation and a
  capital-loss → dead-faction rule.
- **Maintenance windows** and the **NeroStatus server-down flag** (byte 63)
  that the lobby dialogs render.
- **War re-entry fix** — clearing the saved online profile restores the
  fresh-entry path (see Operational rules).

## Validation

- 107 automated checks across `smoke/smoke_udp.py` (34), `smoke/smoke_war.py`
  (28), `smoke/smoke_bridge.py` (19), `smoke/smoke_p4.py` (26).
- Live client validation: login, profile saves, discovery bridge, title-archive
  download (`CH_GlobalParam02.bnd`), status/world reads, sortie, and the
  re-entry quirk root-caused (see `docs/CLIENT-VALIDATION.toml.txt`).
- The full battle pipeline (match → arbitration → bridge → area flip) requires
  a second player/instance; solo sorties correctly produce no arbitration.

## Legal / disclaimer

- Not affiliated with SEGA or FromSoftware. Chrome Hounds, Neroimus, and
  related names are trademarks of their owners, used here descriptively
  (nominative fair use).
- **Players must own the game.** The ISO is yours; the client (Xenia Canary
  netplay) comes from the OpenCombas releases.
- One exception to "no game content": the vendored XWS copy in `xws/`
  includes `CH_GlobalParam02.bnd` (a title-managed storage archive, ~218 KB
  of non-executable gameplay configuration) because the game needs it to
  enter the war. It is already distributed publicly by the upstream XWS
  ecosystem (AdrianCassar's title-archive repo). Everything else here is
  clean-room server code and interoperability documentation, the same legal
  posture as upstream OpenCombas (public since 2025) and other community
  revival projects.
- Licensed under **GPL-3.0** (inherited from `open-combas-server-js`). See
  `LICENSE`.

## Requirements

- Node.js 18+ (tested on 24)
- A running MongoDB instance for the XWS bridge (the smoke setup uses an
  in-memory mongo pinned to `127.0.0.1:27317`).
- [Xenia-WebServices](https://github.com/OpenCombas) (Alex Newark, MIT)
  running with `xstorage=true`. A ready-to-run copy (with this repo's patches
  already applied) is vendored in `xws/` — see Quickstart. See
  `docs/CLIENT-VALIDATION.toml.txt` for the validated stack layout.
- The Xenia Canary netplay client from the OpenCombas releases.
- Players own the game.

## Windows Quick Start (double-click)

| Script | What it does |
|---|---|
| `start-server.bat` | **The one you run.** Menu: first-time setup, start/stop all services, open admin dashboard, reset war |
| `stop-server.bat` | Stop all services (Mongo, XWS, war backend). Also kills any stray node processes left over from a crash |
| `restart-backends.bat` | Quickly restart just XWS + war backend (Mongo stays running). Use this after a backend crash — no need to restart Mongo |
| `firewall.bat` | Add Windows Firewall rules for game + XWS + admin ports (run once, as admin) |
| `setup-client.bat` | Write a validated `settings.toml` + `portable.txt` into a Xenia install folder |
| `check-ports.ps1` | Quick check that all three ports (27017, 36000, 5000) are listening — run from a PowerShell window |

### Typical day-to-day flow

1. **First time only:** run `start-server.bat` → **1** (setup). This does `npm install` + build for both backends. Takes a few minutes.
2. **Every time you play:** run `start-server.bat` → **2** (start). Wait for "All services running."
3. **On a second PC (or same LAN):** run `setup-client.bat`, enter this machine's LAN IP and the Xenia install path.
4. **First network play:** run `firewall.bat` (right-click → Run as administrator) once.
5. **Admin dashboard:** `http://localhost:5000/admin` (option **3** in the menu, or open in a browser).
6. **When you're done:** run `stop-server.bat`, or option **5** in the menu.

### If something goes wrong

| Symptom | Fix |
|---|---|
| A backend window closed by itself but Mongo is still up | Run `restart-backends.bat` — brings XWS + war back without touching Mongo |
| Nothing works at all, or you changed PCs | Run `stop-server.bat` first (kills strays), then `start-server.bat` → **2** |
| A `node.exe` process is stuck and ports won't free up | Run `stop-server.bat` — it now kills orphaned node processes too (not just the named windows) |
| Mongo won't start / "WiredTiger" error | The data dir is corrupt. Delete `mongo\data\` (back it up first), re-run `start-server.bat` → **2** — a fresh one is created automatically |
| Xenia freezes on Xbox Live sign-in | Almost always an orphaned node process holding port 36000. Run `stop-server.bat`, then `start-server.bat` → **2**, then retry in Xenia |
| Game can't connect from another PC | Run `firewall.bat` (admin) again, and confirm the client's `settings.toml` has the correct LAN IP |

> Requires [Node.js 18+](https://nodejs.org) on PATH. Everything else (Mongo, XWS, builds) is bundled.

## Quickstart

```bash
# 1) XWS (vendored copy — patches already applied)
cd xws
npm install
npm run build
# xws/.env (see xws/.env.template), then:
node dist/main.js          # listens on :36000
cd ..

# 2) war backend
npm install
npm run build
# set env vars (see Configuration), then:
node dist/main.js
```

The admin API listens on `:5000`; the game UDP services bind
`1204, 1207, 1208, 1215, 1216, 1255, 1257, 1388, 1395, 1397`.

## Public hosting

To let players join over the internet (not just your LAN), four things
must be true. The full walkthrough — port forwarding, VPS bring-up,
TURN setup, security checklist, and troubleshooting — is in
[**`docs/PUBLIC-HOSTING.md`**](docs/PUBLIC-HOSTING.md).

1. **`services.json` must use a public address.**
   `xws/src/titles/534507D4/services.json` hardcodes the LAN IP
   (`192.168.0.194`). Change `"address"` to your public IP or a DDNS
   hostname. This is the single most common "I opened the ports but it
   won't connect" cause — check it first.

2. **12 ports must be internet-reachable.** TCP `36000` (XWS) plus the
   10 UDP game ports listed above. Either forward them on your home router
   (§3 of the guide) or open them in a VPS/cloud security group (§4).
   Keep `27017` (Mongo) on loopback — never expose it. P2P in-match is
   client-side (STUN/TURN), so it adds **no** server-bound ports.

3. **Set TURN credentials (optional but recommended).** Without them,
   players behind symmetric NAT / CGNAT can reach the lobby but can't
   join matches. Put `TURN_KEY_ID`, `TURN_API_TOKEN`, `TURN_TTL` in
   **`xws/.env`** (Cloudflare Realtime tokens — see `xws/.env.template`
   and §5 of the guide).

4. **Lock down the admin API.** If `:5000` is reachable, set
   `WAR_ADMIN_KEY` in the war backend's `.env` — otherwise every `/war`
   endpoint is completely open. Restrict the port to your IP where
   possible, and put XWS behind TLS (§6).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `XWS_MONGO_URI` | — (required for bridge) | Xenia-WebServices MongoDB URI |
| `WAR_STATE_FILE` | `./war-state.json` | Persistent war state path |
| `WAR_TITLE_ID` | `534507D4` | Title ID |
| `XWS_BRIDGE_POLL_SECONDS` | `5` | Arbitration poll interval |
| `XWS_BRIDGE_SETTLE_SECONDS` | `10` | Settle window before applying a battle |
| `WAR_BATTLE_DELTA` | `1000` | Per-battle area point delta |
| `WAR_BOTS_INTERVAL_MINUTES` | `5` | Auto bot-battle cadence in minutes (floored at 1) |
| `WAR_BOTS_DELTA` | `1000` | Base delta for auto bot-battles (scales with strength edge) |
| `WAR_WINNER_MODE` | `score` | Winner arbitration mode |
| `WAR_AREA_CONTEXT_ID` | `''` | Session-context convention for battle→area |
| `XWS_XSTORAGE_ROOT` | vendored `xws/src/xstorage` | For `/war/clear-profile` |
| `CLIENT_XSTORAGE_ROOT` | — | Xenia install's `xstorage` folder (for `clear-profile` with `local:true`) |
| `WAR_ADMIN_KEY` | — (dev: open) | When set, every `/war` request must carry it in the `x-admin-key` header (the admin dashboard sends it). Leave unset for local dev / smoke tests. |

## War admin API (`:5000`, no authentication — bind loopback / firewall)

| Method | Path | Body |
|---|---|---|
| `GET` | `/war` | — |
| `POST` | `/war/reset` | — (clean season-1 state) |
| `POST` | `/war/battle` | `{areaId, winner: A\|B\|C, delta?, note?}` |
| `POST` | `/war/tick` | `{times?}` |
| `POST` | `/war/sortie` | `{gamertag\|squad, areaId}` |
| `POST` | `/war/season/roll` | `{winner?}` |
| `POST` | `/war/maintenance` | `{hoursFromNow?, durationHours?}` or `{start, end}` |
| `POST` | `/war/down` | `{down: 0\|1}` |
| `POST` | `/war/clear-profile` | `{local?}` (war re-entry fix) |

**Security note:** the admin API is guarded by `WAR_ADMIN_KEY`. When the env
var is unset the endpoints are **open** (dev mode) and the server logs a
warning — only do that on loopback. For any deployment reachable beyond
localhost, set `WAR_ADMIN_KEY` and send it in the `x-admin-key` header, or
firewall port 5000. Xenia-WebServices is XUID-trusting (any client can claim
any identity) — fine for a friends/community server, impersonate-able on a
public one until auth is added.

## Admin dashboard

A single self-contained HTML page (`public/admin.html`) is served by the WAR
backend — no build step, no separate frontend. It wraps every endpoint in the
admin API above: live faction table + territory map, sortie targets, players,
squads, the battle log, and action panels for each `POST` endpoint. It polls
`GET /war` every few seconds and lets you toggle that on/off.

Access it once `node dist/main.js` is running:

- `http://localhost:5000/admin` — redirects to the page
- `http://localhost:5000/admin.html` — the page itself

**Admin key:** if you set `WAR_ADMIN_KEY`, paste the same value into the
"Admin key" field in the page (it is stored in your browser's `localStorage`
and sent as the `x-admin-key` header on every call). If you left the key
unset (dev mode), leave the field empty.

> The dashboard makes no changes on its own — it only renders state. Every
> button maps 1:1 to the `POST /war/...` endpoints in the table above, so the
> curl examples still apply. Reset / season-roll / down are destructive and are
> labelled as such in the UI.

## Operational rules (validated live)

1. `POST /war/reset` before any live play — the smoke suites mutate
   `war-state.json`, and a stale test maintenance window WILL surface as the
   in-game "server maintenance" countdown.
2. The re-entry quirk is handled server-side: the XWS server always returns
   204 (empty) for `CH_OnlineProfile.bin` reads, so the title always creates
   a fresh profile and enters cleanly. No manual `clear-profile` needed.
   Settings persist in `CH_OnlinePartsData.bin` (not affected by the quirk).
   See `patches/` for the required XWS fixes.
3. Post-sortie the title also tears down all its sockets; back out (Esc/B) and
   re-enter. Fresh boots always work.

## Bot simulation (combat model, P5)

When a war session settles with fewer than two real teams, a bot fills the
missing side so the battle still resolves. The fight is resolved server-side by
the combat model in `src/war/combat.ts` — the client never sees parts; the
model only produces a winner + fight stats for the admin dashboard.

- **Real players** fight as a *neutral human baseline* — the average
  price-weight of a complete build across all factions, a fixed strength
  independent of garrison.
- **The bot** rolls a random complete build for the opposing faction (one part
  per `part_type`, faction-matched); the sum of those parts' shop prices is its
  strength. A strong bot build usually wins, a weak one usually loses.
- **`resolveBattle`** weighs the two strengths — the stronger side wins with a
  probability proportional to the strength gap (a small edge never guarantees a
  sweep) — and emits fight stats scaled by the differential: a blowout is short
  and high-damage, a slugfest is long. The stats recorded per battle are:
  `kills`, `damage`, `durationSec`, and the two build strengths
  (`buildStrength.real` vs `buildStrength.bot`).

The battle log in the admin dashboard renders these stats on bot-resolved
battles (`mode: "bot"`); real-vs-real battles have no stats line. The delta
applied to the area scales with the winner's strength edge over the loser.

## Autonomous bot-battle scheduler

`src/war/war-bots.service.ts` runs a `setInterval` timer that plays a random
bot-vs-bot battle on a fixed cadence, so the map keeps shifting between
factions even when no humans are online. One cycle runs immediately at module
init (if bots are enabled), then it repeats on the interval; each cycle also
advances the war economy by one tick.

- **`WAR_BOTS_INTERVAL_MINUTES`** — cadence in minutes (default `5`; floored
  at `1`).
- **`WAR_BOTS_DELTA`** — base point delta for each auto battle (default
  `1000`). The applied delta scales with the winner's strength edge over the
  loser, exactly as in P5, so a blowout moves the front more than a slugfest.
- Each auto battle picks a random area, a random winner faction, and a random
  opposing-faction bot build, then flows through the same
  `applyBattle()` path as real matches (garrison shift, area flips,
  capital-loss → faction death, season rollover).
- The scheduler is a no-op while bots are disabled — the same `botsEnabled`
  toggle the dashboard's bot button / `POST /war/bots` controls.

The service is a thin façade over `WarState.autoBotBattle()` and shuts down
cleanly on module destroy. The `war-state.json` writes are atomic
(temp-file + rename) with a short retry/backoff on the intermittent Windows
`EPERM`/`EBUSY` rename lock, so a transient antivirus/indexer lock no longer
drops a state snapshot.

## Testing

```bash
# ALWAYS reset first — the suites mutate war-state.json
curl -X POST http://127.0.0.1:5000/war/reset
python smoke/smoke_udp.py      # 34 checks
python smoke/smoke_war.py      # 28 checks
python smoke/smoke_bridge.py   # 19 checks
python smoke/smoke_p4.py       # 26 checks
```

The smoke scripts use only the Python standard library.

## Repository layout

```
src/            NestJS app: UDP game services + war module
  war/          Persistent war state, XWS bridge, admin controller, combat model
  services/     World/area/squad/shop/game UDP servers (now state-driven)
   data/         Factions, maps, parts, presidents, campaign parts
public/         Admin dashboard (admin.html), served by the WAR backend
xws/            Vendored Xenia-WebServices (MIT, Alex Newark), patches applied
docs/           PROTOCOL.md, WAR-BACKEND.md, CLIENT-VALIDATION.toml.txt
smoke/          107-check regression suite
patches/        Required patches for upstream dependencies (see below)
```

## Documentation

- `docs/PROTOCOL.md` — byte-level wire contract (envelope, endpoint tables,
  status wire, discovery bridge, write path, schema templates).
- `docs/WAR-BACKEND.md` — design doc (P0–P4 all DONE).
- `docs/CLIENT-VALIDATION.toml.txt` — complete working client setup + live
  traffic transcript + client gotchas (keyboard mode, portable.txt, ISO
  launch quoting, xstorage).

## Vendored Xenia-WebServices (`xws/`)

This repo vendors a ready-to-run copy of
[Xenia-WebServices](https://github.com/OpenCombas) (Alex Newark, MIT — see
`xws/LICENSE`) with both `patches/` fixes already applied, so the whole stack
works out of the box:

- the **upload-handler fix** (`XStorageUploadCommandHandler`) and
- the **re-entry quirk fix** (`xstorage.controller` serving 204 for
  `CH_OnlineProfile.bin`).

If you run your own XWS install instead, apply the files under `patches/` to
it (see `patches/README.md`).

The vendored copy also includes `CH_GlobalParam02.bnd` (the title-managed
storage archive the game downloads at war entry). It is game-derived data —
own the game before using this stack, and note that upstream XWS already
distributes the same archive publicly.

## Credits

- [OpenCombas](https://github.com/OpenCombas) — the revival stack this forks
  (netplay xenia fork, game servers, installer, GNS relay).
- [Xenia-WebServices](https://github.com/OpenCombas) (Alex Newark, MIT) — the
  XLive-equivalent HTTP API this pairs with.
- Xenia Canary (BSD-3) — the emulator the client runs on.
- The Chrome Hounds community, for keeping the game alive since 2010.
