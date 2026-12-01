# XSession RE — complete findings (game side + Xenia side)

## How the game dispatches XGI session ops (VERIFIED)

The game's XDK wrappers call one xam import: **`XMsgStartIORequestEx`**
(xam ordinal 0x1FC) → `AppManager::DispatchMessageAsync(app=0xFB,
message, buffer, len, overlapped)` → `XgiApp::ExecuteDispatchMessage`.

Key Xenia behavior (`app_manager.cc`):
```cpp
if (overlapped_ptr) {            // async path
    CompleteOverlappedDeferredEx(run, overlapped_ptr, ...);
    return X_ERROR_IO_PENDING;   // 0x3e5
}
// overlapped == NULL → SYNCHRONOUS dispatch, returns the real result
const X_HRESULT result = DispatchMessageSync(app_id, message, buffer_in, ...);
```
The buffer is copied to a system-heap alloc for the async path; the sync
path uses the caller's buffer directly.

## Import thunk mechanics (base.bin)

- Import thunks are 16 bytes: `[lis placeholder][ori placeholder][mtctr r11][bctr]`.
- The game `bl`s to the **first placeholder word** (addresses ≡ 4 mod 16).
- Placeholder words embed the import index (e.g. `0x010001F7` at thunk `0x827cb4e4`).
- `imports.csv` "stub" values point at the `bctr` word (entry−12); the old
  "F-log" addresses were bogus (mid-function code). Only the empirical
  bl-target histogram is reliable.
- The XEX header (0x0000..0x3000 in default.xex) holds the true import
  table: `(IAT slot, thunk VA)` pairs, ending at 0x2ff0..0x3000.
  XEX header key `0x000103FF` (IMPORT_LIBRARIES) → offset 0x285c.

## Game session wrappers (all in 0x82791xxx, all verified)

| Function | Entry | XGI message | Notes |
|----------|-------|------------|-------|
| XSessionCreate | `0x82791a30` | `0x000B0010` | params: r3=flags, r4=userIdx, r5=numPublic, r6=numPrivate, r7=nonce, r8=sessionInfo, r9=overlapped, r10=handlePtr. Dispatches a 0x1C-byte `XGI_SESSION_CREATE` at r1+0x60. r25 = numPublic live after the dispatch bl. |
| XSessionDelete | `0x82791bc0` | `0x000B0011` | 0x10-byte struct |
| XSessionJoinRemote | `0x82791c70` | `0x000B0012` | (r3=handle, r4=numUsers, r5=pXuids, r6=pPrivateSlots, r7=overlapped). Builds `XGI_SESSION_MANAGE{obj,count,xuids,indices=0,slots}` |
| XSessionJoinLocal | `0x82791d18` | `0x000B0012` | same, but xuids=0, indices=array |
| XSessionLeaveRemote/Local | `0x82791dc0` / `0x82791e68` | `0x000B0013` | |
| RegisterArbitration | ~`0x82791ee8` | `0x000B001A` | 0x20-byte struct |
| XSessionStart | `0x82791fe8` | `0x000B0014` | 0x10-byte struct |
| XSessionEnd | `0x82792080` | `0x000B0015` | 0x10-byte struct |
| XSessionWriteStats | ~`0x82792150+` | `0x000B0025` | 0x18-byte struct |

All of them: handle → native obj_ptr via thunk `0x827cc254`
(`XamSessionRefObjByHandle`-equivalent, out param), dispatch via thunk
`0x827cb4e4` (`XMsgStartIORequestEx`), error 0x65b on failure, 0x3e5
(IO_PENDING) when overlapped != NULL.

The game's own join dispatcher `0x82744548` calls JoinRemote/JoinLocal
with `li r7, 0` — the game uses **synchronous joins** (NULL overlapped).
Remote vs local is decided by where the member array lives
(`member == session+0x108` → remote XUIDs at +0x78/slots at +0x7c;
else local indices at +0x70).

## Xenia struct definitions (xsession.h)

