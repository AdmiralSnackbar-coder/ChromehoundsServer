# Chrome Hounds — Playable AI Hounds Plan
## 1 Human + 11 Bots (6v6) with In-Game AI Opponents

**Goal:** Rebuild/extend the Chrome Hounds dedicated server so a single human
player can launch a 6v6 match where the other 11 seats are AI-controlled hounds
that move, fight, and chat like human players.

**Status:** Plan phase. Phases 0–1 are the critical path; they depend on a single
unknown (whether `ComEnableAI` produces XNet-synced entities).

---

## 1. Architecture (from codebase RE)

### In-game combat is NOT server-authoritative
- **Vanilla XNet P2P Winsock UDP.** The host (one human) is authoritative for
  the match. There is no dedicated combat server, no GNS, no relay, no websocket.
- The NestJS server (XWS + War layer) handles **lobby/meta/war state only**:
  auth, matchmaking, chat, party, territory, squads, battles, seasons.
- In-game entity state flows over **XNet P2P** between the 12 clients. The server
  never sees hound positions, HP, or combat events.

### What the server CAN do
- Provide **bot identities** (synthetic XUIDs + gamertags) so the lobby shows
  12 players.
- Inject **chat messages** (via XWS or the game-server UDP envelope).
- Track **war contributions** from bot battles (already wired via
  `simulateBotBattle` / `autoBotBattle` in `war-state.ts`).
- Toggle bot-fill via `botsEnabled` / `rosterFillEnabled` flags (already exist
  in `war-state.ts`, exposed via `POST /war/bots` and `POST /war/roster-fill`).

### What the host client MUST do
- Run the game's **Lua mission scripting layer** (101 `CH_Event_*` handlers
  registered via `luaL_Reg` at `0x82049460`, dispatched by the Lua 5.0.2 VM).
- Use the **AI command layer** confirmed in the binary:
  - `CH_Event_ComEnableAI` @ `0x823593e8` — master AI enable (2 args: entity, flag)
  - `CH_Event_ComFollowHound` @ `0x82359498` — AI follow (2 args: follower, target)
  - `CH_Event_ComAttackHound` @ `0x82359548` — AI attack (2 args: attacker, target)
  - `CH_Event_ComEnableVoiceMacro` @ `0x823595f8` — voice macro enable
  - `CH_Event_ComEnableReplyOrder` @ `0x823596b8` — reply order enable
  - `CH_Event_ComSetAttackTrueTeamBase` @ `0x82359768` — attack true team base
- Use **Actor control** (find, get/set HP, get/set position, set target point,
  set move speed, set visible, set muteki, kill, erase).
- Use **NPC control** (set target point/actor, set param, weapon lock, erase,
  get off, get find-hound count, turn to position, set train state, get all names).
- Use **Sync primitives** to broadcast AI state to remote peers:
  - `CH_Event_RegistSync` @ `0x82358a38` — register a sync handler
  - `CH_Event_SendSync` @ `0x82358b88` — host-only, sends `{id, f1, f2}` (0x18 bytes)
  - `CH_Event_IsHost` @ `0x82358c70` — host check
  - `CH_Event_GetCombasConnection` @ `0x82357ec0` — name → connection index

### Critical unknown (blocks Phase 1)
> Does `ComEnableAI` + Actor/NPC control produce entities that **sync over XNet**
> to remote peers (Option A), or are they **local-only NPCs** (Option B)?

- If Option A: the host enables AI on hound entities; remote peers see them via
  XNet entity sync. No server changes needed for in-game combat.
- If Option B: the host must spawn "fake" player hounds and drive them via the
  AI layer, which requires reverse-engineering the XNet entity sync format.
- If Option C (fake peers): the server creates fake XNet peers. Requires
  reverse-engineering the XNet handshake. Hardest.

---

## 2. Phase Plan

### Phase 0 — Verify AI Netplay Visibility (RE done, in-game test remains)
**Duration:** 1 session (in-game test only)
**Dependencies:** None
**Goal:** Determine whether Option A is viable.

**RE findings (completed):**

