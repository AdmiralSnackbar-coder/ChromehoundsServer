# XSession RE Findings

## XGI App Dispatch Table (from Xenia xgi_app.cc, App ID 0xFB)

| Message ID | Function | Log String | HTTP Call |
|-----------|----------|-----------|-----------|
| 0x000B0010 | CreateSession | XSessionCreate | POST /sessions |
| 0x000B0011 | DeleteSession | XGISessionDelete | — |
| **0x000B0012** | **JoinSession** | **XSessionJoin** | **POST /sessions/:id/join** |
| 0x000B0013 | LeaveSession | XSessionLeave | — |
| **0x000B0014** | **StartSession** | **XSessionStart** | — |
| 0x000B0015 | EndSession | XSessionEnd | — |
| 0x000B0018 | ModifySession | XSessionModify | POST /sessions/:id/modify |
| 0x000B001D | GetSessionDetails | XSessionGetDetails | GET /sessions/:id/details |
| 0x000B001E | MigrateHost | XSessionMigrateHost | POST /sessions/:id/migrate |
| 0x000B001A | RegisterArbitration | — | POST /sessions/:id/arbitration |
| 0x000B0016 | Search | XSessionSearch | GET /sessions/search |
| 0x000B0025 | WriteStats | XSessionWriteStats | POST leaderboards |

## XSession::JoinSession (the key function)

From xsession.cc:
```cpp
X_RESULT XSession::JoinSession(XGI_SESSION_MANAGE* data) {
    const bool join_local = data->xuid_array_ptr == 0;
    // "XGISessionJoinLocal" or "XGISessionJoinRemote"

    for (uint32_t i = 0; i < data->array_count; i++) {
        XSESSION_MEMBER* member = new XSESSION_MEMBER();
        if (join_local) {
            // Local: from user profile
            member->OnlineXUID = user_profile->GetLogonXUID();
            local_members_.emplace(member->OnlineXUID, *member);
        } else {
            // Remote: from xuid_array
            const xe::be<uint64_t> xuid_online = xuid_array[i];
            remote_members_.emplace(member->OnlineXUID, *member);
        }
    }

    // If host + live → HTTP POST /sessions/:id/join with members
    kernel_state()->GetXboxLiveAPI()->SessionJoinRemote(session_id_, members);
    // If not host → SessionPreJoin (sets player sessionIds)
}
```

**Key: `remote_members_.emplace(xuid, member)` adds the peer to the client-side session.**
Once in `remote_members_`, `GetSessionDetails()` returns it, and the game spawns a hound.

## Xenia XNet Stubs (from xam_net.cc)

```cpp
// XNetConnect — ALWAYS succeeds
NetDll_XNetConnect_entry(caller, addr) {
    xe::threading::Sleep(150ms);
    return X_ERROR_SUCCESS;
}

// XNetGetConnectStatus — ALWAYS connected
NetDll_XNetGetConnectStatus_entry(caller, addr) {
    return STATUS_CONNECTED;
}
```

## Peer Discovery Path

```
XLiveAPI::GetXnAddrFromSessionObject(session, XNADDR*) {
    XNADDR.inaOnline = session.HostAddress();  // from XWS
    XNADDR.ina      = session.HostAddress();
    XNADDR.abEnet   = session.MacAddress();
    XNADDR.wPortOnline = session.Port();
}
→ XNetXnAddrToInAddr(XNADDR) → Winsock in_addr
→ Game sends UDP to that IP on ports 1000/1002/1020
```

## Game's Connection Manager

- Global: `0x82953B24`, size `0x3570`, vtable `0x82047C98`
- Created at: `0x823499e0` (allocation) + `0x827459f0` (ctor)
- **Peer table at +0x2a8**: linked list, 0x80-byte entries, u64 ID at +0x28
- Member mask: vtable[18] (offset 0x48), up to 10 peers (32-bit mask)
- Peer data: vtable[19] (offset 0x4c), 0x18-byte records
- Session fields: +0x2720-0x272c (type, params)
- Session communicator: +0x2acc, +0x2ad0
- Session init called with: (0x23, 0x24, 1, 0xbb8)

## Session Init Callers

1. `0x8270b0e0` — checks `field_8 == 0x22`, initializes peer table (0x21d records)
2. `0x827460a0` — stores params from external struct into session fields

## The Blocker

The game's `remote_members_` is only populated when the game itself calls
`XSessionJoin` with `xuid_array_ptr != NULL`. The server-side XWS session fill
adds bot XUIDs to the **database** but never triggers the game to call
`XSessionJoin` for them. There is **no notification mechanism** in Xenia for
session member changes.

## What's Needed

To make the game see 11 bots, one of:
1. **Patch the game binary** to call XSessionJoin with bot XUIDs after session
   create (via Xenia .patch.toml)
2. **Trigger the game's join handler** via UDP to the game's session ports
3. **Bypass session entirely** and spawn AI hounds via the Lua mission layer
   (confirmed working via ComEnableAI)