# Fallback killer for orphaned Chromehounds node backends.
# These launch with RELATIVE paths ("node dist\main" / "node dist/main"),
# so the command line never contains a directory. Match on the app-specific
# "dist...main" entry-point signature (XWS + war both use it).
Get-CimInstance Win32_Process |
  Where-Object {
    $_.Name -eq 'node.exe' -and
    ( $_.CommandLine -like '*dist\main*' -or $_.CommandLine -like '*dist/main*' )
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