`ComEnableAI(entityName, enableFlag)` — `0x823593e8`:
- arg1 = entity name (string), resolved via `0x82358ce0` → entity object
- arg2 = enable flag (number)
- Calls `entity->vtable[0x78]()` (validity check). If nonzero:
  - Calls `entity->vtable[0x158](enableFlag)` (sets AI enable)

`ComFollowHound(followerName, targetName)` — `0x82359498`:
- arg1 = follower entity name → resolved, arg2 = target entity name → resolved
- Calls `follower->vtable[0x78]()` (validity). If nonzero:
  - Calls `follower->vtable[0x15c](targetEntity)` (sets follow target)

`ComAttackHound(attackerName, targetName)` — `0x82359548`:
- arg1 = attacker entity name → resolved, arg2 = target entity name → resolved (optional)
- Calls `attacker->vtable[0x78]()` (validity). If nonzero:
  - Calls `attacker->vtable[0x160](targetEntity)` (sets attack target)

**Entity resolver (`0x82358ce0`):**
- Name `"player"` → special entity from connection manager (`*(0x8290EEDC)`)
- Name `"hound%d"` / `"d%d"` → single-index lookup
- Name `"hound%d_%d"` / `"d%d_%d"` → parsed as (group, index), looked up in
  a list (`connMgr->0x70` entries, count at `connMgr->0x74` is the "player" index)
- Name `"%d"` → pure numeric lookup
- Same resolver for all AI commands → they operate on the **same entity type**
- The `0x8290EEDC` connection manager is the same one used by
  `CH_Event_GetCombasConnection` (`0x82357ec0`) — i.e., these are
  **networked player hound entities**, not local-only NPCs.
- Entity objects are stored in an array starting at `connMgr+0x08`, with the
  vtable as the first dword. Vtable methods:
  - `[0x78]` — validity check (returns nonzero if entity is valid/active)
  - `[0x158]` — set AI enable flag (ComEnableAI)
  - `[0x15c]` — set follow target (ComFollowHound)
  - `[0x160]` — set attack target (ComAttackHound)

**Entity naming convention (for Lua scripts):**
- `"player"` — the human player's hound
- `"hound0_0"`, `"hound0_1"`, ... — hounds in group 0 (team 0)
- `"hound1_0"`, `"hound1_1"`, ... — hounds in group 1 (team 1)
- `"d0"`, `"d1"`, ... — drone entities (single index)

**Conclusion from RE:** Strong evidence for **Option A**. The AI commands operate
on named hound entities stored in the connection manager (the same manager that
handles network connections). The vtable calls (0x78, 0x158, 0x15c, 0x160) are
entity methods on the same class that handles XNet-synced hounds. No Sync
primitive calls inside the handlers themselves — the sync is implicit via the
entity's network layer.

**Remaining task (in-game test):**
- **In-game test (user-side):** Enable a single AI hound in a 2-player
  session (human host + 1 human remote). Verify the remote peer sees the AI hound.
  - If yes → Option A confirmed. Proceed to Phase 1.
  - If no → investigate Option B (RE the XNet entity sync format).

**Deliverable:** Confirmed Option A or B, documented here.

**Files to read:**
- `C:\Users\JVT\Desktop\ai work\mine\cluster0_disasm.txt` (search for 0x823593e8)
- `C:\Users\JVT\Desktop\ai work\base.bin` (disassemble directly)

---

### Phase 1 — Host-Side AI via Lua Mission Scripts (Option A)
**Duration:** 3–5 sessions
**Dependencies:** Phase 0 (Option A confirmed)
**Goal:** A single AI hound is visible and controllable in a live match.

**Tasks:**
1. Write a minimal Lua mission script that:
   - Calls `CH_Event_ComEnableAI(houndEntity, 1)` to enable AI on a hound.
   - Calls `CH_Event_ComFollowHound(aiHound, playerHound)` to make it follow.
   - Calls `CH_Event_ComAttackHound(aiHound, targetHound)` to make it attack.
2. Test in a 2-player session: host runs the script, remote peer observes the
   AI hound moving and attacking.
3. Iterate: tune follow distance, attack timing, target selection.
4. Add multiple AI hounds (up to 11) with distinct behaviors.

**Deliverable:** Playable AI hound in a live match, visible to remote peers.

