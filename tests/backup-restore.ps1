# Run in a fresh powershell.exe -File process. Disposable, loopback-only recovery drill. Requires PostgreSQL server and client tools.
param([Parameter(Mandatory=$true)][string]$ServerBin, [Parameter(Mandatory=$true)][string]$ClientBin)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$work = Join-Path ([IO.Path]::GetTempPath()) ("fp-drill-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
Write-Host "Drill directory: $work"
$server = Join-Path $work 'cluster'
$env:Path = "$ClientBin;$env:Path"
$env:PGHOST = '127.0.0.1'
$env:PGPORT = '55481'
$env:PGUSER = 'drill'
$env:PGPASSWORD = [guid]::NewGuid().ToString('N')
$env:PGSSLMODE = 'disable'
$env:PGDATABASE = 'postgres'
$env:PANEL_BACKUPS_DIR = Join-Path $work 'backups'
$env:FLIGHT_POINTS_DATA_DIR = Join-Path $work 'fixtures'
$env:DATABASE_URL = "postgresql://drill:$($env:PGPASSWORD)@127.0.0.1:55481/postgres"
$env:NODE_PATH = Join-Path $root 'node_modules'
function Assert-Exit { if ($LASTEXITCODE -ne 0) { throw "Tool failed: $LASTEXITCODE" } }
$pw = Join-Path $work 'pw'
Set-Content $pw $env:PGPASSWORD -Encoding Ascii
& "$ServerBin\initdb.exe" -D $server -U drill -A scram-sha-256 "--pwfile=$pw" -E UTF8 --no-locale | Out-Null
Assert-Exit
Remove-Item -LiteralPath $pw
& "$ServerBin\pg_ctl.exe" -D $server -l "$work\postgres.log" -o "-h 127.0.0.1 -p 55481" -w start
Assert-Exit
try {
    New-Item -ItemType Directory "$work\scripts","$work\fixtures\uploads" | Out-Null
    Copy-Item "$root\scripts\backup-db.cjs" "$work\scripts"
    Set-Content "$work\.env.local" '# Synthetic test'
    (Get-Content "$root\server-backup.ps1" -Raw).Replace('C:\inetpub\wwwroot\Flight-Points\Logs\Backup', "$work\logs") | Set-Content "$work\server-backup.ps1"
    Set-Content "$work\fixtures\uploads\sample.txt" 'test evidence'
    & "$ClientBin\psql.exe" -X -v ON_ERROR_STOP=1 -c "CREATE TABLE tickets(id int, evidence_url text, status text, created_at timestamp); INSERT INTO tickets VALUES (1,'/uploads/sample.txt','approved','2025-07-01');"
    Assert-Exit
    Push-Location $root
    try {
        $summary = & node.exe --import tsx scripts/retention-report.mjs
        Assert-Exit
        if (($summary -join ' ') -notmatch '2025.*approved' -or ($summary -join ' ') -match 'sample.txt') {
            throw 'Unexpected retention report'
        }
        Write-Host 'PASS: aggregate retention report'
    } finally { Pop-Location }
    & "$work\server-backup.ps1"
    $manifest = Get-Content "$work\backups\*.manifest" -Raw | ConvertFrom-Json
    $dump = (Get-Item "$work\backups\database\*.dump").FullName
    $zip = (Get-Item "$work\backups\files\*.zip").FullName
    if ((Get-FileHash $dump).Hash -ne $manifest.database -or (Get-FileHash $zip).Hash -ne $manifest.files -or $manifest.uploads -ne 1) { throw 'Backup manifest mismatch' }
    & "$ClientBin\psql.exe" -X -v ON_ERROR_STOP=1 -c 'CREATE DATABASE recovered'
    Assert-Exit
    & "$ClientBin\pg_restore.exe" -e -O -x -d recovered $dump
    Assert-Exit
    $value = & "$ClientBin\psql.exe" -X -At -d recovered -c 'SELECT evidence_url FROM tickets WHERE id=1'
    Assert-Exit
    if ($value -ne '/uploads/sample.txt') { throw 'Restored ticket mismatch' }
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, "$work\recovered")
    if ((Get-FileHash "$work\recovered\sample.txt").Hash -ne (Get-FileHash "$work\fixtures\uploads\sample.txt").Hash) { throw 'Restored evidence mismatch' }
    Write-Host 'PASS: restored matching ticket, attachment and manifest'
} finally {
    & "$ServerBin\pg_ctl.exe" -D $server -m fast -w stop
    Assert-Exit
}
