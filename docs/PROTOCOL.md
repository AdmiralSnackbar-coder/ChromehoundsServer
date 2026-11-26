# Chrome Hounds — Multiplayer Transport & OpenCOMBAS Protocol Map

Reverse-engineering target: `Xam.xex` v2.0.2638.0 (Xbox 360, PPC).
Goal: recreate the online-multiplayer protocol / a compatible dedicated server.

This file consolidates the transport + patch + relay findings. `PROGRESS.md`
holds the XLive schema / session / friend protocol details.

## 1. Definitive conclusion: the in-game combat path is vanilla XNet P2P over Winsock

The C++ client (Xenia canary fork) is **NOT** built with GNS / GameNetworkingSockets.

Evidence (checked exhaustively, this session):
- `src/xenia/kernel/CMakeLists.txt` link list:
  `aes_128 fmt zlib-ng pugixml miniupnpc::miniupnpc xenia-apu xenia-base
  xenia-cpu xenia-hid xenia-vfs xenia-app-discord` + `libcurl` (curl HTTP_ONLY).
  **No GNS target, no websocket lib.**
- `third_party/CMakeLists.txt` (both AC `ac_thirdparty_cmake.txt` 903L and
  OC `oc_thirdparty_cmake.txt` 852L): libcurl vendored in-tree
  (AC: wolfSSL on Linux + Schannel on Win; OC: Schannel only).
  **No GameNetworkingSockets, ENet, libwebsocket.** grep `websocket` → 0 hits.
- `ac_kernel_cmake.txt`: links `miniupnpc::miniupnpc` (NAT port mapping) + libcurl.
- File-tree grep for `gns|GameNetworking` → 0 hits in both `ac_tree.txt` (2054)
  and `oc_tree.txt` (2007).
- `ac_curl_utils.cc/.h`: pure TLS/CA-bundle helper (`SetCurlCABundle` + variadic
  `SetCurlOptions`). Not a relay / websocket client.
- `host_transport.cc:25` comment: *"Every transport is a HostTransport until
  another kind exists."*
- `host_transport.h` / `_win.cc` / `_posix.cc`: `HostTransport final : SocketTransport`
  is a **direct Winsock** wrapper (accept/connect/send/recv/sendto/recvfrom/
  select/WIN32 event watcher). No abstraction that diverts to a relay.

Therefore the live combat data path in the emulated title is:
`XSocket` → `SocketTransport` (abstract) → `HostTransport` → **host Winsock**
(native TCP/UDP P2P, exactly like stock Xenia XNet emulation).

External deps and their roles:
- **libcurl** → HTTPS to the OpenCOMBAS backend (lobby, friends, presence,
  session directory, profile/shop). HTTP_ONLY, CA-bundle pinned.
