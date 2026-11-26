# Chrome Hounds — Persistent War Backend Design

(2026-11-26, session 7. Grounded in PROTOCOL.md §7.1–§7.7 + the live local smoke test:
34/34 UDP wire checks against open-combas-server-js, 8 HTTP checks against Xenia-WebServices
incl. the discovery bridge and both DB write paths.)

> **STATUS (sessions 8-10): P0, P1, P2, P3 AND P4 are ALL IMPLEMENTED and
> live-verified — 107 checks green across four suites** (`smoke_udp.py` 34
> wire + `smoke_war.py` 28 dynamics + `smoke_bridge.py` 19 E2E +
> `smoke_p4.py` 26 P4) in `smoke\ocjs\open-combas-server-js-main`. The war is
> persistent, winnable, and self-rolling: sessions → arbitration → battles →
> ownership → dead factions → season rollover with president rotation and
> capture-lot shops. Admin/ops API on :5000: GET `/war`, POST `/war/battle`,
> `/war/tick`, `/war/reset`, `/war/sortie`, `/war/season/roll`,
> `/war/maintenance`, `/war/down`.
> REMAINING: real-client validation (netplay fork build, user-side —
> `smoke\CLIENT-VALIDATION.toml.txt` is ready) + pre-deployment hardening
> (write auth, admin auth, Mongo at scale).

## 0. Why this is possible now

- The client **consumes dynamic war state**: FactionData (×3, field-verified live), 25-area
  ownership map, squads (20-member rosters), NeroStatus season/maintenance — all byte layouts
  confirmed against live server output (§7.5/§7.6, smoke 34/34).
- The client's **write path is fully decoded** (17 record types, §7.7): squad join/push/member/
  emblem/leave ops arrive as parseable packets the current TS server merely logs.
- **No battle-result write exists** (§7.7 conclusion): outcomes must be derived server-side
  from session data — exactly how LIVE did it (/XArb + /xstats). XWS already persists sessions,
  arbitration reports and stats.
- The current TS server is a **static facade** (hardcoded factions, fixed map, empty squads).
  Everything below replaces its read side with DB state and adds the missing write + bridge
  halves.

## 1. Architecture

    Chrome Hounds client (xenia netplay fork)
      ├── HTTPS  → Xenia-WebServices (existing, MongoDB)   [players, sessions, arbitration, stats]
      └── UDP    → War Server (extend open-combas-server-js)  [world 1215/1255/1395, area 1216,
                                                               squad 1204, status 1207, shop ×4]
                      └── War DB (same MongoDB instance, or SQLite for a standalone deploy)
                              ▲
                              └── Result bridge: reads XWS sessions + arbitration reports

- **Extend ocjs** (recommended): it already owns the 11 UDP services, the envelope decoder, and
  the data tables (parts/presidents/maps). It has no DB today — add one. A greenfield service is
  equally valid; the wire contract (§7.3–§7.7) is complete for either.
- **Bridge options** (zero client RE needed for any):
  - (a) Shared MongoDB: war service polls / change-streams the `sessions` +
    `ArbitrationReportSchema` collections XWS already writes. Zero XWS changes.
  - (b) XWS webhook: small XWS patch POSTs a battle result on session close (cleanest events).
  - (c) War service re-hosts the arbitration route and is distributed via `services.json`.
  - Recommend (a) for v1.

## 2. Data model (byte-accurate — these ARE the wire structs)

- **factions[3]** — the exact FactionData layout (stride 0x3c, LE, §7.5):
  countryCode ('A'/'B'/'C'), total_revenue u32, fixedIncome u32, numAreas u8 *(computed)*,
  price_index f32, exchange_rate u32, population u32, troop_strength u32, players u32 *(computed)*,
  research_level u16, research_budget u32, maintenance_budget u32, military_budget u32,
  develop_growth f32, president_id u8, dead u8.
- **areas[22]** — areaId, ownerFaction, capital flag, points, per-faction points. Served as
  [id@+0][faction char@+1][flag@+2][points u32@+4][owner-points@+12/16/20][flags@+24/25/26].
  Live baseline: 1A 2B 3C capitals; A=8 areas, B=8, C=6 (matches FactionData numAreas).
- **squads** — the 0x4e0 layout (§7.6): teamName C20, 11 ints, name2 C20, 2 ints,
  16 emblem slots ("S4,C3"), 20 members ([u64 XUID][C37 name][flag]) @+0x120. LE on the wire.
