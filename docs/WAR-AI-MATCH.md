# 6v6 War AI Match — Full Implementation

## Architecture

```
XWS server (port 36000)
├── WarBotFillService — auto-fills 6v6 sessions with 11 bots
│   ├── Polls every 5s for sessions with 6 public + 6 private slots
│   ├── Generates 11 stable bot identities (XUID, gamertag, MAC, synthetic IP)
│   ├── Registers bots as XWS players (so gamertag lookups resolve)
│   └── Adds bots to session.players: 5 public (friendly) + 6 private (enemy)
├── GET  /war-bots/status — service status
├── POST /war-bots/preview — preview generated bot identities
├── POST /war-bots/fill/:sessionId — manually fill a session
└── POST /war-bots/clear/:sessionId — clear bots from a session

Host client (Xenia netplay fork)
└── RegidentFunc.lua (resident functions, loaded at title boot)
    └── war-ai-host.lua appended — timer enables AI on bot hounds
        ├── "hound1_0".."hound1_5" (or "hound0_X") → friendly → follow player
        └── "hound2_0".."hound2_5" → enemy → attack player
```

## Environment variables

| Var | Default | Purpose |
|-----|---------|---------|
| `WAR_BOT_FILL_ENABLED` | `true` | Set to `false` to disable auto-fill |
| `WAR_BOT_FILL_POLL_MS` | `5000` | Poll interval for new sessions |

## How to run a full war AI match

### 1. Server (already running)
The XWS server auto-fills any session with 6 public + 6 private slots. Verify:
```powershell
Invoke-RestMethod http://127.0.0.1:36000/war-bots/status
```

### 2. Host client setup (one-time)
Append `docs/war-ai-host.lua` to the host's `Event\lua\RegidentFunc.lua`:
```powershell
Get-Content "C:\Users\JVT\ChromehoundsServer\docs\war-ai-host.lua" |
  Add-Content "C:\Games\Chromehounds\Event\lua\RegidentFunc.lua"
```
Note: ensure the file uses Shift-JIS encoding and CRLF line endings (the game expects these).

### 3. Start the match
1. Launch Chrome Hounds in Xenia (host)
2. Go to the war, create/host a 6v6 match (6 public + 6 private slots)
3. Wait ~5-10s for the server to auto-fill the 11 bot seats
4. Start the mission
5. The Lua timer fires ~3s after resident functions load, retries until hounds spawn
6. On screen: `WAR AI: N friendly, M enemy` message confirms AI enabled
7. Friendly bots follow you; enemy bots attack you

### 4. Verify
Check that bot hounds appear and move on their own. With a second Xenia instance,
verify remote peers see the AI hounds (the remaining XNet-sync question).

## Bot identity scheme

| Field | Format | Example |
|-------|--------|---------|
| XUID | 16 hex, high nibble E | `E000000000001000` |
| Gamertag | ≤15 chars | `BOT_Vanguard1` |
| MAC | 12 hex, prefix 02 | `020000000001` |
| hostAddress | synthetic 10.x.x.x (MAC-derived) | `10.55.97.222` |
| machineId | 16 hex | `E000000000701000` |

Stable across restarts (derived from seed + tag).

## Session fill result (verified)

```
GET /title/534507D4/sessions/<id>/details
  players: 11 bot XUIDs
  public slots: 6 (5 filled by friendly bots, 1 open for host)
  private slots: 6 (6 filled by enemy bots)
```

## Known limitation

The bots are **session-only identities** — they have no real XNet peer. The game
spawns hound entities for all 12 session members; the host's Lua enables AI on the
11 bot hounds. If the game requires all 12 peers to XNet-connect before starting
combat, the match may hang waiting for the 11 bots. In that case, an alternative is
needed (e.g., host-side simulated peers or a dedicated transport). This is the
"Option C (fake peers)" scenario from the plan.

## Files

| File | Purpose |
|------|---------|
| `xws/src/war-bots/war-bots.service.ts` | Bot fill service |
| `xws/src/war-bots/war-bots.controller.ts` | Admin endpoints |
| `xws/src/war-bots/war-bots.module.ts` | Module wiring |
| `xws/src/xenia.module.ts` | Added WarBotsModule |
| `docs/war-ai-host.lua` | Host AI script |
