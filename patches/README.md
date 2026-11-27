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