**Key Lua API (confirmed from game's own mission scripts, e.g. event_018.lua):**
```lua
-- Enable/disable AI on a hound (takes string name + boolean)
CH_Event_ComEnableAI("hound2_1", true)       -- enable
CH_Event_ComEnableAI("hound2_1", false)      -- disable
-- Make AI hound follow a target (takes string names)
CH_Event_ComFollowHound("hound2_1", "player")
-- Make AI hound attack a target (takes string names)
CH_Event_ComAttackHound("hound2_1", "player")
-- Move AI hound to grid position (x, y) — takes string name + 2 numbers
CH_Event_ComGoToGrid("hound2_1", 100.0, 200.0)
-- Enable voice macro / reply order
CH_Event_ComEnableVoiceMacro("hound2_1", 1)
CH_Event_ComEnableReplyOrder("hound2_1", 1)
-- Set attack true team base
CH_Event_ComSetAttackTrueTeamBase("hound2_1")
-- Get HP (returns number)
local hp = CH_Event_ActorGetHp("hound2_1")
-- Actor control (also takes string names)
CH_Event_ActorSetVisible("hound2_1", 1)
CH_Event_ActorSetMoveSpeedScale("hound2_1", 1.0)
CH_Event_ActorSetHp("hound2_1", 1000)
CH_Event_ActorKill("hound2_1")
CH_Event_ActorSetTargetPoint("hound2_1", x, y, z)
CH_Event_ActorGetPosition("hound2_1")  -- returns x, y, z
-- NPC control (takes string names)
CH_Event_NPCSetTargetPoint("npc1", x, y)
CH_Event_NPCSetTargetActor("npc1", "player")
CH_Event_NPCSetParamId("npc1", id)
CH_Event_NPCWeaponLock("npc1", 1)
CH_Event_NPCTurnToPosition("npc1", x, y, z)
CH_Event_NPCSetTrainState("npc1", state)
CH_Event_NPCGetFindHoundCount()  -- returns count
CH_Event_NPCGetAllNameByGroup(team, group)  -- returns list
-- Chat / messaging
CH_Event_MsgShow(msg)                    -- show message
CH_Event_MsgShowId(id, duration)         -- show by ID
CH_Event_MsgShowIdWithGamerTag(id, tag)  -- show with gamertag
CH_Event_TalkPlay(id)                    -- play talk
CH_Event_TalkStop(flag)                   -- stop talk
CH_Event_TalkAssignTalker(id, name)      -- assign talker
-- Timer registration (callback name, delay, param)
CH_Event_RegistTimer("MyCallback", 1.0, 0)
-- Mission finish (1=success, 2=fail)
CH_Event_MissionFinish(1)
-- Sync (host-only broadcast)
CH_Event_SendSync(id, f1, f2)            -- broadcast {id, f1, f2}
CH_Event_IsHost()                        -- host check
CH_Event_RegistSync(name, callback)      -- register sync handler
-- Actor registration
CH_Event_RegistActorCheckHp(cb, name, param)   -- HP check callback
CH_Event_RegistActorApproachPoint(cb, ...)     -- approach point
CH_Event_RegistActorApproachActor(cb, ...)     -- approach actor
CH_Event_RegistActorDestroy(cb, ...)           -- destroy check
CH_Event_RegistActorAreaOver(cb, ...)          -- area over check
CH_Event_RegistActorHitBulletCheck(cb, ...)    -- bullet hit check
-- Combas
CH_Event_SetCombasOwner(name, owner)     -- set combas owner
CH_Event_CombasLock(name, flag)          -- lock combas
CH_Event_GetCombasConnection(name)       -- name -> connection index
-- Registration
CH_Event_RegistPlayerAreaCheck(cb, area) -- area check
CH_Event_RegistPlayerVoiceMacroCheck(cb, param, flag) -- voice macro check
```

**Confirmed from game's own scripts (event_018.lua):**
- Entity names are `"houndG_I"` (group, index) — e.g., "hound1_2", "hound2_1"
- `"player"` is the special name for the human player's hound
- AI commands take **string names directly** — no ActorFind needed
- `ComEnableAI("hound", false)` disables AI, `ComEnableAI("hound", true)` enables it
- The game uses these exact commands in single-player missions for enemy AI
- `ComGoToGrid(name, x, y)` moves AI to a grid position (3 args: name + 2 floats)
- `ComFollowHound(follower, target)` and `ComAttackHound(attacker, target)` both resolve names via the same resolver

**Entity resolver (`0x82358ce0` / `0x82359c80`):**
- Two resolvers: `0x82358ce0` (lowercase "player", "hound%d_%d", etc.) and `0x82359c80` (uppercase "PLAYER")
- Entities stored in connection manager array at `connMgr+0x08`
- Vtable methods: `[0x78]` validity, `[0x154]` go-to-grid, `[0x158]` AI enable, `[0x15c]` follow, `[0x160]` attack
- The connection manager (`0x8290EEDC`) is the same one used by `GetCombasConnection` — networked entities

**Multiplayer Lua script:** `docs/ai-hounds-multiplayer.lua` — complete 6v6 AI mission script with follow/attack/patrol behaviors, target selection, and chat system.

**Confirmed from game's own scripts (event_018.lua):**
- Entity names are `"houndG_I"` (group, index) — e.g., "hound1_2", "hound2_1"
- `"player"` is the special name for the human player's hound
- AI commands take **string names directly** — no ActorFind needed
- `ComEnableAI("hound", false)` disables AI, `ComEnableAI("hound", true)` enables it
- The game uses these exact commands in single-player missions for enemy AI

---

### Phase 2 — Server-Side Bot Roster
**Duration:** 2–3 sessions
**Dependencies:** Phase 0 (Option A or B confirmed)
**Goal:** The lobby shows 1 human + 11 bots, and the session starts with 12 players.

**Tasks:**
1. Generate 11 synthetic bot XUIDs (16 hex chars) and gamertags (≤15 chars,
   faction-appropriate: Tarakia/Morskoj/Sal Kar naming conventions).
2. Store bot roster in `war-state.json` (or a new `bots.json`).
3. Expose bot roster via the game-server service (port 1207) so the client
   can discover them during matchmaking.
4. Register bots in XWS (or fake XWS responses) so the matchmaking flow
   includes them in the session.
5. The host's client treats bot XUIDs as real players in the XNet session.

**Deliverable:** Lobby shows 12 players (1 human + 11 bots); session starts.

**Integration points:**
- `src/war/war-state.ts` — add `BotRoster` interface and `bots` array
- `src/services/game-server.service.ts` — include bot identities in responses
- `xws/src/party/party.service.ts` — allow bot XUIDs in party creation
- `src/war/war-admin.controller.ts` — add `POST /war/bots/roster` endpoint

**Files to modify:**
- `src/war/war-state.ts` — bot roster data model
- `src/war/war-admin.controller.ts` — bot roster management endpoints
- `src/services/game-server.service.ts` — bot identity injection
- New: `src/war/bot-roster.ts` — bot name/XUID generation

---

### Phase 3 — Chat Injection
**Duration:** 1–2 sessions
**Dependencies:** Phase 2 (bot roster exists)
**Goal:** Bots type in chat occasionally, appearing as human players.

**Tasks:**
1. Define a chat message pool (greetings, tactical callouts, trash talk).
2. **Option A (host-side):** The host's Lua scripts trigger chat messages via
   the game's chat system when AI hounds perform actions (kill, death, objective).
3. **Option B (server-side):** The server injects chat messages via XWS
   (if XWS supports server-side chat injection) or via the game-server UDP
   envelope.
4. Add a chat scheduler: random intervals (10–60s), context-aware (kill → "nice",
   death → "gg", etc.).
5. Ensure chat messages appear with bot gamertags, not the human's.

**Deliverable:** Bots send periodic chat messages visible to all players.

---

### Phase 4 — Movement & Combat Realism
**Duration:** 3–5 sessions
**Dependencies:** Phase 1 (AI hounds visible)
**Goal:** AI hounds move and fight like human players.

**Tasks:**
1. Tune movement: use `ActorSetMoveSpeedScale` for realistic speed variation.
   Use `ActorSetTargetPoint` for waypoint-based navigation.
2. Tune combat: use `ComAttackHound` with target prioritization (closest enemy,
   lowest HP, objective holder).
3. Add behavior states: patrol, follow, engage, retreat, objective.
4. Use `NPCSetTrainState` / `NPCTurnToPosition` for smooth turning.
5. Add voice macros via `ComEnableVoiceMacro` for immersion.
6. Test in 2-player sessions: does the remote peer see smooth movement and
   combat?

**Deliverable:** AI hounds are indistinguishable from human players in movement
and combat.

---

### Phase 5 — Integration & Polish
**Duration:** 2–3 sessions
**Dependencies:** Phases 1–4
**Goal:** Full 6v6 match with 1 human + 11 bots, war-state integration, smoke tests.

**Tasks:**
1. Full 6v6 match test: 1 human host + 11 bots, verify all sync correctly.
2. War-state integration: bot battles contribute to war state (already wired
   via `simulateBotBattle` in `xws-bridge.service.ts`).
3. Add admin endpoints: `POST /war/bots/spawn`, `POST /war/bots/chat`,
   `GET /war/bots/status`.
4. Smoke tests: extend `smoke_udp.py` and `smoke_war.py` to cover bot roster
   and chat injection.
5. Performance: ensure 11 AI hounds don't cause frame drops or network lag.
6. Documentation: update `WAR-BACKEND.md` with bot/AI section.

**Deliverable:** Production-ready 1-human + 11-bot matches.

---

## 3. Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Option A fails (AI actors don't sync) | Medium | High | Fall back to Option B; RE the XNet entity sync format |
| Option B requires deep XNet RE | High | High | Start RE early (Phase 0); use Ghidra + disasm |
| Option C (fake peers) too complex | High | Critical | Avoid; only as last resort |
| 11 AI hounds cause performance issues | Medium | Medium | Profile early; reduce AI count if needed |
| Chat injection not supported by XWS | Medium | Low | Use host-side Lua chat triggering instead |
| Bot XUIDs rejected by XWS | Low | Medium | Use valid 16-hex XUID format; test early |

---

## 4. Implementation Order (summary)

```
Phase 0 (RE + in-game test) → Phase 1 (host AI scripts) → Phase 4 (realism)
                                    ↓
Phase 2 (bot roster) → Phase 3 (chat) → Phase 5 (integration)
```

Phases 1 and 2 can start in parallel after Phase 0 confirms Option A.
Phase 3 depends on Phase 2.
Phase 4 depends on Phase 1.
Phase 5 depends on all.

---

## 5. In-Game Test Results (2026-11-30)

### Setup discovery
- `event_XXX.lua` mission scripts are NOT loaded from the extracted folder on the
  netplay fork. Modifying `Event\lua\JIT\event_300.lua` had no effect — the game
  uses a JIT-compiled/cached copy or the ISO.
- `Event\lua\RegidentFunc.lua` (resident functions) IS loaded and executed.
  Adding a `CH_Event_RegistTimer("AITestInit", 3.0, 0)` callback there works:
  invincibility (`ActorSetMuteki("Player", true)`) and `MsgShow`/`MsgShowId`
  messages appeared in-game.
- Therefore: **inject AI setup via a timer registered in `RegidentFunc.lua`**,
  not by editing mission scripts.

### Confirmed working
- `CH_Event_ActorFind(name)` returns true/false — used to probe which entities exist
- `CH_Event_ComEnableAI(name, true)` works on found entities
- `CH_Event_ComFollowHound(name, "Player")` works
- `CH_Event_ActorSetMuteki("Player", true)` works (verified invincible in-game)
- In Beginner Mission 1 (story), only ~2-4 names resolved — mostly `"player"` /
  `"Player"` and a couple of map actors. **No ally hounds exist in story missions.**
- `CH_Event_DbgPrint` at `0x82368de0` is a **no-op** (`li r3,0; blr`) — do not use
  for logging. Use `CH_Event_MsgShow` / `MsgShowId` (on-screen) instead.

### Critical conclusion
- **6v6 hound entities (`houndG_I`) only exist in multiplayer war matches**, not
  in single-player story missions. Single-instance story testing cannot validate
  ally hounds. The real test requires a 6v6 war session where the server fills
  11 seats and the host enables AI on those hound entities via `RegidentFunc.lua`.

## 6. Full War AI Match — IMPLEMENTED

A complete 6v6 war AI match system is now implemented. See `WAR-AI-MATCH.md`.

- **Server-side:** `WarBotFillService` auto-fills any 6v6 session with 11 bots
  (5 friendly public + 6 enemy private). Verified: session details show 11 bot
  XUIDs with 1 open public slot for the human host.
- **Host-side:** `docs/war-ai-host.lua` — append to `RegidentFunc.lua`; a timer
  enables AI on `hound1_X`/`hound0_X` (follow) and `hound2_X` (attack) entities.
- **Endpoints:** `GET/POST /war-bots/*` for status, preview, fill, clear.
- **Env:** `WAR_BOT_FILL_ENABLED`, `WAR_BOT_FILL_POLL_MS`.

### Remaining test
Run the actual war match with the host AI script installed and verify bot hounds
move/fight. If the match hangs waiting for XNet peers, the bots need simulated
peers (host-side transport) — the "Option C" fallback.

## 7. Original Next Steps (superseded)

1. ~~6v6 war match test~~ — server fill implemented, see WAR-AI-MATCH.md
2. Server-side: bot chat injection via game-server UDP (port 1207) — TODO
3. RE: confirm hound entity names in a 6v6 war match — TODO (script tries all variants)

---

## 6. Key Files Reference

### RE artifacts (ai work/)
- `mine/events_table_corrected.csv` — 101-event table with handler VAs
- `EVENT-DISPATCH.md` — Lua registration, no runtime dispatcher
- `EVENT-TRIGGER.md` — event manager, per-frame tick, callback invoker
- `SCRIPT-NET-BRIDGE.md` — 4 network-facing handlers, SendSync path
- `PROGRESS.md` — session log, phase plan, environment

### Server (ChromehoundsServer/)
- `src/war/war-state.ts` — war state, botsEnabled, rosterFillEnabled, simulateBotBattle
- `src/war/war-bots.service.ts` — bot-vs-bot scheduler (NOT playable AI)
- `src/war/roster-fill.ts` — display-only filler (NOT playable AI)
- `src/war/combat.ts` — economy resolver (NOT playable AI)
- `src/war/xws-bridge.service.ts` — XWS↔War bridge
- `src/war/war-admin.controller.ts` — admin API (bots, roster-fill endpoints exist)
- `src/services/game-server.service.ts` — port 1207, player registration
- `src/services/base-udp.service.ts` — abstract UDP base
- `docs/WAR-BACKEND.md` — P0–P4 status, 107 checks green
- `docs/PROTOCOL.md` — vanilla XNet P2P Winsock confirmed

### Binary (base.bin, base 0x82000000)
- `ComEnableAI` @ `0x823593e8`
- `ComFollowHound` @ `0x82359498`
- `ComAttackHound` @ `0x82359548`
- `ActorFind` @ `0x8235a718`
- `ActorGetPosition` @ `0x8235a898`
- `ActorSetTargetPoint` @ `0x82357090`
- `NPCSetTargetPoint` @ `0x82358e00`
- `NPCSetTargetActor` @ `0x8235acc0`
- `RegistSync` @ `0x82358a38`
- `SendSync` @ `0x82358b88`
- `IsHost` @ `0x82358c70`
- `GetCombasConnection` @ `0x82357ec0`

---

## 7. Notes

- The existing "bot" code (`combat.ts`, `war-bots.service.ts`, `roster-fill.ts`) is
  **client-invisible or cosmetic**. It resolves war outcomes server-side but does
  NOT create in-game playable AI. The new work must create **in-game entities**
  that sync over XNet.
- The `botsEnabled` and `rosterFillEnabled` flags in `war-state.ts` already
  exist and are exposed via admin endpoints. These can be reused for the new
  bot roster system.
- The `simulateBotBattle` and `autoBotBattle` functions in `war-state.ts` already
  model bot combat (random builds, resolveBattle). These can inform the AI
  behavior tuning in Phase 4.
- No C++ compiler is available locally, so any client-side changes must be
  done via Lua mission scripts (which the game's scripting engine interprets).
- Git is not on PATH; changes are local files only.