```cpp
struct XGI_SESSION_CREATE {            // 0x1C
  be<uint32_t> obj_ptr;               // native XSession* (NOT a handle)
  be<uint32_t> flags;
  be<uint32_t> num_slots_public;
  be<uint32_t> num_slots_private;
  be<uint32_t> user_index;
  be<uint32_t> session_info_ptr;
  be<uint32_t> nonce_ptr;
};
struct XGI_SESSION_MANAGE {            // 0x14
  be<uint32_t> obj_ptr;
  be<uint32_t> array_count;
  be<uint32_t> xuid_array_ptr;   // 0 → join LOCAL, else REMOTE
  be<uint32_t> indices_array_ptr;
  be<uint32_t> private_slots_array_ptr;
};
```

`XSession::JoinSession` (xsession.cc):
- No `IsCreated()` gate; members are added directly.
- Remote path: `remote_members_.emplace(xuid, member)` per XUID
  (duplicates short-circuit to SUCCESS).
- `local_details_.ReturnedMemberCount = GetMembersCount()` after the loop.
- Host + live session → `SessionJoinRemote(session_id_, members)` HTTP POST
  (XWS `Session.join()` is a Map upsert → duplicate joins are no-ops).
- Slot accounting: `AvailablePublicSlots` decrements per public join.

## XUID validity (Xenia kernel.h)

```cpp
IsOfflineXUID(x) = ((x >> 60) & 0xF) == 0xE;   // our bots: 0xE00000000000X000
IsOnlineXUID(x)  = ((x >> 48) & 0xFFFF) == 0x9;
```
The WarBotFillService XUIDs (high nibble E) are valid offline XUIDs.

## Game memory map (PE inside the XEX2, image base 0x82000000)

```
.rdata   0x82000600..0x820ce90c
.pdata   0x820cea00..0x820f2748
.text    0x82100000..0x827cc2b4     (ends exactly at the last import thunk)
.embsec_ 0x827cc400..0x827ec834     (7 embedded exec sections)
.data    0x827f0000..0x8295c23c
.idata   0x82960000..0x82960422
```
The zero gaps between sections in the flat extraction are UNMAPPED —
they cannot host patch code. The **mapped PE-header padding
0x82000448..0x82000600** (440 bytes, after the PE section table, before
.rdata) is the usable cave.

## The war AI auto-join patch (applied)

Design: replicate exactly what a real host does when 11 remote players
join — call the game's own `XSessionJoinRemote` wrapper.

```
create wrapper (0x82791a30)
  └─ bl XMsgStartIORequestEx(0xFB, 0x000B0010, ...)
       └─ HOOK1 (0x82791b5c): b CAVE2        ; bge site -> nop
            CAVE2 (0x82000448): if r25==11 public slots → FLAG=1 (else 0);
                                 replicate cmpwi r3,0 / bge; resume both paths

JoinLocal wrapper (0x82791d18)
  └─ bl 0x827cc254 (handle→obj)
       └─ HOOK2 (0x82791d38): b CAVE_JOIN
            CAVE_JOIN (0x82000478):
              if FLAG==1:
                 XSessionJoinRemote(handle, 11, XUIDS@0x8200050c,
                                    SLOTS@0x820004e0, overlapped=NULL)  ← sync
                 FLAG = 0 (one-shot per session)
              replicate bl 0x827cc254; resume wrapper
```

- `XUIDS`: 11 × u64 `E000000000001000..E00000000000B000`
  (must match `WarBotFillService.generateBots(seed=0)`).
- `SLOTS`: 11 × 0 → all bots occupy public slots.
- Cave data/code: 0x82000448..0x82000564 (verified empty padding).
- Conditional branches (bne/bge) have 16-bit reach — the 0x82791b6c
  resume needed a local trampoline (bge skips an error `b`, lands on a
  success `b` with 26-bit reach).
- Patch source: `docs/war-ai-autojoin.patch.toml`; applied to Xenia
  `patches\534507D4  - Chromehounds.patch.toml` (hash A3F26A08CE7087ED).

## Why this solves the blocker

Xenia has no notification mechanism for remote session joins —
`remote_members_` was only ever populated by the game calling
`XSessionJoin` with an XUID array, which never happened for bots.
The patch makes the game perform that call itself (through its own
wrapper, with its own calling convention), so the client-side session
object becomes identical to a real host's with 11 remote members:
`GetSessionDetails` returns 12, public slots fill, and the war match
can proceed to spawn hound entities.
