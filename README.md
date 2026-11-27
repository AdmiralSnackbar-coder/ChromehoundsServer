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

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `XWS_MONGO_URI` | — (required for bridge) | Xenia-WebServices MongoDB URI |
| `WAR_STATE_FILE` | `./war-state.json` | Persistent war state path |
| `WAR_TITLE_ID` | `534507D4` | Title ID |
| `XWS_BRIDGE_POLL_SECONDS` | `5` | Arbitration poll interval |
| `XWS_BRIDGE_SETTLE_SECONDS` | `10` | Settle window before applying a battle |
| `WAR_BATTLE_DELTA` | `1000` | Per-battle area point delta |
| `WAR_WINNER_MODE` | `score` | Winner arbitration mode |
| `WAR_AREA_CONTEXT_ID` | `''` | Session-context convention for battle→area |
| `XWS_XSTORAGE_ROOT` | vendored `xws/src/xstorage` | For `/war/clear-profile` |
| `CLIENT_XSTORAGE_ROOT` | — | Xenia install's `xstorage` folder (for `clear-profile` with `local:true`) |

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

**Security note:** the admin API has no authentication. A public deployment must
bind it to loopback or firewall it, or anyone can reset the war mid-season.
Xenia-WebServices is XUID-trusting (any client can claim any identity) — fine
for a friends/community server, impersonate-able on a public one until auth is
added.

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
  war/          Persistent war state, XWS bridge, admin controller
  services/     World/area/squad/shop/game UDP servers (now state-driven)
  data/         Factions, maps, parts, presidents, campaign parts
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