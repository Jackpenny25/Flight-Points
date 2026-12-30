Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ==========================================
# Flight-Points Server Backup Script
# ==========================================
# Creates dated backups for:
# 1) PostgreSQL database (pg_dump)
# 2) Ticket uploads and a matching checksum manifest
#
# Edit settings in the CONFIGURATION section below.

# ---------- CONFIGURATION (EDIT THESE) ----------
$BackupName = 'flight-points'
$BackupRoot = if ($env:PANEL_BACKUPS_DIR) { $env:PANEL_BACKUPS_DIR } else { 'C:\inetpub\wwwroot\Flight-Points\Backups' }
$LogDir = 'C:\inetpub\wwwroot\Flight-Points\Logs\Backup'
$LogFile = Join-Path $LogDir "backup-$(Get-Date -Format 'yyyy-MM-dd_HH-mm-ss').log"
if (!(Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
$KeepDays = 30

function Write-Log {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Message
    )
    $timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $line = "[$timestamp] $Message"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -ErrorAction SilentlyContinue
}

if (!(Test-Path $LogFile)) {
    New-Item -ItemType File -Path $LogFile -Force | Out-Null
}

trap {
    $errText = $_ | Out-String
    Write-Log "ERROR: $errText"
    throw
}

$PgDumpPath = ''
# Auto-detect pg_dump if not explicitly set
if ([string]::IsNullOrWhiteSpace($PgDumpPath)) {
    # Check PATH first
    $found = Get-Command 'pg_dump' -ErrorAction SilentlyContinue
    if ($found) {
        $PgDumpPath = $found.Source
    } else {
        # Search common PostgreSQL install directories
        $pgDirs = @(
            'C:\Program Files\PostgreSQL',
            'C:\Program Files (x86)\PostgreSQL'
        )
        foreach ($pgDir in $pgDirs) {
            if (Test-Path $pgDir) {
                $latest = Get-ChildItem -Path $pgDir -Directory |
                    Sort-Object { [int]($_.Name -replace '[^\d]','') } -Descending |
                    Select-Object -First 1
                if ($latest) {
                    $candidate = Join-Path $latest.FullName 'bin\pg_dump.exe'
                    if (Test-Path $candidate) {
                        $PgDumpPath = $candidate
                        break
                    }
                }
            }
        }
    }

    if ([string]::IsNullOrWhiteSpace($PgDumpPath)) {
        Write-Log "ERROR: pg_dump not found in PATH or default PostgreSQL install locations"
        throw "pg_dump not found. Set `$PgDumpPath in the CONFIGURATION section to the full path of pg_dump.exe"
    }

Write-Log "Auto-detected pg_dump: $PgDumpPath"
}


Add-Type -AssemblyName System.IO.Compression.FileSystem
$id = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$dbRoot = Join-Path $BackupRoot 'database'
$fileRoot = Join-Path $BackupRoot 'files'
foreach ($dir in @($dbRoot, $fileRoot)) {
    [System.IO.Directory]::CreateDirectory($dir) | Out-Null
}
$dump = Join-Path $dbRoot "$BackupName-db-$id.dump"
$zip = Join-Path $fileRoot "$BackupName-$id.zip"
$manifest = Join-Path $BackupRoot "$BackupName-$id.manifest"
if ((Test-Path -LiteralPath $dump) -or (Test-Path -LiteralPath $zip)) { throw 'Backup name collision' }
Write-Log "Starting backup $id"
$uploads = & node.exe (Join-Path $PSScriptRoot 'scripts\backup-db.cjs') $PgDumpPath "$dump.partial"
if ($LASTEXITCODE -ne 0 -or !$uploads) { throw 'Database backup or uploads check failed' }

[System.IO.Compression.ZipFile]::CreateFromDirectory($uploads, "$zip.partial")
$archive = [System.IO.Compression.ZipFile]::OpenRead("$zip.partial")
try {
    $count = 0
    foreach ($entry in $archive.Entries) {
        if (!$entry.Name) { continue }
        $source = Join-Path $uploads $entry.FullName
        $stream = $entry.Open()
        try {
            $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
            if ($hash -ne (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash) {
                throw 'An upload changed during backup. Retry the backup.'
            }
        } finally { $stream.Dispose() }
        $count++
    }
} finally { $archive.Dispose() }

# A set is complete only once its manifest has been published.
[IO.File]::Move("$dump.partial", $dump)
[IO.File]::Move("$zip.partial", $zip)
@{
    id = $id
    uploads = $count
    database = (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash
    files = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
} | ConvertTo-Json | Set-Content -LiteralPath "$manifest.partial" -Encoding UTF8
[IO.File]::Move("$manifest.partial", $manifest)
Write-Log "Backup complete: $manifest ($count uploaded files)"

# Rotate only complete sets created by this script. Keep legacy backups for manual review.
if ($KeepDays -gt 0) {
    $cutoff = (Get-Date).AddDays(-$KeepDays)
    foreach ($old in (Get-ChildItem -LiteralPath $BackupRoot -File -Filter "$BackupName-*.manifest")) {
        if ($old.LastWriteTime -ge $cutoff -or $old.Name -notmatch '^flight-points-(\d{8}-\d{6}-\d{3})\.manifest$') { continue }
        $oldId = $Matches[1]
        $oldDb = Join-Path $dbRoot "$BackupName-db-$oldId.dump"
        $oldZip = Join-Path $fileRoot "$BackupName-$oldId.zip"
        if ((Test-Path -LiteralPath $oldDb -PathType Leaf) -and (Test-Path -LiteralPath $oldZip -PathType Leaf)) {
            Remove-Item -LiteralPath $oldDb, $oldZip, $old.FullName -ErrorAction Stop
        }
    }
}