- **miniupnpc** → UPnP NAT port mapping so direct P2P UDP can traverse NAT
  (replaces Xbox LIVE's NAT-assisted connect).
- **GameNetworkingSockets fork** (`OpenCombas/GameNetworkingSockets`) and
  **GNS relay** (`OpenCombas/xenia-gns-relay`) are **standalone repos, NOT
  wired into the C++ build.** They are the *planned* (Phase 4b) path for
  NAT-traversal / signaling rendezvous. `gns_main.go` L17/L151 references
  `gns_integration.md` as the "authoritative contract" — **that file is
  UNCOMMITTED** (searched all 9 org repos exhaustively, session 5; it exists
  only as those two comments, i.e. an aspirational design doc never pushed).

## 2. Transport abstraction (pluggable by design)

- `socket_transport.h`: abstract `SocketTransport` (Open/Close/Bind/Connect/
  Listen/Accept/Recv/Send/SendTo/RecvFrom/GetOption/SetOption/IOControl/
  EventSelect/SendBuffers/ReceiveBuffer/Select, ...).
- `XSocket` default ctor creates a `HostTransport`; a 2nd ctor accepts any
  `SocketTransport` → the seam where a GNS transport would slot in later.
- `HostTransport` is `final`; the codebase currently has exactly one concrete
  transport. The abstraction + XSocket 2nd-ctor are the **integration point**
  for the not-yet-landed GNS relay transport.

## 3. The 3 netplay patches (from `xenia-canary-netplay.config.toml`)

All three are tiny surgical NOP/replace patches on the PPC binary. Per-word
grid-aligned decode (BASE = 0x82000000). These are the *only* binary edits the
fork ships to make the title netplay-capable:

| RVA (file)     | VA (patched)   | New insn           | Original insn (decoded)      | Effect |
|----------------|----------------|--------------------|------------------------------|--------|
| 0x770778       | 0x82770778     | `0x3d2082a0` `lis r4,0x82a0` | `add r11,r11,r10` | replace an array-element address calc (0x2c-byte structs) with a literal load into r4 |
| 0x44ca70       | 0x8244ca70     | `0x60000000` NOP   | `cmpwi cr6,r3,-1`            | disable an error check after `bl 0x82448230` |
| 0x441e30       | 0x82441e30     | `0x60000000` NOP   | `mr r3,r31`                  | stop re-setting `this=r31` before `bl 0x82430fe0` |

Raw binary: `base.bin` (10 MB). Offsets 0x770778 / 0x44ca70 / 0x441e30.

Interpretation: these are the "make the live build behave like a netplay host /
accept an external peer" tweaks — they do NOT implement a protocol. The real
protocol is the unmodified XNet/XSocket P2P the title already uses.

## 4. GNS relay wire protocol (`gns_main.go`, OpenCombas/xenia-gns-relay)

WebSocket **binary** frames, little-endian. Relay is a **dumb opaque blob
forwarder** for ICE/STUN/NAT-traversal rendezvous — no payload inspection.

Frame = `[u8 op][u64 peer_key][payload...]`; `headerLen = 9`.
Client strips exactly 9 bytes before handing the blob to GNS.

Ops:
- `0x01` HELLO            `[u64 local_peer_key]`
- `0x02` SIGNAL           `[u64 dest_peer_key][blob]`
- `0x03` DEST_UNREACHABLE `[u64 dest_key]`

## 5. Fork / repo topology

Chain: `xenia-project/xenia` → `xenia-canary/xenia-canary`
  → `AdrianCassar/xenia-canary` (branch `netplay_canary_experimental`)
    → `OpenCombas/xenia-canary` (branch `xenia_netplay_opencombas`).

Tree diff (1983 common files): OpenCombas +24, AdrianCassar +71.

OpenCombas org (9 repos) — **corrected stacks (verified via trees API, session 5):**
- `xenia-canary` — emulator fork (the one under study)
- `open-combas-server` — **Go**, module `ChromehoundsStatusServer` (literally). UDP
  status + echo server, config-driven (`config/config.go` auto-generates `config.toml`):
  defaults STATUS **1207**, WORLD echo **1215**, WORLD_OLD echo **1255**, Prometheus
  `0.0.0.0:9090/metrics`. Wire: ≥31B HELLO (`"CH"` magic, 15-char XUID, 12B unknown)
  → 64B LE `ServerState` (§7.4). (README example `ServerStatusPort` /
  `[[EchoingServers]]` is stale vs `config.go` `[[Servers]]`+`Type`.)
- `open-combas-server-js` — **TypeScript/NestJS**, the main game-protocol server.
  `src/services/` (all extend `base-udp.service.ts`, dgram udp4): world 1215
  NO_UPDATE / 1255 UPDATE / 1395 WTF, area 1216, squad 1204, game/status 1207,
  shop 1208 NO_UPDATE / 1257 UPDATE / 1388 RETAIL / 1397 RETAIL_TITLE_UPDATE;
  envelope decoded by `utils/message-decoder.util.ts` (§7.3). `src/data/`: parts,
  campaign-parts, factions, maps, presidents, shop-hounds. HTTP :5000 (`main.ts`)
  is a hello/health endpoint only. DO NOT treat as legacy.
- `Xenia-WebServices` — **NestJS/TypeScript + MongoDB (CQRS)**. **Role VERIFIED
  (session 6): the XLive-equivalent web API.** README: "Web API designed to support
  the Xenia Xbox 360 emulator in providing Online and Multiplayer functionality",
  paired with the AdrianCassar netplay fork. `src/`: auth (token/recover/revoke),
  players, session (search/join/prejoin/leave/migrate/arbitration/qos/properties/
  context/leaderboards), friends, party, recent, logs, teardown, events (WS
  `/events`), presentation controllers xnet (`/whoami`, `/turn`, `/DeleteSessions`),
  title (`/title/:id/{servers,services,ports,xlast}`), xstorage, leaderboards;
  `src/titles/<TITLEID>/` per-title configs — **534507D4 = Chrome Hounds**
  (ports/services/stats.json; no servers.json) — plus `patches/` per-title client
  patch TOMLs. `API_PORT=36000` default (`.env.template`); Heroku/Procfile deploy —
  the client's built-in public default is
  `https://xenia-netplay-2a0298c0e3f4.herokuapp.com/`. Serves the client's `[Live]`
  `api_address`/`api_list` (api1-4.opencombas.org in the netplay TOML).
- `open-combas-installer` — installer
- `SoulsFormats` — **C# Souls-save (Dark Souls) format lib** — signals OpenCOMBAS is a
  **multi-game** online project, not Chrome-Hounds-only (see §7 note).
- `GameNetworkingSockets` — xenia-patched GNS (ICE iface filter, IPv6 off, STUN fix) — **standalone, not in C++ build**
- `xenia-gns-relay` — Go signaling relay — **standalone**
- `xenia-log-ingest` — log ingestion

## 7. Service → client mapping (FINAL — verified session 6)

Client network config (netplay TOML `[Live]`): `api_address`/`api_list` =
`https://api1..api4.opencombas.org/`, `network_mode = 2` (Xbox Live), `upnp`,
`xstorage_backend`. `XLiveAPI::GetApiAddress()` takes the first entry (fallback
local `192.168.0.1:36000/`; built-in public default
`https://xenia-netplay-2a0298c0e3f4.herokuapp.com/`); `BuildEndpoint()` = base+path.
Every XLive HTTP call from the fork goes there — **that host is Xenia-WebServices.**

| # | Backend repo | Transport / ports | Role | Confidence |
|---|--------------|-------------------|------|------------|
| 1 | `Xenia-WebServices` (NestJS/TS + MongoDB, CQRS) | HTTPS (`API_PORT` 36000 default; api1-4.opencombas.org in netplay TOML) + WS `/events` | XLive-equivalent web API: players, sessions/matchmaking directory, QoS, presence, friends, party, leaderboards, XStorage, per-title configs, auth, teardown. THE libcurl HTTPS surface. | **VERIFIED** (README + routes read; 1:1 match with client `XLiveAPI`) |
| 2 | `open-combas-server-js` (TS) | UDP: world 1215/1255/1395, squad 1204, game/status 1207, area 1216, shop 1208/1257/1388/1397; HTTP :5000 (hello only) | Main game-protocol server (faction/world/area/squad/shop + NeroStatus); the title talks to it directly via its own XSocket → HostTransport → Winsock UDP. | HIGH (all service files read, ports + wire verified) |
| 3 | `open-combas-server` (Go `ChromehoundsStatusServer`) | UDP: STATUS 1207 + WORLD echo 1215 + WORLD_OLD echo 1255 (default config) | Perf-tuned status/echo server for the same ports: 64B `ServerState` on 1207, packet echo on 1215/1255 (§7.4). Deployment binds Go OR TS per port (Go = status/echo-only mode). | HIGH (main/config/status/validation all read) |
| 4 | `xenia-gns-relay` (Go) | WS binary (9-byte header) | Phase 4b ICE/STUN signaling relay — not in the build (§4) | HIGH |

`SoulsFormats` (C# Souls-save lib): OpenCOMBAS is a **multi-game** project; the
game-protocol server is generic, not Hounds-specific.

### 7.1 Discovery bridge — how the title finds the UDP game servers

`XLiveBaseApp::XOnlineGetServiceInfo` / `XOnlineQuerySearch` →
`XLiveAPI::GetServices()` → `GET {api}/title/534507D4/services` →
`src/titles/534507D4/services.json`:

    { "querysearch": [ { "address": "127.0.0.1", "port": 1215 } ] }

→ xenia fills the title's `X_ONLINE_SERVICE_INFO` (matched by service id,
`xlivebase_app.cc:815`) → the title sends its raw UDP game protocol to that
address:port. That is the HTTPS→UDP handoff between service #1 and #2.
Also per-title from XWS:
- `GET /title/{id}/ports` → `ports.json` (CH binds 3704/1000/124) →
  `XLiveAPI::DownloadPortMappings()` → UPnP `AddMappedConnectPort/AddMappedBindPort`.
- `GET /title/{id}/servers` → `servers.json` → `X_TITLE_SERVER[]` (CH has no
  servers.json — its game servers are distributed via services.json instead).
- `GET /title/{id}/xlast` → optional matchmaking XLAST (gated, §8.6).
- Player P2P port: `XLiveAPI::GetPlayerPort()` = **36000** (POSTed on every session
  create; XWS README: "ports 3600X for players, 3601X for title servers").

### 7.2 Client HTTPS surface (`XLiveAPI` ↔ XWS routes)

Client `xe::kernel::XLiveAPI` (`src/xenia/kernel/XLiveAPI.{h,cpp}`), libcurl
Get/Post/Delete/GetMulti + pinned CA bundle. Verified pairs (client → XWS):

- `GET whoami` → `/whoami` (observed source IP, or `?mac=` synthetic IP) — sets
  the console's online IP (`XNADDR`)
- `POST players` → register player (xuid, gamertag, machine id, hostAddress,
  MAC, dashboard+title settings); then `POST players/find` verifies the XUID
- `POST players/presence` / `players/setpresence` → friends presence / own state
- `POST players/findusers`, `players/setsettings`, `players/getsettings`,
  `GET players/deletemyprofiles`
- `POST title/{id}/sessions` → create (hostAddress, MAC, port 36000, flags,
  slots, media id, base64 XLAST matchmaking queries)
- `GET title/{id}/sessions/search` → session search / title sessions
- `GET title/{id}/sessions/{sid}` (+ `/details`) → get/details
- `POST .../{sid}/prejoin` / `join` / `leave` → join handshake (member XUID sets)
- `POST .../{sid}/modify` / `migrate` → modify / host migration
- `POST|GET .../{sid}/properties` (+`/{queryId}`) → session properties
  (matchmaking-filtered: SPA `is_matchmaking` properties + PUID/hostname)
- `GET .../{sid}/arbitration` → XSessionArbitrationRegister results
- `POST|GET .../{sid}/qos` → QoS payload exchange (the P2P NAT/quality data)
- `POST .../{sid}/leaderboards` → flush stats
- `POST leaderboards/find|enumerate|estimate-rank` → leaderboard reads
- `GET title/{id}/servers` / `services` / `ports` → title server/service/port config
- `/xstorage/*` → XStorageBuildServerPath/Delete/Download/Upload/Enumerate
- `DELETE title/{id}/sessions/{sid}` / `DELETE DeleteSessions[/{mac}]` → cleanup
- `GET {api_address}` (root) → heartbeat / connectivity check

Server-ready with **no client call site found yet** (§8.4): `GET /turn` (Cloudflare
TURN/STUN credentials for GNS ICE — client should use these instead of its
gns_stun_/gns_turn_ CVARs), `POST /auth/token|recover|revoke`, `POST /friends/
request|accept|decline|cancel|remove` + `GET /friends`, WS `/events` (snapshot +
presence deltas; server comments say the client uses libcurl plain-WS),
`POST /goodbye` teardown.

Gamerpics are the one client dependency outside these services:
`https://xboxgamer.pics/api/...` + `https://assets.xboxgamer.pics/titles/{tid}/{tile}.png`.
`xam_live_hive.cc` serves titles a static dump of the ORIGINAL Xbox LIVE "hive"
config (ProdNet: userpresence/eds/profile.xboxlive.com, ...) via
`GetLiveHiveValue(name)` — reference data, not a backend.

### 7.3 Game-protocol UDP envelope (verified, `message-decoder.util.ts`)

4-byte leading ID; ASCII "sequence" starting at byte 4 (decoder reads bytes 4–29,
26 B); `"0009"` prefix → first 16 chars = XUID, rest = real sequence; `"HELLO"`
special. After a null terminator: ASCII gamertag, faction `'A'`/`'B'`/`'C'`,
optional comma-separated info. World/area/squad/shop replies copy the 0x20-byte
request header and append the service body; field tables in PROGRESS.md
("OpenCOMBAS PROTOCOL"). Client-side parse of the world body: §7.5.

### 7.4 Status wire — port 1207 (Go `ChromehoundsStatusServer` + TS `server-status.ts`)

Request HELLO (≥31 B): `"CH"` magic (Go validates bytes 0-1; Go full magic
`"CH00"`), 15-char ASCII XUID (fallback `"0090004EA25063"`), 12 B unknown.
Response (64 B, Go LE-encoded `ServerState`):

    [0..31]   header (Go: "CH00" + client XUID echo + unknown; TS: "CH" + 23×'0' + '1' + pad)
    [32..35]  season   (TS 01 00 00 00 / Go 03 00 00 00)
    [36..39]  version  (00 00 10 00 both)
    [40..46]  serverTime  7B [year&0xFF, year>>8, month, day, hour, min, sec]
    [47]      flag 0x04
    [48..54]  maintBegins 7B     [55] flag (TS 0x12 / Go 0x04)
    [56..62]  maintEnds 7B       [62] flag 0x00
    [63]      serverDown (0 = up)

TS puts maintenance 1–2 years out (all lobby dialogs closed); Go `CreateStatus`
uses now−12h/+12h (clock inside the window — see §8.5).

### 7.5 In-game world/area protocol — binary-confirmed client side (session 6)

Found via structural stride scan (`mine4.py`: mulli-60 ∩ li-0x21c) and decoded
with `fdis.py`. Module `0x8234e400–0x8234f600` in `base.bin` is the client
counterpart of `open-combas-server-js` — the first in-game wire format verified
directly from the title binary.

World-state object (ctors 0x8234e570 / 0x8234ea98, vtable @ 0x82048388):
- +0x18: 0x1c-byte header copy; +0x50: **FactionData[3] × 0x3c**
- +0x104: 3 × 0x1c records; +0x160 / +0x1a8: 3 × 0x18 each; +0x1f8: 0x60-byte blob
- +0x1f4: faction byte ('B'/'C' → index −0x42/−0x43); +0x158/+0x15c: faction-select
  state; +0x40: 0x20-byte request header (copy helpers 0x8234e7a0/0x8234e7c0)

World body (0x21c) parse — `sub_8234ec58` (loops ×3):

    +0x1c..0xd0    3 × FactionData (0x3c)          ← matches the TS world server
    +0xd0..0x124   3 × 0x1c records
    +0x124..0x16c  3 × 0x18 records
    +0x16c..0x1b4  3 × 0x18 records
    +0x1b4         3 bytes (per-faction flags)
    +0x1b7 byte, +0x1b8 u32, +0x1bc..0x21c 0x60-byte blob

FactionData binary confirmations: stride 0x3c; **+0x14 Pay Rate** (exchange_rate,
read by `sub_8234f2a8` which converts values between factions); **+0x3a Dead Flg**
(also read by faction-pick `sub_8234eb40` via +0x50+0x3a+i*0x3c — implements the
TS comment "lobby counts Dead Flg and joins a squad party while fewer than two
[countries] are set").

Area record (stride 0x1c) ingest `sub_8234e818`: faction char @ +1, flag bytes
@ +0x18/+0x19/+0x1a → 3-bit mask — confirms the TS area layout (flags at
+24/+25/+26); a faction change sets a "changed" flag (+0x70).

Message IDs (dispatch `sub_8234efa8`):
- **0x6002** status request → builds & sends **0x6003** (0x220 payload from state)
- **0x6003** status data in (same layout, +4 shifted: FactionData @ +0x20)
- **0x6004** world body 0x21c in (FactionData @ +0x1c) — the layout the TS world
  server emulates; parsed into state, sets an "updated" flag
- **0x6005** error path; **0x6008** 4-byte status notify

Buffer sizes seen: 0x20 header, 0xe0 request (`sub_8234e930`), 0x21c/0x220 world,
0x2dc area request (`sub_8234f548`), 0x4e0 squad — squad-module ctor
`sub_8234e458` keeps two 0x4e0 buffers at +0x78/+0x558 plus 19-byte fields at
+0x25/+0x4b (gamertag-sized).

Infrastructure: send layer `sub_8270d158` / `sub_8270d1e8` (id+size) /
`sub_8270d2b8` (buffer); session globals 0x828F5A0 / 0x828F5A8 / 0x828F578
(sends gated on +0xb58/+0xb5c fields); pool allocator `sub_826d9248` via global
0x822FA090; message-ID dispatch table @ 0x82048384; memcpy 0x82759fb0.

**Correction of the TS source comment**: "labels logged by Function_823BD228" is
misleading — 0x823bd228 is mid-function of a different subsystem (its own
'A'/'B'/'C' faction switch at 0x823bd2a8 storing to +0x330/+0x334/+0x338;
HRESULTs 0x8007000E/0x80004005, 0xABAD0BA fill, 0xa4e = 2638), and the English
FactionData labels are NOT ASCII strings in base.bin (scan = 0 hits) — they are
the TS author's own field names. The LAYOUT, however, is binary-verified above.

### 7.6 In-game protocol stack — squad/area/shop + send layer (session 6, cont.)

**Outbound wire record** (0x21d-byte queue slots; writer `sub_8270bc48`,
segmented variant `sub_8270bdb0`, short-string `sub_8270bf48` ≤20 chars):

    +0x00  8B prefix (sub_82706950; type byte @ +2: 7 = normal, 0x14 = segmented,
           0x13 = short string)
    +0x08  u64 destination (session-global +0x130 / +0x1b0, or peer-table match)
    +0x10  u32 message ID
    +0x14  u16 payload size
    +0x16  u16 flags / sequence
    +0x18  payload

Request-record layer (`sub_823453c8` factory, appends to the module tx buffer at
+0x488): `[0x20-byte header — 16B session block from +0x38 via sub_823441c0;
this is the TS "leading ID + 26-byte ASCII sequence" header][NUL-terminated CSV
string at +0x20][fixed-size body registered via sub_82344dd8]`, with a running
u16 checksum of type IDs. CSV strings come from the format table 0x82048064-0x820480f8
(`%s,%lld,%s,%c,%d,%d`, `%s,%s,%lld,%s,%d,%d`, … — the TS envelope's
gamertag/faction/comma-info; `%lld` = XUID). Record types:

| type | size | meaning | reply parser |
|------|------|---------|--------------|
| 0x00 | —    | "Hello!" (6B, sub_8234ae28); "c_get_serverinfo" (str @ 0x82838824) | — |
| 0xb5 | 0x2c | player info (fmt 0x82048064) | 0x8234ae60: status char '1'/'2', 18B @ +2, 18B @ +0x15 |
| 0xb8 | 0x4e0| SQUAD body | 0x8234af00 |
| 0xbb | 0x20 | header/handshake | 0x8234af98 (same status+18B shape) |
| 0xbf | 2    | flag pair (fmt 0x82048094) | 0x8234b1a8 |
| 0xc3 | 0x21c| WORLD body | 0x8234aff0 |
| 0xc4 | 0x2dc| AREA body | 0x8234b0c0 |
| 0xc5 | 0xe0 | 6 × 0x20 records | 0x8234b110 |
| 0xc6 | 0x3c | faction-sized record | 0x8234b160 |

Replies are matched to pending requests by a 5-dword signature (`sub_8234bac8`)
and parsed by **schema-template strings** (`sub_82344258`; templates at
0x82047F80-0x82048060; `C`=char array, `I`=u32, `S`=u16, `X`=u64, with counts):

- `"C,I2,C,I5,S,I4,C3"` = **FactionData (0x3c)** — byte-identical to the TS table
- `"C20, I11, C20, I2"` = squad base (0x5c): team name, 11 ints, 20-char name, 2 ints
- `"S4, C3"` ×16 @ +0x5c = emblem/color slots (0xc each)
- `"X1, C37"` ×20 @ +0x120 = **members: [u64 XUID][37B name][flag @ +0x2c]**
  (0x30 each; 0x120+20×0x30 = 0x4e0 ✓ — TS "20 max members" confirmed)
- Squad-body **byte0 = status** (client `sub_8234af00` clears the whole record
  when byte0 is non-zero; the empty-team reply is status 1) and the C20
  team-name field shares byte0 → a real team's name starts at **+1** (19
  chars) — verified live during the war-backend P2 implementation (session 8)
- `"S,C,I6,C3,C3"` ×25 @ +0x20 = **area records** (0x1c stride ✓)
- `"C21,I"` = body base (status string + u32 time); `"C20,I"` ×6 @ +0x124;
  `"I2,C2"` / `"I2"` ×3 @ +0x1bc/+0x1e0 (0xc stride) = world sub-records
- `"S2, C65, C65"` = shop-style name+description records (65 chars each);
  also `"C20, I7, S1, C2"`, `"I1, S2, C4"`, `"I1, C20"`, `"I2, C4"`, `"I50"`

**Squad sync (0x7001, `sub_8234de88`/`sub_8234e0b8`)**: payload 0x4f8 =
[0x4e0 body][0x13 gamertag][4B]. Version counter @ body+0x58; rebroadcast flag
@ +0x4f4. Newer → stored to buffer2 (+0x558) and diffed against buffer1 (+0x78)
by five change detectors (`sub_8234d248` emblem slots, `d2a8` identity bytes,
`d308` member-count bytes, `d368` member roster — rosters at +0x198/+0x678 =
teambuf+0x120 — and `d4c8` the 11 base ints @ +0x8c vs +0x56c), OR-ing into the
changed-mask +0x6c. Older/equal → **reply with OWN buffer** (`sub_8270d2b8`) —
gossip anti-entropy. State machine 0x1001-0x1008 gates on status chars == '1'
(0x31). `sub_8234d110` packs the 16 emblem slots into the 0x84 summary;
`sub_8234cee0` advertises own team via `sub_8270d158` (0x7001, 0x4f8).

**Area**: request 0x2dc via `sub_8234bf50` (type 0xc4, built by `sub_8234f548`);
reply = 25 × 0x1c records; ingest `sub_8234e818` (faction char @ +1, flags
@ +0x18/19/1a → 3-bit mask, faction-change flag @ +0x70).

**Shop (module ~0x8219b400)**: message IDs **0x900c / 0x900d** (4-byte payloads
to computed u64 destinations via `sub_8270d2b8`); section requests via
`sub_8219b2c8` with section sizes **0x3f4 / 0x3f5** (matches TS shop
SECTION=0x3f4); lineup buffer **0x26d4** (`sub_8219b610` type 3 alloc);
shop states 8 / 0xa.

**Peer/session infrastructure**: peer table at session-global (0x82953B24)+0x2a8
(0x80-byte entries, u64 ID @ +0x28, next @ +0x84); segmented sends use 0x18-stride
segment tables @ +0x2b3c with +0x1cd+idx sequencing; default-dest sends go to
session+0x188 (`sub_8270b8f0`) vs targeted (`sub_82708370`); peer enumerator
`sub_8270d388` (32-bit member mask @ +0x18 → 0x18-byte peer records
[u64 + blob]); socket pump `sub_82345508` (0x1100-byte ops, handles WSAEWOULDBLOCK
0x2733); pool allocator `sub_826d9248` via global 0x822FA090.

**Original Xbox LIVE web-service path table** (ASCII at 0x8286f169-0x8286fca3 —
this is the schema URL data `SchemaInMemory::GetTaskUrl` reads; resolves the old
§8.7 question):

- `/xqry/{search,add,findfromids,remove,removeid,select,update,updateid}.ashx`
  → XOnlineQuerySearch / matchmaking queries
- `/xmatch/{xmatchhost2,xmatchhostdelete2,xmatchclient2}.ashx` → session create/join
- `/XArb/{Register,ReportResult,TimeExtend}.ashx` → XSessionArbitrationRegister
- `/stfd/{readfile,writefile,enumeratefiles,removefile,resolvename}.ashx` → XStorage*
- `/xsig/{VerifySignature,CheckRevocation}.ashx` → XStringVerify
- `/xstats/{xstatread,statpost,xstatenumbyrank,numbyrating,numbyuser,xstatsreset,
  xachievement*,syncachievements,syncsettings,synctitles,cleartitle}.ashx`
- `/msgserver/{msgserver,vetstring2,getstring2}.ashx`
- `/xpnfront/{xpresence,xmessaging,xteams,xnotification}.srf`
- `/fbserver/{submitreview,enumsentreview,enumrecdreview,getaggreview,
  submitcomplaint}.ashx`
- `/xuacs/Xe*.ashx` (30+ account ops: XeGetAccountInfo, XePassport*, ChangeGamertag…)
- `/xbos/Xe*.ashx` (offerings, banners, content)

The fork's unmarshallers map these LIVE paths onto the XWS routes of §7.2
(players ↔ xuacs, sessions ↔ xmatch/XArb, xstorage ↔ stfd, leaderboards ↔ xstats).
Also found: `#XCH` @ 0x8283912e (CH protocol marker), `xHello!`/`Hello!` @ 0x8283881b,
`"000056"`/`"I50"` template strings @ 0x82047F80/0x82048060.

### 7.7 Client WRITE path — complete (session 6, wave 3)

Decoded via a caller-map scan (`mine5.py` bl-scan + `ptrscan.py` data-ref scan)
plus disassembly of the lobby/garage/UI callers. Full outbound vocabulary:

| type | size | CSV / payload | semantics |
|------|------|---------------|-----------|
| 0x00 | —    | "Hello!" (6B) / "c_get_serverinfo" | greeting / server-info probe |
| 0xb5 | 0x2c | `%s,%lld,%s,%c,%d,%d` = [name][XUID u64][team][faction char = idx+0x40 → 'A'/'B'/'C'][p3][p4] | SQUAD JOIN announce |
| 0xb6 | 0x28 | `%s,%s,%lld,%s,%d,%d` | player-info write |
| 0xb7 | 2    | `%s,%s,%s` | squad leave/flag write |
| 0xb8 | 0x4e0| [own team buffer this+0x78] | SQUAD BODY push (create/update) |
| 0xb9 | 0x3c | member record (endian-swapped via sub_8234b4a0) | MEMBER ADD/REMOVE |
| 0xba | 0xe4 | 16 × "S4,C3" emblem slots (template-validated first) | EMBLEM/TEAM-COLOR SET |
| 0xbb | 0x20 | [string] | header/handshake |
| 0xbf | 2    | `%s,%s,%d` ([this+0x188][stack][bool]) | flag/command pair |
| 0xc2 | 0x235| [string] | list request (unnamed) |
| 0xc3 | 0x21c| [session string] | WORLD request (read) |
| 0xc4 | 0x2dc| [session string] | AREA request (read) |
| 0xc5 | 0xe0 | [session string] | 6×0x20-records request (read) |
| 0xc6 | 0x3c | `%s,%d,%d,%d` = [session string][byte][short][byte] | faction-context request (faction-select UI) |
| 0xcc | 0x39 | [string] | (unnamed) |

**Squad op suite** (`sub_8234d588`–`sub_8234dcf0`, lobby controller
0x82346000–0x82348000): each op gates on session state + the faction-bitmask
global 0x8292DAE8(+0x24 index / +0x30 mask) and advances the 0x1001–0x1008
state machine — JOIN → 0xb5 (copies an 0x11-byte team name); LEAVE → 0xb7;
SQUAD PUSH → 0xb8 (this+0x78); MEMBER ADD/REMOVE → 0xb9 (fields from a 0x30
member entry); EMBLEM → 0xba (packs 16×0xc); plus d748/d830/dcf0 variants.
The lobby controller also writes a contribution/role value CLAMPED to 100
(0x64).

**UI-side message families** (vtable-dispatched from the method table at
0x82048584-0x820485c0; module registry at 0x820df4f0-0x820df708):
- 0x2015 (0x3c: [0x1c][0x20]) and 0x1455 (0x404/0x405) — faction/war-select UI
  (0x82140000-0x82147000; gates choices on FactionData dead flags
  `+0x50+0x3c·i+0x3a`)
- 0x2011, 0x4007 (0x110), 0x400a (0x4e0 team buffer) — GARAGE/emblem UI
  (0x82186000-0x8218d000; 0x514/0x1194 garage buffers; FactionData
  addressing for faction colors)
- 0x6005 → reply 0x6006 (0x2e0 = [0x1c][25 × 0x1c area records]) and 0x6007
  (0x2dc) — AREA GOSSIP among peers (area module 0x82350000+, extends the
  world-state object, vtable 0x820485B4, six 0x11f8 sub-objects, 0x94-byte
  area slots)
- 0x900c/0x900d — shop (states 8/0xa, sections 0x3f4/0x3f5, 0x26d4 lineup)

**Reply parsers for the new types** (template-driven, `sub_82344258`):
- SHOP REPLY — 2 × 0x3f4 sections, each `[C20, I7, S1, C2 base][50 ×
  "I1,S2,C4" (0xc) records]` — 50-item parts lineup per section
- ROSTER — 40 × "I1, C20" (int + 20-char name, 0x18 stride)
- LISTS — 10 × "S2, C65, C65" (0x86); 2 groups of 10 × "S1, C66, S1, C5"
  (0x4c at +0x18 and +0x310)
- STATS — "I50" (50 ints) at +0x394
- **Wire byte order = LITTLE-ENDIAN** (swap helper sub_8234b4a0; matches Go
  binary.LittleEndian + the TS "client swaps them" comment)

**KEY QUESTION RESOLVED — there is NO battle-result write.** All 17 write
types are lobby/squad/identity/emblem/garage/shop/faction management or read
requests; the 0x6005/0x6006 area exchange is peer gossip of the current map
view. Match outcomes therefore flowed **server-side** — SEGA's title servers
consuming LIVE session/arbitration data (the /XArb/Register|ReportResult|
TimeExtend.ashx and /xstats endpoints in the LIVE path table; XWS implements
session arbitration). ⇒ **The persistent war can be built SERVER-SIDE from XWS
sessions/arbitration/stats — no additional client RE is required.**

bl-decode correction: the session-3 "byte-delta" claim was an off-by-one
artifact (its ground truth used stub+1 addresses). Self-test on 4 known call
sites: standard `target = site + sext24(LI)<<2` = 4/4 OK, byte-delta = 0/4
(`mine5.py`).

## 8. Open questions / next steps

1. ~~`gns_integration.md`~~ — **RESOLVED**: uncommitted; comment-only refs in
   `gns_main.go`. §4 (relay wire) + §7 (mapping) are the contract.
2. ~~Which server serves what~~ — **RESOLVED** (sessions 5+6): see §7;
   `Xenia-WebServices` role VERIFIED as the XLive-equivalent API.
3. RE direction, now concrete:
   - (A) ~~title-side RE~~ **EXECUTED (session 6, two waves)**: stride scan found
     the world/faction module (§7.5), then the full stack decode covered the
     squad/area/shop handlers + send layer + record/reply formats (§7.6),
     including the schema-template parser and the original LIVE .ashx path
     table. Remaining: template-parser internals (`sub_82344258`), the final
     socket encode (`sub_82706950`/`sub_8270b8f0`/`sub_82708370`), the shop
     0x26d4 lineup parse, the 0x82186000–0x8218d000 second cluster, and a
     gzip-magic scan for the compressed SPA blob (schema ORDINALS; the URL
     paths are already found as plaintext — §7.6).
   - (B) Phase B backend: §7.2/§7.3/§7.4 + §7.5/§7.6 (full client-side spec)
     fully specify a compatible server.
4. Client call sites not yet located (routes exist server-side): `/friends/*`,
   WS `/events`, `/goodbye`, `/turn`. Check `user_tracker.cc` / newer AC-branch
   commits.
5. Go-vs-TS status discrepancies to settle per deployment: season byte (03 vs
   01), maintBegins flag (0x04 vs 0x12), maintenance window (±12h vs 1–2yr),
   1215/1255 echo-vs-world overlap (a deployment binds one impl per port).
   README config example is stale vs `config.go`.
6. XLAST gap (XWS title.controller notes): CH ships the SPA (278 stats views →
   leaderboards/contexts/properties/achievements declared by the title) but NO
   XLAST → `GetQueryData()` returns an empty Query for every id → matchmaking
   has no query definitions. XWS can serve `/title/534507D4/xlast.xml` but gates
   it behind `XLAST_SERVE_ENABLED` because a served XLAST makes xenia's session
   search skip filtering entirely (HasXLast() gating in xsession.cc).
7. ~~Confirm which backend endpoints (`schema.GetTaskUrl`) the title hits~~ —
   **RESOLVED (twice over)**: marshalled-task URLs come from the TITLE's
   in-memory schema (`SchemaInMemory::GetTaskUrl(schema_index)` —
   url_offsets/url_data tables) — **and the URL DATA is plaintext in the image
   at 0x8286f169-0x8286fca3: the original Xbox LIVE .ashx/.srf path table**
   (xqry/xmatch/XArb/stfd/xsig/xstats/msgserver/xpnfront/fbserver/xuacs/xbos —
   see §7.6). The "gzip-compressed schema" hypothesis is retired for the URL
   table (a gzip scan is still worth doing for the SPA's ordinal/index blobs).
   Named schema ordinals: 0x0305 XOnlineQuerySearch, 0x0583 XInviteSend,
   0x0602/0x0604/0x0636 XAccountGetUserInfo/PointsBalance, 0x0613
   XPassportGetMemberName, 0x0704 XUserEstimateRankForRating, 0x0801
   XStringVerify, 0x0A03 XUserFindUsers, 0x0E11–0x0E15 XStorage*.
8. **Persistent-war gap — (a) RESOLVED (session 6, wave 3; §7.7)**: the client
   WRITE path is fully decoded (17 record types — all lobby/squad/identity/
   emblem/garage/shop/faction management; **no battle-result record exists**).
   KEY QUESTION ANSWERED: war outcomes were derived server-side from LIVE
   session/arbitration data (/XArb + /xstats in the LIVE path table; XWS
   implements session arbitration) ⇒ the persistent war can be built from XWS
   results with NO further client RE. REMAINING for the war: (b) war-rules
   reconstruction (design — FactionData IS the economy schema, §7.5/§7.6) and
   (c) the dynamic DB-backed backend with result ingestion (base deployment
   per §8.9; the TS servers are a static facade: hardcoded factions,
   maps.ts ownership, always-empty squads).
9. **Local deployment checklist** (ready to smoke-test, validated against §7):
   MongoDB + Xenia-WebServices (`API_PORT=36000`, `SSL=false`,
   `xstorage=false`); open-combas-server-js for 1204/1207/1215/1216/1255/1257/
   1388/1395/1397; point the netplay TOML `[Live]` `api_address` at
   `http://<LAN-IP>:36000/` (plain HTTP is fine — the built-in default local
   server is scheme-less `192.168.0.1:36000/`); `services.json` querysearch
   address → LAN IP for multi-PC; do NOT double-bind 1207/1215/1255 with the
   Go server; the client needs a prebuilt netplay fork (no local C++
   toolchain); combat is P2P — UPnP/port-forward for internet play; gamerpics
   degrade offline (`xboxgamer.pics` CDN).
   **VERIFIED session 7** — executed end-to-end locally: ocjs 34/34 wire checks
   (`smoke\smoke_udp.py`); XWS booted via mongodb-memory-server with /whoami +
   the discovery bridge live and POST /players + POST sessions = 201. Direct-
   scripting formats: Xuid = 16 hex, **MacAddress = 12 hex**, Gamertag ≤ 15,
   settings omittable (defaults applied). War-backend design: `WAR-BACKEND.md`.

## Files (private reverse-engineering working set — analyzed to produce this documentation; not distributed with this repo)

- `PROGRESS.md` — multi-session state + XLive schema/OpenCOMBAS wire protocol details
- `disasm2.py` — per-word grid-aligned PPC disassembler (BASE=0x82000000)
- `base.bin` — 10 MB raw binary (patch offsets 0x770778,0x44ca70,0x441e30)
- `mine/cluster0_disasm.txt` — 2120 insn, 65 import annotations
- `mine/clusters.csv`, `mine/xref_sites.csv` (30 bl), `mine/imports.csv`
- `ac_xsocket.cc` (42KB), `ac_ht_1/2/3.{cc,h}` (host transport)
- `ac_net_1..5` (netplay util, xlivebase_app, xlivebase_task)
- `ac_netplay.toml`, `ac_curl_utils.{cc,h}`, `ac_kernel_cmake.txt`,
  `ac_thirdparty_cmake.txt`, `oc_thirdparty_cmake.txt`
- `ac_tree.txt` (2054), `oc_tree.txt` (2007)
- `gns_main.go` (7606B, relay protocol; `gns_integration.md` refs at L17/L151 = uncommitted)
- `ac_xlive_api.h/.cpp` — client↔backend HTTP contract (XLiveAPI, libcurl)
- `ac_schema_in_memory.h/.cc` — title XLiveBase schema resolver (GetTaskUrl)
- `ac_friends_manager.*`, `ac_presence_manager.*`, `ac_xam_live_hive.*` — client
  integration files (hive = static ProdNet LIVE config table)
- `xws_*` — Xenia-WebServices: README, main.ts, env.template, settings.json,
  `534507D4_{ports,services,stats}.json`, {xnet,title,session,player,friends,auth}_
  controller.ts, events_gateway.ts, process_client_address.ts
- `ocjs_*` — open-combas-server-js: main.ts, app_module, base_udp_service,
  message_decoder, {world,area,squad,shop,game}-server services, server_status,
  date_utils
- `ocgo_*` — open-combas-server: README, main.go, config.go, udp.go,
  echoServer.go, statusServer.go, status.go, validation.go, server_constants.go
- `oc_repo_tree_{Xenia-WebServices,open-combas-server-js,open-combas-server}.txt`
  — full repo file listings (API, session 6)
- `oc_xlive_api.h/.cpp`, `oc_user_tracker.*`, `oc_friends_util.*`,
  `oc_xsession.*` — OC-branch client files (call-site hunt, XLAST gating);
  `xws_code.js` — XWS web dashboard (/chapi consumer)
- `mine3.py` (string/anchor scan → `mine/anchors.txt`), `mine4.py` (stride
  scan → `mine/stride_scan.txt`), `fdis.py` (parameterized disassembler with
  lis/addi address composition + string annotation → `mine/f823bd228.txt`,
  `mine/f8234ec00.txt`, `mine/f8234e400.txt`)
- `dumpstr.py` (VA-range string dumper), `scan2.py` (protocol-string + template
  hexdump scan) → LIVE path table 0x8286f169+, templates 0x82047F80+
- `mine/f8234de00.txt` (squad 0x7001 + state machine), `mine/f8234bc00.txt`
  (request builders + format strings), `mine/f82345380.txt` (record factory),
  `mine/f8234ba40.txt` (submit/reply matching), `mine/f8234ae00.txt` (reply
  parsers + templates), `mine/f8234ce00.txt` (squad change detectors/summary),
  `mine/f8270d100.txt` + `mine/f8270e600.txt` (send/queue + registration),
  `mine/f8270bc00.txt` (queue record writer + peer table),
  `mine/f8219b400.txt` (shop 0x900c/0x900d + sections 0x3f4/0x3f5)

## Changelog
- **Session 5**: corrected repo stacks (Go/TS not C++); added §7 service→client
  mapping table; marked `gns_integration.md` uncommitted (§1, §8.1); added
  SoulsFormats multi-game note; flagged `Xenia-WebServices/src/` + `udp.go`
  wire-format enumeration as the remaining TODO pending rate-limit reset.
- **Session 6**: rate limit confirmed reset → 3 service trees + 48 key files
  fetched; **Xenia-WebServices role VERIFIED** (XLive-equivalent API; §5);
  service→client mapping FINAL (§7.1 discovery bridge via
  `titles/534507D4/services.json`, §7.2 XLiveAPI↔XWS endpoint table, §7.3
  envelope, §7.4 64B status wire); §8 updated (unlocated client call sites,
  Go-vs-TS discrepancies, XLAST gap, schema-table RE anchors).
- **Session 6 (cont.)**: next-steps 4+5 executed — remaining `/friends` /
  `/events` / `/goodbye` / `/turn` call sites = NONE in either branch (friends =
  `friends_xuids` CVAR + presence polling; `/chapi` = web dashboard); string
  anchors NEGATIVE (labels/magic/URLs not ASCII → SPA likely gzipped);
  **stride scan found the in-game world/faction module 0x8234e400–0x8234f600** —
  FactionData body+0x1c/stride 0x3c/+0x14/+0x3a, area-record layout, message
  IDs 0x6002–0x6005/0x6008 binary-confirmed (new §7.5); `Function_823BD228`
  claim corrected (different subsystem; TS labels are the author's own names).
- **Session 6 (cont. 2) — full wire stack decoded (new §7.6)**: outbound queue
  records (0x21d slots: prefix/dest u64/msgID/size/flags/payload); request
  record layer (0x20 header + CSV string + fixed-size body; types 0x00-0xc6);
  CSV format table 0x82048064+; "Hello!"/"c_get_serverinfo"; schema-template
  parser `sub_82344258` with type strings (FactionData byte-identical, squad
  base+16 emblem slots+20 X1,C37 members, 25 area records, C21,I base);
  squad 0x7001 gossip sync + 5 change detectors + 0x1001-0x1008 state machine;
  shop 0x900c/0x900d + sections 0x3f4/0x3f5 + 0x26d4 lineup; peer table
  +0x2a8 / enumerator +0x18 records / socket pump (WSAEWOULDBLOCK); and the
  **original Xbox LIVE .ashx/.srf path table found plaintext at
  0x8286f169-0x8286fca3** (xqry/xmatch/XArb/stfd/xsig/xstats/… — the schema
  URL data; §8.7 resolved).
- **Session 6 (cont. 3) — goal restated + roadmap re-planned**: the goal is the
  PERSISTENT WORLD BATTLE (Neroimus War), and the current stack does not
  implement it — the TS servers are a static facade (hardcoded factions,
  static area ownership, always-empty squads, no result ingestion; §8.8).
  Roadmap re-ordered around the war: client WRITE-path decode (0xb5/0xbb/
  0xbf/0xc5/0xc6 + un-decoded handlers) → war-rules reconstruction → dynamic
  DB-backed backend; local deployment checklist added (§8.9). Old fidelity
  steps (SPA ordinals, cluster-0 combat) demoted to non-critical.
- **Session 6 (cont. 4) — WRITE PATH COMPLETE (new §7.7)**: 17 record types
  named (JOIN 0xb5 with faction char, squad push 0xb8, member 0xb9 LE-swapped,
  emblem 0xba, leave 0xb7, player-info 0xb6, faction-context 0xc6, plus
  0xc2/0xcc); squad op suite sub_8234d588-dcf0 with states 0x1001-0x1008;
  UI families 0x2015/0x1455 (faction select on dead flags), 0x2011/0x4007/
  0x400a (garage), 0x6005→0x6006/0x6007 (area gossip, 0x2e0 = 25-area list);
  SHOP REPLY decoded (2×0x3f4 = [C20,I7,S1,C2][50×(I1,S2,C4)]); rosters
  40×(I1,C20); wire = LITTLE-ENDIAN; method table 0x82048584+ / module
  registry 0x820df4f0+ found. **KEY QUESTION RESOLVED: no battle-result
  write exists → war state is LIVE-derived → the persistent war is buildable
  server-side from XWS arbitration/stats with no further client RE** (§8.8).
  bl-decode corrected to the standard PPC form (session-3 byte-delta claim
  was an off-by-one artifact).
- **Session 7 — SMOKE TEST PASSED + WAR-BACKEND DESIGN**: both stacks deployed
  from source (codeload zips + npm ci + nest build); ocjs 11 UDP services live
  and byte-verified (34/34: FactionData field-by-field, NeroStatus, 22-area map
  with 8/8/6 ownership == numAreas cross-check, shop partId family<<24
  encoding); XWS booted with mongodb-memory-server — discovery bridge
  (/title/534507D4/services → querysearch 127.0.0.1:1215) verified live,
  POST /players and POST sessions = 201 (full CQRS→Mongo path); servers left
  running locally (§8.9 VERIFIED). New `WAR-BACKEND.md`: architecture, data
  model, write handlers, battle→area mapping options, war rules, phases P1-P4.
- **Session 8 — WAR BACKEND IMPLEMENTED (P1+P2+P3 core, 62/62 live checks)**:
  new `src/war/` module in the local ocjs (state model = the wire structs,
  JSON persistence, admin API `/war/battle|tick|reset`); world/area/game/squad
  rewired to dynamic state incl. the squad WRITE path (0x4e0 push → upsert,
  reply doubles as the write ACK). Wire refinement: squad-body byte0 =
  status, team name at +1 (client `sub_8234af00` semantics). Verified:
  smoke_udp regression 34/34 (byte-identical baseline) + new smoke_war 28/28
  (squad round-trip incl. member XUID/emblem, ownership flips with numAreas
  recompute, capital loss → dead faction, economy ticks with research
  level-ups, dead-exclusion, full reset). Remaining: the XWS-session →
  applyBattle bridge + battle→area mapping for real sessions + P4.
- **Session 9 — P3 COMPLETE: battle→area mapping + XWS bridge (81 checks
  green)**: `xws-bridge.service.ts` polls XWS Mongo's `arbitrationreports`
  ledger (the durable battle signal — sessions hard-delete on close) and
  applies each session exactly once (`processedBattles`). Mapping decided +
  implemented: session-context convention (env `WAR_AREA_CONTEXT_ID`) →
  war-side sortie targets (per player/squad, `POST /war/sortie`) →
  `WAR_DEFAULT_AREA`. Winner from the TrueSkill arbitration payload
  (RELATIVE_SCORE/SESSION_TEAM, team-grouped scores, indeterminate → skip).
  XWS quirks found (deployment-critical): stat keys are BARE hex (PropertyId
  prepends its own 0x → '0x…' keys silently NaN), session create needs flags=1
  (HOST bit — flags=0 silently 201s without creating), SessionId = 16 hex
  chars, arbitration claims permanent per (session, view, player). Verified
  19/19 E2E (`smoke_bridge.py`): XWS session + arbitration reports → bridge
  applies in ~8s → sortie area flips B→A live on the wire (numAreas 9/7/6) →
  idempotent. Full suite: 34 + 28 + 19 = 81 green. The war is now persistent
  and winnable end-to-end.
- **Session 10 — P4 COMPLETE: full war rules (107 checks green)**:
  contributions (bridge-tracked battles/wins per session member); presidents
  (war-performance rotation over presidents.ts ranges A 1-13/B 14-25/C
  26-35, placeholder rule — original mechanic not in the binary); season
  rollover with AUTO-trigger (one faction owns all areas / one remains
  alive): history archive (warHistory), map reset, factions revived, economy
  reset, social persistence (squads/players/contributions survive), battle
  ledger cleared; maintenance windows + serverDown served on the NeroStatus
  wire (lobby countdown/dialog drivers); economy-driven shops (price_index
  scaling — A seed 1.25 → price 3500→4375 live-verified — and dead-faction
  parts to the CAPTURE LOT, shop section 1 flag 'D', the exact tab the
  shop-response comments document). RE follow-up resolved: no native area
  context in fork sessions (client-side context filtering only). Client
  validation prep: `smoke\CLIENT-VALIDATION.toml.txt` (ready-to-use [Live]
  block + 7-step checklist). Full suite: 34+28+19+26 = 107 green.
  REMAINING: real-client validation (user-side, netplay build) +
  pre-deployment hardening (write/admin auth, Mongo at scale).
- **Session 11 — REAL CLIENT VALIDATION: the title is in the war**. PC
  client obtained (no recompilation — the prebuilt netplay emulator IS the
  PC client): OpenCombas/xenia-canary release 0aefcb3 — xenia.exe + CH
  title update TU_19KA1UK + XStorage profiles + the shipped patch TOML
  (**external confirmation of our §3 patch decode**). Client gotchas solved
  live: portable.txt required; [Live] redirect; **[HID] keyboard_mode=1**
  (the shipped 0 silently disables keyboard-as-controller while the
  bindings log as registered — the blocker); friendly key aliases (Space=A,
  Enter=START, Esc=B, arrows=dpad). VALIDATED LIVE (player AdmiralSnackbar):
  whoami → ports → DeleteSessions → POST /players 201 → GET services 200
  (discovery bridge) → players/find 404 (benign IP-keyed lookup) → xstorage
  403 (local fallback) → **UDP 1207 48-byte envelope decoded: XUID /
  AdmiralSnackbar / Tarakia / seq 00000001 — the real player entered the
  persistent war registry**.
- **Session 11 (cont.) — SAVE FIX + FULL WAR-LOOP VALIDATION**: the
  in-game "maintenance will be finished in 00:26:18" dialog was OUR P4
  NeroStatus maintenance window rendered live (P4 feature validated;
  reset before live play). "Settings failed to save" root-caused (two
  stacked causes): XWS xstorage=false (403 on the title probe; fixed =
  xstorage=true + TitleManagedStorageArchiveXbox360 staged at
  src/xstorage/title/) AND the local XSTORAGE: VFS fallback failing
  (lowercase symlink registration vs uppercase game resolve; fixed = client
  xstorage_user_data_backend=true → saves route to the backend).
  **VALIDATED: CH_GlobalParam02.bnd download 200 + CH_OnlineProfile.bin /
  CH_OnlinePartsData.bin uploads 201 — the online profile persists to our
  backend.** ISO launch quoting bug found (PS 5.1 array args unquoted →
  GetFileSignature Unknown → C00000BB; fix = embedded-quote single string).
  **The war reads landed: GAME_SERVER 1207 seq 00000001 then WORLD_SERVER
  1215 seq 00000002 — the title consumed our LIVE FactionData war state.**
  Full validation matrix covered live: handshake / register / discovery /
  xstorage up+down / status / world read / war registry.
