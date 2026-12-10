# ChromehoundsServer — Setup Guide

End-to-end instructions for running the full netplay stack: the persistent
Neroimus War backend, the Xenia-WebServices (XWS) HTTP server, the MongoDB
instance they both share, and the Xenia-Canary netplay **client** (with this
repo's client patch applied).

> **You must own Chrome Hounds.** The ISO is yours. This document only covers
> the emulator client, the server stack, and the interoperability patches.

---

## 0. What runs where

| Component          | Tech                | Port(s)                     | Directory |
|--------------------|---------------------|-----------------------------|-----------|
| War backend (this repo) | Node.js / NestJS | TCP `5000` (admin), UDP `1204,1207,1208,1215,1216,1255,1257,1388,1395,1397` | repo root |
| XWS (Xenia-WebServices) | Node.js          | TCP `36000` (XLive HTTP API) | `xws/` |
| MongoDB            | `mongod`            | TCP `27017` (configurable)  | `mongo/` |
| Client             | Xenia-Canary (netplay fork) | consumes the above | your Xenia install |

All three server components read the **same** MongoDB database, so keep the
Mongo URI identical across `mongo/`, `xws/.env`, and the war backend `.env`.

---

## 1. Prerequisites

- **Node.js 18+** (tested on 24). `node --version` / `npm --version`.
- **Windows 10/11** for the vendored `mongod.exe` (a Linux/macOS build works
  too — see §3).
- A **Chrome Hounds ISO** and the **Xenia-Canary netplay client** from the
  OpenCombas releases.
- (Optional, client build only) Visual Studio 2022 + CMake + Ninja + a Vulkan
  SDK, if you rebuild the client from source in §6.

---

## 2. MongoDB

A ready-to-run `mongod.exe` is vendored in `mongo/bin/`, with `mongo/data/`
as the data directory.

**Windows (vendored):**

```powershell
# from the repo root
.\mongo\bin\mongod.exe --dbpath .\mongo\data --port 27017 --bind_ip 127.0.0.1
```

**Other platforms:** install MongoDB from your package manager / official
binary and start it on the port you choose.

The connection string used by the rest of the stack is:

```
mongodb://127.0.0.1:27017/xenia
```

> `mongo/mongo.uri` in this checkout pins a different port (`64590`). If you
> use that, start `mongod --port 64590` and point every `MONGO_URI` /
> `XWS_MONGO_URI` at `mongodb://127.0.0.1:64590/xenia`. What matters is that
> all three agree; pick one port and stick with it.

---

## 3. XWS (Xenia-WebServices)

A patched, ready-to-run copy is vendored in `xws/` (both `patches/xws/` fixes
already applied, `CH_GlobalParam02.bnd` staged). If you'd rather use your own
XWS install, apply the two files under `patches/xws/` first — see
`patches/README.md`.

```bash
cd xws
npm install
npm run build
# configure .env (see below), then:
node dist/main.js          # listens on TCP :36000
```

**`xws/.env`** (copy from `xws/.env.template` if absent):

```ini
API_PORT=36000
MONGO_URI=mongodb://127.0.0.1:27017/xenia
SWAGGER_API=true
SSL=false
nginx=false
heroku_nginx=false
xstorage=true            # REQUIRED — routes profile/archive saves to the backend
XWS_PERSIST_SESSIONS=true
WAR_BOT_FILL_ENABLED=false
```

`xstorage=true` is required: without it the title's war-entry probe 403s and
the local XSTORAGE fallback fails.

---

## 4. War backend (this repo)

```bash
# repo root
npm install
npm run build
# configure .env (see below), then:
node dist/main.js
```

**`.env`** (copy from `.env.example`):

```ini
# --- Bridge to XWS's MongoDB (same DB XWS wrote to) ---
XWS_MONGO_URI=mongodb://127.0.0.1:27017/xenia
XWS_BRIDGE_POLL_SECONDS=5
XWS_BRIDGE_SETTLE_SECONDS=10

# --- War state ---
WAR_STATE_FILE=./war-state.json
WAR_TITLE_ID=534507D4
WAR_BATTLE_DELTA=1000
WAR_WINNER_MODE=score
WAR_DEFAULT_AREA=0
# WAR_AREA_CONTEXT_ID=

# --- clear-profile paths (optional) ---
XWS_XSTORAGE_ROOT=./xws/src/xstorage
# CLIENT_XSTORAGE_ROOT=   # your Xenia install's xstorage folder, for local:true

# --- Admin API auth ---
# WAR_ADMIN_KEY=          # leave unset for localhost-only dev; SET for anything public
```

The admin API on `:5000` is **open** when `WAR_ADMIN_KEY` is unset (dev mode,
with a warning log). For any deployment reachable beyond localhost, set
`WAR_ADMIN_KEY` and firewall port `5000` to loopback. The dashboard
(`http://<host>:5000/admin`) and every `/war` call then need the value in the
`x-admin-key` header.

**Before live play**, reset state so stale smoke-test maintenance windows don't
show in-game:

```bash
curl -X POST http://127.0.0.1:5000/war/reset
```

---

## 5. Firewall / NAT port list

For the game to reach the server from another machine, allow:

- **TCP `36000`** — XLive HTTP API (login, profile, archive, discovery).
- **UDP `1204, 1207, 1208, 1215, 1216, 1255, 1257, 1388, 1395, 1397`** —
  world / area / squad / shop / status services.
- **TCP `5000`** — admin only; keep on loopback unless you need remote admin.
- **TCP `27017`** (Mongo) — keep on loopback; it should not be exposed.

For internet play, the client also uses **UPnP** for P2P (see the client
config below).

**Quick PowerShell allow-rules (run as Administrator):**

```powershell
# XWS API
New-NetFirewallRule -DisplayName "CH XWS" -Direction Inbound -Protocol TCP -LocalPort 36000 -Action Allow
# War UDP services
1204,1207,1208,1215,1216,1255,1257,1388,1395,1397 | ForEach-Object {
  New-NetFirewallRule -DisplayName "CH UDP $_" -Direction Inbound -Protocol UDP -LocalPort $_ -Action Allow
}
```

---

## 6. The client (Xenia-Canary netplay) + this repo's client patch

### 6a. Get the client

The netplay client is the **Xenia-Canary** build from the
[OpenCombas](https://github.com/OpenCombas) releases (a fork of Xenia). You
can use the prebuilt release binary, or rebuild from source (6b).

### 6b. (Optional) Rebuild from source with the client patch applied

This repo ships one client patch:
`patches/xenia/xlivebase_app.cc.patch` — a zero-XUID safety guard that drops a
stray non-empty profile response for a guest (zero XUID) so the post-title-update
download can't hang the client in "online mode". See `patches/README.md`.

```bash
# in a clean Xenia-Canary checkout (branch: opencombas netplay fork)
git apply /path/to/ChromehoundsServer/patches/xenia/xlivebase_app.cc.patch
# verify it applies exactly (should report success / be reversable)
git apply --check patches/xenia/xlivebase_app.cc.patch
```

Then build with your standard Xenia-Canary toolchain (Visual Studio 2022,
CMake, Ninja, a Vulkan SDK installed). The CMake target is `xenia-app`
(`src/xenia/app/CMakeLists.txt:4`); the fork renames the output binary to
`xenia_canary_netplay.exe` via `OUTPUT_NAME`
(`src/xenia/app/CMakeLists.txt:9`), so the artifact you run lives in the
release build dir, e.g. `build/bin/Windows/Release/xenia_canary_netplay.exe`:

```bash
cmake -S . -B build -G "Ninja Multi-Config"
cmake --build build --config Release --target xenia-app
# -> build/bin/Windows/Release/xenia_canary_netplay.exe
```

> The patch is 2 lines of logic (the `buffer` loses its `const`; a new
> `if (!buffer.empty() && xuid_owner == 0)` block clears it with an `XELOGI`).
> It has no other behavioural effect.

### 6c. Portable mode

Create an empty `portable.txt` next to the `.exe`. Xenia then keeps
`storage/`, `content/`, `xstorage/`, `patches/` inside the exe folder instead
of `%LOCALAPPDATA%`.

### 6d. Client config (`settings.toml`)

Place this in your Xenia install's config (next to `portable.txt`). Replace
`192.168.X.Y` with the server's LAN/public IP.

```toml
[Live]
api_address = "http://192.168.X.Y:36000/"
api_list = "http://192.168.X.Y:36000"
network_mode = 2
upnp = true
xstorage_user_data_backend = true   # routes online-profile saves to the backend

[HID]
keyboard_mode = 1                   # *** CRITICAL — 0 silently disables keyboard-as-controller
```

Notes from the validated live setup (`docs/CLIENT-VALIDATION.toml.txt`):

- **`keyboard_mode = 1` is critical.** The shipped default `0` silently
  disables keyboard-as-controller even though the bindings log as registered.
- **`xstorage_user_data_backend = true`** is required for online-profile saves
  to route to the backend (fixes "Settings failed to save").
- Plain HTTP is fine for LAN; `SSL=false` on the server side.

### 6e. Launch gotchas

- **PowerShell path quoting:** `Start-Process -ArgumentList @("path with
  spaces")` does **not** quote the argument — Xenia gets a truncated path and
  fails with `C00000BB`. Use a single string with embedded quotes:
  `Start-Process xenia.exe -ArgumentList '"C:\path with spaces\game.iso"'`.
- **War re-entry:** the re-entry quirk is handled server-side (XWS always
  returns `204` for `CH_OnlineProfile.bin` reads, so the title always creates a
  fresh profile). If you ever get stuck at "connecting to the server",
  `POST /war/clear-profile {"local":true}` on `:5000` and re-enter.
- **Post-sortie socket teardown:** after a battle the title drops all sockets;
  back out (Esc/B) and re-enter. Fresh boots always work.

---

## 7. Bring-up order (checklist)

```bash
# 1) Mongo
.\mongo\bin\mongod.exe --dbpath .\mongo\data --port 27017 --bind_ip 127.0.0.1 &

# 2) XWS  (repo/xws)
cd xws; npm install; npm run build; node dist/main.js            # :36000

# 3) War backend  (repo root)
npm install; npm run build
curl -X POST http://127.0.0.1:5000/war/reset
node dist/main.js                                                  # :5000 + UDP services

# 4) Client
#    - portable.txt present, settings.toml pointed at :36000
#    - launch the ISO (see §6e quoting)
```

Sanity checks once the server is up:

```bash
curl http://127.0.0.1:36000/whoami                 # XWS reachable
curl http://127.0.0.1:5000/war                     # war state JSON
```

In-game, a clean connect looks like: `GET /whoami` → `GET /title/534507D4/ports`
→ `POST /players` → `GET .../services` (discovery) → profile/archive saves →
UDP `1207` (status) → UDP `1215` (world read = live war state). If you see the
world read fire, the stack is fully live.

---

## 8. Validation / regression

The 107-check smoke suite (Python stdlib only) exercises the wire contract and
war dynamics. **Always reset first** — the suites mutate `war-state.json`:

```bash
curl -X POST http://127.0.0.1:5000/war/reset
python smoke/smoke_udp.py      # 34 wire checks
python smoke/smoke_war.py      # 28 dynamics
python smoke/smoke_bridge.py   # 19 E2E
python smoke/smoke_p4.py       # 26 P4
```

See `docs/PROTOCOL.md` (byte-level wire contract) and `docs/WAR-BACKEND.md`
(design) for the details behind each check.

---

## See also

- `README.md` — project overview, quickstart, config tables, admin API.
- `patches/README.md` — the required XWS + client patches, and how to apply them.
- `docs/CLIENT-VALIDATION.toml.txt` — the validated client config + live
  traffic transcript + every client gotcha.
- `docs/PROTOCOL.md`, `docs/WAR-BACKEND.md` — protocol and war design.