- **players_war**: xuid, gamertag, faction, squadId, contribution (client clamps 0–100).
- **seasons**: id, start/end, winner, NeroStatus fields (season u32 + the two maintenance
  windows that the client's lobby actually renders).
- **battles** *(derived, from XWS)*: sessionId, areaId, factions, outcome, participants.

## 3. Serving (read side) — diffs vs the current TS server

| port | today (static) | war backend |
|------|----------------|-------------|
| 1215/1255/1395 | hardcoded presets | war_state.factions (computed economy) |
| 1207 | season-1 snapshot | season table; real maintenance windows (lobby dialogs are implemented in the binary) |
| 1216 | maps.ts ownership | areas[22] live ownership |
| 1204 | empty-team status byte | the requester's squad (full 0x4e0) |
| 1208/1257/1388/1397 | static "Buy" lineup | faction + economy-driven lineups (price/stock; capture lot flag 'D' — client renders both lots) |
| world sub-records | zero-filled | candidates for war news/battle log (client parses 6×"C20,I"@+0x124, "I2,C2"/"I2"@+0x1bc/+0x1e0) — keep zero until per-field RE confirms display targets |

## 4. Handling the client's writes (all 17 types decoded, §7.7)

- 0xb5 JOIN announce (CSV [name][xuid][team][faction char][p3][p4]) → register player→squad.
- 0xb8 SQUAD BODY (0x4e0) → **squad upsert — this is squad persistence.**
- 0xb9 MEMBER add/remove (0x3c, LE) → roster ops.
- 0xba EMBLEM (0xe4) → emblem/color slots.
- 0xb7/0xbf/0xb6/0xc6/0xc2/0xcc → leave/flags/identity/faction-context — map into war_state.
- Anti-spoof: gate writes on XWS identity (xuid must exist in XWS `players`; optionally the
  token flow XWS already ships).

## 5. Result ingestion — the bridge (no client write needed)

> **DECIDED + IMPLEMENTED + VERIFIED (session 9; 19/19 E2E in
> `smoke\smoke_bridge.py`)**: target area = session context
> (`WAR_AREA_CONTEXT_ID`, when configured) → the players' war-side **sortie
> targets** (per player then per squad, `POST /war/sortie`) → `WAR_DEFAULT_AREA`
> → skip. Winner = the TrueSkill arbitration payload (RELATIVE_SCORE statId
> 100 / SESSION_TEAM statId 101), team-grouped scores, indeterminate → skip.
> One XWS session applies exactly once (`processedBattles` ledger). The bridge
> (`src/war/xws-bridge.service.ts`) polls the XWS Mongo `arbitrationreports`
> collection — the durable battle signal (sessions hard-delete on close).

- A "sortie" = an XWS title session. Outcomes come from XWS arbitration reports +
  stats flush (identical to LIVE's /XArb + /xstats).
- **Battle→area mapping — resolved as above.** The original three options:
  1. Session property convention (the fork's XSessionCreate posts properties;
     reserve one for "sortie area") — cleanest, needs a tiny fork-side addition.
     → now the priority path via `WAR_AREA_CONTEXT_ID`.
  2. Use the faction-context records the war-select UI already sends (0xc6 /
     0x2015 family) to bind player→target area server-side.
  3. v1 shortcut: squad-level sortie target chosen when the squad pushes its
     body (0xb8 has spare int slots), applied to all that squad's sessions.
     → implemented as the squad sortie target (`SQUAD:<TEAM>` keys).
- **XWS scripting quirks** (learned the hard way, deployment-critical):
  stat keys are BARE hex (PropertyId prepends its own `0x`); session create
  needs `flags=1` (HOST bit — flags=0 silently 201s without creating);
  SessionId = 16 hex chars; arbitration claims are permanent per
  (session, view, player).

## 6. War rules (reconstruction — everything displayed is decoded)

- **Economy tick** (hourly/daily): revenue = base + ownedAreas × perArea; budgets accrue into
  research/facilities/military pools; research_level rises with research spend; develop_growth
  is the trend f32.
- **Ownership**: battle win → attacker points +Δ / defender −Δ; points ≤ 0 → flip. Capital loss
  (×2 weight) and total-capital loss → `dead` flag — the client enforces this visibly
  (faction-pick gating on dead flags verified in the binary, sub_8234eb40).
- **troop_strength / population / players**: computed from participation.
- **price_index / exchange_rate**: economy levers driving shop price/stock (client renders both).
  → IMPLEMENTED (session 10): shop prices scale by the caller faction's price_index.
- **Presidents**: per-season election from top-contribution players (ranges A 1-13 / B 14-25 /
  C 26-35; the full president table ships in the TS repo `presidents.ts`).
  → IMPLEMENTED (session 10): `electPresidents()` rotates by (season-1 + factionWins)
  mod count — a documented placeholder rule (the original political mechanic
  lived on SEGA's servers and is NOT in the binary).
- **Seasons**: season u32 increments per war; NeroStatus maintenance windows drive the lobby
  countdown/maintenance dialogs (semantics documented in the TS source); serverDown=0 in play.
  → IMPLEMENTED (session 10): manual + AUTO rollover (one faction owns all areas, or one
  remains alive); history archive; map reset; social persistence; president election.
- **Contribution**: the 0-100 clamped value the lobby writes (verified sub_82347200) weights
  war rewards and president votes.
  → IMPLEMENTED (session 10): the bridge tracks battles/wins per player from
  actual XWS sessions (the wire contribution value remains future RE).
- **Capture lot**: dead-faction parts → shop section 1, flag 'D'.
  → IMPLEMENTED (session 10).

## 7. Phases

- **P0 — DONE**: wire spec (§7.3–§7.7) + local smoke (34/34 UDP, 8 HTTP checks).
- **P1 — DONE (session 8)**: war DB + dynamic reads — the 34/34 regression
  proves byte-identical baseline behavior while all reads now come from
  `war-state.json`.
- **P2 — DONE (session 8)**: squad persistence — the 0x4e0 push parses and
  upserts; the squad READ serves the caller's team (status 0) or the
  empty-team byte (status 1). Wire refinement found during implementation:
  body byte0 = status, team name at +1 (client `sub_8234af00` semantics).
- **P3 — DONE (sessions 8+9)**: rules core (applyBattle/tick, session 8) +
  the **real result bridge** (session 9): XWS arbitrationreports → target area
  (context convention → sortie targets) → winner (TrueSkill team scores) →
  `applyBattle`, idempotent per session — verified 19/19 E2E with a live area
  flip. **The war is persistent and winnable.**
- **P4 — DONE (session 10)**: contributions (bridge-tracked per session
  member), presidents (war-performance rotation over the presidents.ts table
  at each rollover — placeholder rule, original mechanic not in the binary),
  season rollover (manual `/war/season/roll` + AUTO when one faction owns all
  areas or one remains alive; history archive, map reset, social persistence,
  battle-ledger clear), maintenance windows + serverDown served on the
  NeroStatus wire, economy-driven shops (price_index scaling + dead-faction
  capture lot 'D'). 26/26 P4 checks.

## 8. Deployment (per the verified smoke)

- ocjs: `npm ci && npm run build && node dist/main` (+ `mongodb` dep since
  session 9). Bridge env: `XWS_MONGO_URI`, `XWS_BRIDGE_POLL_SECONDS`,
  `XWS_BRIDGE_SETTLE_SECONDS`, `WAR_BATTLE_DELTA`, `WAR_WINNER_MODE`,
  `WAR_AREA_CONTEXT_ID`, `WAR_DEFAULT_AREA`, `WAR_TITLE_ID`,
  `WAR_STATE_FILE`.
- XWS: `npm ci && npm run build`; needs Mongo — `mongodb-memory-server` works
  for dev (verified; `smoke_boot.js` pins :27317 and writes `smoke\mongo.uri`);
  production: real MongoDB / Atlas; `.env`: `MONGO_URI`, `API_PORT=36000`,
  `xstorage=false`, `SSL=false`. Value-object formats when scripting directly:
  Xuid = 16 hex chars, MacAddress = **12 hex chars**, Gamertag ≤ 15, settings
  omitted → defaults; **stat keys = BARE hex** (PropertyId adds its own `0x`);
  **session create needs flags=1 (HOST)** — flags=0 silently 201s without
  creating; SessionId = 16 hex chars; arbitration claims are permanent per
  (session, view, player).
- Client TOML: `[Live]` `api_address = http://<host>:36000/` (plain HTTP fine);
  `services.json` querysearch → the UDP host; firewall 1204/1207/1208/1215/1216/1255/1257/
  1388/1395/1397/36000 + P2P (UPnP for internet play).
- Local smoke artifacts: `smoke\smoke_udp.py` (34 wire checks),
  `smoke\smoke_war.py` (28 dynamics), `smoke\smoke_bridge.py` (19 E2E),
  `smoke\xws\...\smoke_boot.js` (pinned memory-mongo boot).
  **Suite order on a persistent state: reset → smoke_udp → smoke_war →
  smoke_bridge** (the wire regression expects the fresh baseline;
  smoke_bridge needs a fresh session id, which it now generates).

## 9. Open questions

- ~~Battle→area mapping choice (§5)~~ **RESOLVED + IMPLEMENTED (session 9)**:
  session-context convention → sortie targets → default; verified E2E.
- ~~Real result bridge~~ **DONE (session 9)**: arbitrationreports ledger →
  target+winner → applyBattle, idempotent.
- ~~P4 rules~~ **DONE (session 10)**: contributions, presidents (placeholder
  rule — the original political mechanic is not in the binary), season
  rollover + auto-roll, maintenance/serverDown windows, economy-driven shops
  with capture lot.
- ~~Session properties area context~~ **RESOLVED (session 10)**: no native
  area context (client-side context filtering only in oc_xsession.cc) —
  sortie targets + `WAR_AREA_CONTEXT_ID` remain the mapping.
- Real-client validation — prepared (`smoke\CLIENT-VALIDATION.toml.txt`);
  requires the netplay fork build (user-side).
- Write anti-abuse (XWS token gating) + admin-API auth before any public
  deployment; Mongo swap for the JSON state file at scale.
- World sub-record semantics (+0x124/+0x1bc/+0x1e0) — zero-fill until RE'd.
