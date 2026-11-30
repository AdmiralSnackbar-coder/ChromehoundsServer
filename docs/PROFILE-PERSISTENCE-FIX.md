# Chrome Hounds — Profile Persistence Fix Documentation

## Problem Statement

When connecting to the Chrome Hounds dedicated server (XWS), players could create an online profile on first login, but on reconnecting, the game would prompt "The game data saved in Xbox Live is corrupted. Erase the corrupted data and create new game data?" or ask to recreate the profile. Additionally, after completing a mission, the game would fail to reconnect (hang on "connecting to the server").

## Root Causes

### 1. Profile always served as empty (204) — Clobbering

**Location:** `xws/src/infrastructure/presentation/controllers/xstorage.controller.ts`

The `XStorageDownloadUser` method had a hardcoded override that always returned HTTP 204 (No Content) for `CH_OnlineProfile.bin`:

```typescript
if (file === 'CH_OnlineProfile.bin') {
  res.status(204).end();
  return;
}
```

This was a workaround for the "re-entry hang" issue (see #3 below), but it had the side effect of clobbering the profile on every reconnect — the game would see no profile and prompt the user to create a new one.

**Fix:** Remove the 204 override. Serve the actual profile file.

### 2. SanitizePath broken on Windows — Wrong file path

**Location:** `xws/src/infrastructure/presentation/controllers/xstorage.controller.ts`, `SanitizePath()` method

The `SanitizePath` function used `path.normalize()` on paths starting with `/`. On Windows, `path.normalize('/user/...')` returns `\user\...` (an absolute path from the drive root). Then `path.join('./src/xstorage', '\user\...')` returns `\user\...` (because the second argument is absolute, replacing the first). This caused `safe_path` to not start with `xstorage_root`, triggering the fallback `return join(xstorage_root, 'title')` — a **directory path**, not a file path.

Result: the profile file was written to/read from the wrong location (or writeFile failed silently because the target was a directory).

**Fix:** Strip the leading `/` before normalizing:

```typescript
let new_path = path.replace('\\', '/').replace('../', '');
if (new_path.startsWith('/')) {
  new_path = new_path.substring(1);
}
```

### 3. Re-entry hang after missions — War session state in profile

**Location:** `xws/src/infrastructure/presentation/controllers/session.controller.ts`, `createSession()`

After a mission, the game saves war session state in `CH_OnlineProfile.bin`. On re-entry, the game tries to resume the dead session and hangs at "connecting to the server."

The original workaround was to always serve 204 (empty profile), which prevented the hang but clobbered the profile.

**Fix:** Clear the profile when a new session is created. This forces a fresh entry (no hang) while still allowing the profile to persist across simple reconnections (no new session = no clear).

```typescript
// In createSession, after session creation:
try {
  const xuidStr = request.xuid || (player ? player.xuid.value : '');
  if (xuidStr) {
    const profilePath = path.join('src', 'xstorage', 'user', '0000000000000000',
                                 'title', titleId, 'CH_OnlineProfile.bin');
    if (existsSync(profilePath)) {
      unlinkSync(profilePath);
    }
  }
} catch (e) { /* ignore */ }
```

Note: The profile is stored under `user/0000000000000000/` (placeholder XUID) regardless of the actual user XUID. The clearing path was corrected to use this placeholder.

### 4. XUID mismatch — FindPlayer by IP fails on localhost

**Location:** `xws/src/infrastructure/persistance/repositories/PlayerRepository.ts`, `findByAddress()`

Xenia's XLiveAPI checks if `FindPlayer(OnlineIP).XUID() != player.XUID()`. On localhost, all consoles share `127.0.0.1`, so the synthetic IP lookup fails (returns 404 or a different player), causing "XUID mismatch."

**Fix:** Add a fallback in `findByAddress` — if no player is found by IP, return the most recently registered player:

```typescript
public async findByAddress(ip: IpAddress): Promise<Player> {
  let player = await this.PlayerModel.findOne({ hostAddress: ip.value });
  if (!player) {
    player = await this.PlayerModel.findOne().sort({ updatedAt: -1 });
  }
  if (!player) return undefined;
  return this.playerDomainMapper.mapToDomainModel(player);
}
```

### 5. Profile checksum — first 4 bytes are CRC32 (big-endian)

**Discovery:** The first 4 bytes of `CH_OnlineProfile.bin` are a **big-endian CRC32** of the profile data starting at offset 8.

```
first4 (BE) = zlib.crc32(profile_data[8:])
```

Verified: `CRC32(data[8:]) == 0x5de8264c` and `first4 (BE) == 0x5de8264c`.

An earlier attempt to sanitize the profile by zeroing the first 8 bytes broke this checksum, causing "corrupted data" error. The sanitization was removed.

**Fix:** On upload, recompute the CRC32 and update the first 4 bytes:
```typescript
if (dir_path.name === 'CH_OnlineProfile') {
  const crc = require('zlib').crc32(buffer.subarray(8));
  buffer.writeUInt32BE(crc, 0);
}
```

On download, also recompute and fix the checksum before serving:
```typescript
if (command.path.includes('CH_OnlineProfile')) {
  const crc = require('zlib').crc32(buffer.subarray(8));
  buffer.writeUInt32BE(crc, 0);
}
```

### 6. Body parser for binary uploads

**Location:** `xws/main.ts`

The upload endpoint uses `req.rawBody` for binary data. NestJS's `rawBody: true` doesn't capture raw bodies for `application/octet-stream` content type. The body parser needed to be configured to handle binary uploads.

**Fix:** Added Express body parsers:
```typescript
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.raw({ type: 'application/octet-stream', limit: '10mb' }));
app.use(express.raw({ type: 'application/binary', limit: '10mb' }));
```

And updated the controller to fall back to `req.body` when `req.rawBody` is undefined:
```typescript
const rawBuffer = req.rawBody || (req.body instanceof Buffer ? req.body : Buffer.alloc(0));
```

### 7. File caching (server-side)

**Location:** `xws/src/application/commandHandlers/XStorageDownloadCommandHandler.ts`

Added in-memory file cache for XStorage downloads. Files are read from disk once and cached as Buffers with a 60-second TTL. Cache is invalidated on upload.

## Files Changed

| File | Change |
|------|--------|
| `xws/src/infrastructure/presentation/controllers/xstorage.controller.ts` | Removed 204 override, fixed SanitizePath, added body fallback |
| `xws/src/infrastructure/presentation/controllers/session.controller.ts` | Added profile clearing on session creation, fixed duplicate import |
| `xws/src/infrastructure/persistance/repositories/PlayerRepository.ts` | Added FindPlayer fallback for localhost |
| `xws/src/application/commandHandlers/XStorageUploadCommandHandler.ts` | Added CRC32 checksum fix on upload |
| `xws/src/application/commandHandlers/XStorageDownloadCommandHandler.ts` | Added CRC32 checksum fix on download, added file caching |
| `xws/main.ts` | Added body parsers for binary uploads |

## Profile Format (partial)

The `CH_OnlineProfile.bin` file is 600 bytes:

| Offset | Size | Field |
|--------|------|-------|
| 0 | 4 bytes | CRC32 checksum of data[8:] (big-endian) |
| 4 | 4 bytes | (unknown, possibly version or flags) |
| 8 | 15 bytes | Gamertag (null-terminated, "US0000000000000") |
| 23 | 1 byte | null terminator |
| 24 | 4 bytes | (padding) |
| 28 | 17 bytes | Team name (null-terminated, "TM000000000000000") |
| 45 | 3 bytes | (padding) |
| 48 | 4 bytes | `0x00000001` (unknown flag) |
| 52-175 | 124 bytes | (zeros) |
| 176 | 4 bytes | `0x18fcffff` |
| 180 | 4 bytes | `0x18fcffff` |
| 184-267 | 84 bytes | (zeros) |
| 268 | 4 bytes | `0x02000000` |
| 272-599 | 328 bytes | (zeros) |

The XUID (`E000930C52B03709`) does not appear in the profile. The "XUID mismatch" error is from Xenia's XLiveAPI, not from the game's profile validation.

## Lessons Learned

1. **Windows path handling**: `path.normalize('/user/...')` returns an absolute path on Windows. Always strip leading slashes before normalizing.
2. **Profile checksum**: The first 4 bytes are a CRC32 (big-endian) of data[8:]. Modifying them breaks the profile.
3. **XUID mismatch**: On localhost, all consoles share the same IP. The FindPlayer lookup fails. A fallback to the most recent player fixes this.
4. **Re-entry hang**: The profile contains war session state. Clearing it on session creation prevents the hang.
5. **Body parser**: NestJS's `rawBody: true` doesn't capture raw bodies for `application/octet-stream`. Need `express.raw()` middleware.