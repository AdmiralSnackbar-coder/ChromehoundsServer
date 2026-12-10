# XWS Connect Stall — Investigation Handoff

**Date:** 2026-12-07 (session continued)
**Status:** Investigation ongoing; retests in progress. **No fix claimed yet.**
**Author:** OpenCode agent (Flint) — handoff doc written at user request, updated after retests #1 and #2.

---

## 1. Problem statement (original)

Xenia game client could not connect to the XWS (Xenia-WebServices) server and
stalled after the **10th HTTP request**:

```
GET /xstorage/title/534507D4/CH_GlobalParam02.bnd → 200   ← stall here
```

…instead of proceeding to:

```
POST /auth/token
POST /title/534507D4/sessions
GET  /net/...
WS   /events
```

## 2. User directive (binding)

- Add detailed logging at every step — **done**.
- Fully understand the problem before thinking it is solved — **ongoing**.
- Do **not** claim a fix until root cause is confirmed — **not yet claimed**.
- Do **not** jump to fixes — **no fix applied beyond the war-backend restart**.

## 3. Investigation additions (completed)

Instrumentation added to:

- `xws/src/infrastructure/presentation/AppLoggerMiddleware.ts` — `[START]/[FINISH]/[DONE]`, `responseSize`
- `xws/src/application/commandHandlers/XStorageDownloadCommandHandler.ts` — `[XStorageDownload] START/found/served/RESPONDED`
- `xws/src/auth/auth.service.ts` — `[Auth] START/OK/REJECT`
- `xws/src/events/events.gateway.ts` — connection/disconnect/heartbeat
- `xws/src/infrastructure/presentation/controllers/session.controller.ts` — createSession START/DONE/PEER_JOIN
- `xws/src/infrastructure/presentation/controllers/xnet.controller.ts` — getClientAddress START/resolved
- `xws/src/infrastructure/presentation/controllers/xstorage.controller.ts` — XStorage handlers

`npx nest build` clean; XWS restarted with final build.

## 4. Key findings timeline (Dec 7, 2026)

### 4.1 Successful run earlier today (baseline for expected behavior)

- War backend **alive** (game server PID 14788 previously running).
- Client flow reached final xstorage download, then:

```
[GAME_SERVER] Received 48 bytes from 192.168.0.194:1020
[GAME_SERVER] XUID: 00090000377E56DB | Player: AdmiralSnackbar | Faction: Tarakia | Sequence: 00000001
[GAME_SERVER] Sent 64 bytes to 192.168.0.194:1020
[WORLD_SERVER] ... Sent 572B ... seq 00000002   ← ~49s later, right after final xstorage 200
```

- i.e. final xstorage `200` → client UDP Hello → server response → world exchange → client proceeds.

### 4.2 Stall state (observed earlier)

- War backend **DOWN** during stall: PID 14788 dead, last log write `09:54:30 AM`,
  no UDP listeners (1207/1215/1255/1395/1204/1208/…).
- Client stalled after final xstorage `CH_GlobalParam02.bnd → 200`.

### 4.3 War backend restarted

- PID **27780**, started `12/07/2026, 2:00:11 PM`.
- Now listening: TCP :5000, UDP 1207 (GAME_SERVER), UDP 1215 (WORLD_SERVER_NO_UPDATE),
  UDP 1255 (WORLD_SERVER_UPDATE), UDP 1395 (WORLD_SERVER_WTF), UDP 1208/1257/1388/1397
  (shops), UDP 1216 (AREA), UDP 1204 (SQUAD), UDP 1020, UDP 1000.

### 4.4 Retest #1 (Dec 7, 2026, ~2:03–2:09 PM) — client restarted by user

XWS (PID 12968, :36000) log:

| Time | Event |
|---|---|
| 2:03:42 PM | `GET /whoami` → **200** (xenia 192.168.0.194) |
| 2:03:43 PM | `GET /title/534507D4/ports` → **200**; `POST /players` → **201**; `POST /players/find` → **201**; `DELETE /DeleteSessions` → 200 (WARN: no MAC → ignored) |
| 2:03:58 PM | `GET .../services` → **200**; `POST /xstorage/title/...` → **201**; `GET .../services` → **200**; `GET /xstorage/title/.../CH_GlobalParam02.bnd` → **200** (217,984 B) ✓; `POST /xstorage/user/...` → **201**; `GET /xstorage/user/.../CH_OnlineProfile.bin` → **200** (600 B) ✓ |
| 2:03:58 PM | **UDP Hello** → war backend `GAME_SERVER` → responded `Sent 64 bytes` ✓ |
| 2:09:23 PM | `DELETE /DeleteSessions/7C1E52B03709` → **200** (MAC-targeted) ✓ |

War backend (PID 27780) log:

```
2:03:58 PM [GAME_SERVER] Received 48 bytes from 127.0.0.1:1020
2:03:58 PM [GAME_SERVER] XUID: 00090000377E56DB | Player: AdmiralSnackbar | Faction: Tarakia | Sequence: 00000001
2:03:58 PM [GAME_SERVER] Sent 64 bytes to 127.0.0.1:1020
```

