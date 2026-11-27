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

