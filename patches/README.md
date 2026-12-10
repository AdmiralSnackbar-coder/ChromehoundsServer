# Required patches for upstream dependencies

## Xenia-WebServices — XStorage upload handler

Xenia-WebServices (MIT) ships a latent bug in
\src/application/commandHandlers/XStorageUploadCommandHandler.ts\: when an
uploaded file already exists on disk with **different** content, the handler
compares buffers, finds them unequal, sets the result to \Uploaded\ — but
never calls \writeFile\, so the new content is silently dropped. In-game
this surfaces as "settings failed to save".

The fixed file is provided at
\patches/xws/application/commandHandlers/XStorageUploadCommandHandler.ts\.
Copy it over the corresponding file in your Xenia-WebServices install and
rebuild (\
pm run build\).

The fix adds an \else\ branch that persists the new buffer when content
differs, preserving the existing \Not_Modified\ fast path for identical
content.

## Xenia-WebServices — profile download (re-entry quirk fix)

\XStorageDownloadUser\ now returns 204 (empty) for \CH_OnlineProfile.bin\
unconditionally: if the file exists it is deleted and 204 is returned. This
prevents the game from downloading a saved "war-session-in-progress" profile
that makes it try to resume a dead session and hang at "connecting to the
server". Saves (POST) are still accepted and stored during the session.

Apply \patches/xws/infrastructure/presentation/controllers/xstorage.controller.ts\
to your XWS install and rebuild.

## Xenia-Canary — zero-XUID safety guard (client patch)

When a guest connects with a **zero XUID** (no Xbox Live identity), the game can
still receive a non-empty HTTP 200 response for its profile. After the title
update (TU) finishes downloading, that stray response is enough to hang the
client in "online mode" — the post-TU-download freeze.

The guard lives in \XLiveBaseApp::XStorageDownloadToMemory\
(\src/xenia/kernel/xam/apps/xlivebase_app.cc\). It drops the buffer when
\xuid_owner == 0\ so the download surfaces as \FILE_NOT_FOUND\ instead of a
bogus 200, and logs the case for diagnostics.

Apply \patches/xenia/xlivebase_app.cc.patch\ to your Xenia-Canary checkout:

\
git apply patches/xenia/xlivebase_app.cc.patch\
\

Then rebuild. The change is two lines:
\buffer\ loses its \const\ (so it can be cleared), and the new
\if (!buffer.empty() && xuid_owner == 0)\ block clears it with an \XELOGI\.
No other behaviour changes.

