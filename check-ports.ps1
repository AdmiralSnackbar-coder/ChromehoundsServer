# Quick health check: verifies the three core ports are listening.
# Run: powershell -NoProfile -ExecutionPolicy Bypass -File .\check-ports.ps1
$ports = @(
    @{ Port = 27017; Name = 'MongoDB' },
    @{ Port = 36000; Name = 'XWS'     },
    @{ Port = 5000;  Name = 'war backend' }
)
$allUp = $true
foreach ($p in $ports) {
    $up = $false
    try {
        $c = New-Object Net.Sockets.TcpClient
        $iar = $c.BeginConnect('127.0.0.1', $p.Port, $null, $null)
        $wait = $iar.AsyncWaitHandle.WaitOne(1500, $false)
        if ($wait -and $c.Connected) { $up = $true }
        $c.Close()
    } catch { $up = $false }

    if ($up) {
        Write-Host ("  [OK]   {0,-14} :{1}" -f $p.Name, $p.Port) -ForegroundColor Green
    } else {
        Write-Host ("  [DOWN] {0,-14} :{1}" -f $p.Name, $p.Port) -ForegroundColor Red
        $allUp = $false
    }
}
Write-Host ''
if ($allUp) {
    Write-Host 'All services are up.' -ForegroundColor Cyan
    exit 0
} else {
    Write-Host 'One or more services are DOWN.' -ForegroundColor Yellow
    Write-Host '  - If Mongo is up but XWS/war are down, run: .\restart-backends.bat'
    Write-Host '  - If everything is down, run: .\stop-server.bat then .\start-server.bat (option 2)'
    exit 1
}
