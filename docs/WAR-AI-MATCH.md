# 6v6 War AI Match — Full Implementation

## Architecture (current)

```
XWS server (port 36000)
├── WarBotFillService — auto-fills 6v6 war sessions with 11 bots (seed=0)
│   XUIDs E000000000001000 .. E00000000000B000, hostAddress 127.0.0.1
│   (points the game's P2P Winsock at the fake-peer listener)
├── XNetFakePeerService — UDP listener :12000, speaks the 0x21d-byte
│   wire records, logs everything the host sends once the session
│   shows 12 members (handshake RE continues there)
└── Session aggregate join() is a Map upsert → the client's duplicate
    join POST for the already-filled bots is a harmless no-op

Host client (Xenia netplay fork) — TWO layers:
├── 1. war AI auto-join BINARY PATCH (primary, new)
│      Xenia patch file: patches/534507D4 - Chromehounds.patch.toml
│      ("war AI: auto-join 11 backend bots (6v6)" block, 74 be32 entries)
│      → after XSessionCreate(11 public slots) + host JoinLocal, the
│        game itself calls XSessionJoinRemote for the 11 bot XUIDs,
│        populating client-side remote_members_ → lobby shows 12 →
│        match can start → hound entities spawn for all members
└── 2. RegidentFunc.lua AI enable (secondary)
       war-ai-host.lua appended — timer enables AI on bot hounds
       "hound1_X" friendly → follow player, "hound2_X" enemy → attack
```

## Environment variables

| Var | Default | Purpose |
|-----|---------|---------|
| `WAR_BOT_FILL_ENABLED` | `true` | Set to `false` to disable auto-fill |
| `WAR_BOT_FILL_POLL_MS` | `5000` | Poll interval for new sessions |
| `XNET_PEER_PORT` | `12000` | Fake-peer UDP listener port |

## How to run a full war AI match

### 1. Server
Start XWS (fills sessions + listens for P2P packets):
```powershell
# from C:\Users\JVT\ChromehoundsServer
node dist/main.js        # or the smoke_boot.js wrapper
Invoke-RestMethod http://127.0.0.1:36000/war-bots/status
```

### 2. Host client (one-time setup, already applied)
- Xenia patch file `patches\534507D4  - Chromehounds.patch.toml` contains the
  `war AI: auto-join 11 backend bots (6v6)` block (enabled). A `.bak` of the
  pre-patch file sits next to it.
- The patch activates ONLY for sessions created with 11 public slots (the war
  lobby layout). Single-player/systemlink sessions are untouched.
- Optional (AI behavior): append `docs/war-ai-host.lua` to the host's
  `Event\lua\RegidentFunc.lua` (Shift-JIS, CRLF).

### 3. Start the match
1. Launch Chrome Hounds in Xenia (host client)
2. Enter the war, create/host a 6v6 match
3. The server auto-fills the 11 bot seats (within ~5s of session create)
4. The patch fires during the host's join: `XGISessionJoinRemote` for the 11
   bots runs synchronously inside the game's own join flow — the lobby should
   now show 12 members
5. Start the mission
6. Watch the XNetFakePeerService log — the game will open P2P flows toward
   127.0.0.1:12000 for each bot; record what it sends (handshake RE)
7. With the Lua layer installed, `WAR AI: N friendly, M enemy` confirms AI
   enabled on spawned hounds

### 4. Verify
- Xenia log: `XGISessionJoinRemote({obj}, 11, {xuids}, 0, {slots})` followed
  by `XUID: E000000000001000 - Occupying public slot` × 11
- XWS log: bot fill + the client's join POST (idempotent upsert)
- In-game lobby: 12 members; match start enabled

## What the binary patch does (technical)

| Piece | Address | Detail |
|-------|---------|--------|
| XSessionCreate wrapper | `0x82791a30` | dispatches XGI msg `0x000B0010` via `XMsgStartIORequestEx` (thunk `0x827cb4e4`) |
| XSessionJoinRemote wrapper | `0x82791c70` | `(r3=handle, r4=count, r5=pXuids, r6=pSlots, r7=overlapped)` |
| XSessionJoinLocal wrapper | `0x82791d18` | same signature, xuid_array=0 |
| Game join dispatcher | `0x82744548` | calls both wrappers with `li r7, 0` (synchronous) — the patch copies this exact convention |
| Hook 1 | `0x82791b5c/60` | after create dispatch: flag the session if `r25 == 11` public slots, then replicate `cmpwi r3,0; bge` |
| Hook 2 | `0x82791d38` | JoinLocal's handle→obj thunk: first call JoinRemote(11 bots, NULL overlapped), then replicate the thunk call |
| Code cave | `0x82000448..0x82000564` | mapped PE-header padding (verified zero, inside the loaded image) |
| Bot XUID table | `0x8200050c` | 11 × u64, matches WarBotFillService seed=0 |

Full RE notes: `docs/XSESSION-RE.md`. Patch source block: `docs/war-ai-autojoin.patch.toml`.

## Bot identity scheme (seed=0)

| Field | Format | Example |
|-------|--------|---------|
| XUID | 16 hex, high nibble E (valid offline XUIDs per Xenia `IsValidXUID`) | `E000000000001000` |
| Gamertag | ≤15 chars | `BOT_Vanguard1` |
| MAC | 12 hex, prefix 02 | `020000000001` |
| hostAddress | `127.0.0.1` (fake-peer listener) | — |
| machineId | 16 hex | `E000000000701000` |

Stable across restarts (derived from seed + tag). The patch's hardcoded XUID
table must stay in sync with `WarBotFillService.generateBots(seed=0)`.

## Known open items

1. **P2P handshake**: once 12 members are client-side, the game sends its
   in-game protocol packets to 127.0.0.1:12000. The fake-peer service logs
   them; responses may be needed before hound data (loadout/positions) is
   accepted for the bot slots. RE continues from those captures.
2. **Match start gating**: verify the lobby's start condition is the member
   list (patched: 12 members) and not something the P2P handshake must feed.
3. Hound AI behavior requires the Lua layer (ComEnableAI etc.) once hounds
   spawn — see `docs/war-ai-online.lua`.