### 4.5 Retest #2 (current — in progress at last check) — Dec 7, 2026, ~2:15–2:21 PM

Client relaunched by user (`xenia_canary_netplay`, PID **27844**, started **2:15:31 PM**):

| Time | Event |
|---|---|
| 2:16:17 PM | `DELETE /DeleteSessions` (no MAC) → 200 (ignored) |
| 2:16:31–2:16:32 PM | `GET /xstorage/title/.../CH_GlobalParam02.bnd` → **200** (217,984 B) ✓; `GET /xstorage/user/.../CH_OnlineProfile.bin` → **200** (600 B) ✓ |
| 2:16:32 PM | **UDP Hello** → war backend `GAME_SERVER` → responded `Sent 64 bytes` ✓ |

- **No XWS/war activity after 2:16:32 PM** (last write times confirm). Client process **still alive** (PID 27844).
- War state (war-state.json): `season.serverDown = 0`, `maintenanceStart/End = null` → backend healthy.
- **Client elapsed since Hello response: ~4 min 40 s** (as of ~2:21 PM) vs retest #1's ~5 min 25 s until next step — comparable, so probably NOT hung *yet*, just early.

### 4.6 Client exe / config (user-provided, 2026-12-07)

- Exe: `C:\Users\JVT\AppData\Local\Temp\opencode\xexwork\smoke\client\oc\xenia_canary_netplay.exe`
- Config: `C:\Users\JVT\AppData\Local\Temp\opencode\xexwork\smoke\client\oc/xenia-canary-netplay.config.toml`
- `[Live]`: `api_address = "http://192.168.0.194:36000/"`, `api_list = "http://192.168.0.194:36000"`, `network_mode = 2`, `bind_interface = false`, `upnp = false`, `xhttp = false`, `xstorage_backend = true`, `xstorage_user_data_backend = true`, `logging = true`, `log_mask_ips = true`, `mac_address = "7C1E52B03709"`, `network_guid = "{8F1F8D7A-7293-4D53-8076-71580B595A3B}"`.
- `[Profiles]`: slot0 XUID `E000930C52B03709`, slot1 XUID `0000000000000000`.
- `recent.toml`: last run `C:\Games\Chromehounds\default.xex`, title `Chromehounds`.
- `xenia.log` in same dir: **0 bytes** (logs not landing there currently).

## 5. Current state (as of last check ~2:26 PM — UPDATED)

- Client processes: **28328** `xenia_canary_netplay` (started 2:25:41 PM — **current**, ALIVE);
  27844 `xenia_canary_netplay` (started 2:15:31 PM) — **no longer running** (likely crashed/exited).
- XWS: PID **12968**, last activity **2:26:02 PM**.
- War backend: PID **27780**, last activity **2:16:32 PM** (Hello).
- MongoDB: PID **23092**, `127.0.0.1:27017`.
- Client source IP: `192.168.0.194` (xenia); Hello source port observed: `1020`.

### Retest #2 timeline (updated)

- Client relaunched **2:15:31 PM** (PID 27844) → retest #2 sequence: DeleteSessions(2:16:17) →
  xstorage final downloads(2:16:31–32) → Hello(2:16:32, responded).
- Client process **27844 later died**.
- Client relaunched **2:25:41 PM** (PID 28328) → new sequence: POST /players(2:25:45) → POST /players/find(2:25:45)
  → DELETE /DeleteSessions(2:25:45) → GET services(2:26:02) → POST /xstorage(2:26:02) →
  GET xstorage CH_GlobalParam02.bnd(2:26:02, **200**) → CH_OnlineProfile.bin(2:26:02, **200**).

## 6. Still unconfirmed (do not claim fix / root cause yet)

### 6.1 LEADING CAUSE — `services.json` address regression (Dec 7, ~2:52 PM)
- The client's game-server address comes *directly* from `xws/src/titles/534507D4/services.json` (`querysearch[].address`):
  `services_json.cc:60` -> `TSADDR.inaOnline` -> `XNetTsAddrToInAddr` (`xam_net.cc:820/824`) -> logged as `Server IP: 127.0.0.1`.
- `services.json` was last modified **12/7 10:34 AM** and set to `127.0.0.1`; the login failures began after that.
- The working baseline (Session 11) had the status/Hello coming **from `192.168.0.194`** -- i.e. the server address was the LAN IP, not loopback.
- `XNetConnect` / `XNetGetConnectStatus` are **stubs that always return success** (`xam_net.cc:749-765`), so the title is NOT waiting on the XNet layer; it simply never proceeds to the 1215 world read when pointed at loopback.

**Change applied (config only, zero data impact):**
- `services.json` `querysearch[0].address`: `127.0.0.1` -> `192.168.0.194`
- Backup: `services.json.bak-20261207-145217`
- Endpoint re-verified live: `GET /title/534507D4/services` now returns `192.168.0.194`.
- **Pending: relaunch must show `Server IP: 192.168.0.194` in `xenia.log` and a `WORLD_SERVER` 1215 `seq 00000002` in `logs/war.log`. Until then this is a hypothesis, not a confirmed fix.**

### 6.2 `DeleteSessions` is normal client cleanup (correction)
- `DELETE /DeleteSessions` (no MAC, after whoami) = `XLiveAPI::Init()` startup cleanup; server ignores it (no MAC key).
- `DELETE /DeleteSessions/<MAC>` at shutdown = the client's own teardown (`xenia_main.cc:599`, `emulator.cc:1374`, `graphics_system.cc:283`).
- It removes only transient Mongo `sessions` docs (auto-expire 1h) + QoS temp files. It does **not** touch war state, profile, players, or xstorage.

### 6.3 Profile / parts data safety (user's explicit requirement)
- `war-state.json`: intact (`serverDown=0`, no maintenance, 22 areas, player preserved). Written on each Hello (last 2:29:07 PM).
- Backend `CH_OnlineProfile.bin`: intact (600 B).
- Backend `CH_OnlinePartsData.bin`: was **missing**; restored ~2:52 PM from the user's client copy (`client\oc\xstorage\...\CH_OnlinePartsData.bin`, 1040 B, 12/7 12:26 PM). Additive only.
- Client-local copies (authoritative newest): `client\oc\xstorage\user\0000000000000000\title\534507D4\CH_OnlineProfile.bin` + `CH_OnlinePartsData.bin` (both 12/7 12:26 PM).
- Profile client-vs-backend differ by only 5 bytes (4-byte checksum + one flag at 0x10F). No character data is being lost.
- Backups of earlier clears: `.cleared_20261207_0845`, `.cleared_20261207_1012`.

### 6.4 Do NOT use `POST /war/clear-profile` for this case
- It deletes `CH_OnlineProfile.bin` + `CH_OnlinePartsData.bin`. Per the user's requirement those must be kept. It only addresses a different "resume dead war session" hang; not applied here.

## 7. Reset performed (Dec 7, 3:03 PM) -- user-authorized, reversible

- Confirmed after the address fix: `Server IP: 192.168.0.194`, Hello received from `192.168.0.194:1020`, 64 B NeroStatus sent -- but the title then only repeats "Skipping friends presence check" and never sends the 1215 world read. That is the documented **"saved profile -> resume dead war session"** signature (status OK, world read never fires).
- User authorized a **one-time** reset so they can recreate a clean profile; persistence must remain enabled afterward.
- Action taken (nothing deleted; all copies renamed to `*.preserved-20261207-150301`):
  - backend `xws\src\xstorage\user\0000000000000000\title\534507D4\CH_OnlineProfile.bin` + `CH_OnlinePartsData.bin`
  - client-local `client\oc\xstorage\user\0000000000000000\title\534507D4\CH_OnlineProfile.bin` + `CH_OnlinePartsData.bin`
- Verified `GET /xstorage/user/0000000000000000/title/534507D4/CH_OnlineProfile.bin` now returns **204** (fresh-entry path).
- `war-state.json` untouched (4,027 B; last write 2:58:04 PM).
- Next: relaunch, create profile; with `xstorage_user_data_backend=true` the new save writes to the backend and persists.
- If the re-entry hang recurs, do **not** reset again -- fix the profile-resume path properly instead.

## 8. SUCCESSFUL LOGIN (Dec 7, 3:03-3:06 PM) -- root cause confirmed

- After the one-time reset (profile GET -> 204) the title took the fresh path and connected fully:
  - `3:03:40` GAME_SERVER recv 48B from `192.168.0.194:1020` seq `00000001` -> sent 64B.
  - `3:04:13` POST `/xstorage/user/0000000000000000/title/534507D4/CH_OnlineProfile.bin` **201** (600B) and `CH_OnlinePartsData.bin` **201** (1040B).
  - `3:04:17` WORLD_SERVER recv 48B from `192.168.0.194:1020` seq `00000002` -> **sent 572B** (previously missing).
  - `3:06:26` POST `/title/534507D4/sessions/search` **201**; POST `/sessions/0000F6048BE25E92/prejoin` **201**.
- **Root cause confirmed:** a saved/stale online profile (backend `CH_OnlineProfile.bin`, state byte `0x10F = 0x02`) made the title try to resume a dead war session -> status OK, world read never fires. Fresh entry (GET 204) + freshly saved profile works.
- New profile saved `3:04:23 PM`: 600B, same nonzero layout as the known-good client copy; flag byte `0x10F = 0x01` (the hung one was `0x02`).
- Old copies preserved as `*.preserved-20261207-150301` (backend + client).
- **Next test: logout + relogin.** If re-entry with the freshly saved profile (`0x10F=01`) works, persistence is solved. If it hangs, fix the re-entry path without wiping the profile.