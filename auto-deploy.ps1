# auto-deploy.ps1 - Periodically checks for new commits and deploys if needed.
# Designed to run as a Scheduled Task with admin privileges.
#
# Adaptive polling schedule:
#   After a commit detected:
#     - Every 30 seconds for 30 minutes  (heightened burst)
#     - Every 1 minute for the next 30 minutes (heightened cooldown)
#     - Then back to normal (every 2 minutes)
#   If no commit for 1 week:  every 1 hour (idle mode)

param(
    [switch]$RunOnce
)

$ErrorActionPreference = "Continue"
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogRoot = "C:\inetpub\wwwroot\Flight-Points\Logs\Deploy"
if (!(Test-Path $LogRoot)) {
    New-Item -ItemType Directory -Path $LogRoot -Force | Out-Null
}
$LogFile = Join-Path $LogRoot "auto-deploy-$(Get-Date -Format 'yyyy-MM-dd_HH-mm-ss').log"
$Branch = "main"
$MutexName = "Global\FlightPoints-AutoDeploy"
$script:SingleInstanceMutex = $null

# --- Timing constants (in seconds) ---
$BURST_INTERVAL     = 30        # 30 seconds - first 30 min after commit
$COOLDOWN_INTERVAL  = 60        # 1 minute  - next 30 min after burst
$NORMAL_INTERVAL    = 120       # 2 minutes - standard polling
$IDLE_INTERVAL      = 3600      # 1 hour    - no commit for 1 week

$BURST_DURATION     = 1800      # 30 minutes in seconds
$COOLDOWN_DURATION  = 1800      # 30 minutes in seconds
$IDLE_THRESHOLD     = 604800    # 1 week in seconds

# --- State ---
$script:LastCommitTime = Get-Date
$script:Mode = "normal"  # normal, burst, cooldown, idle

# --- Deploy status file (read by the web server for integrity checks) ---
$DeployStatusFile = Join-Path $ProjectDir "data\deploy-status.json"

# --- Email alerting configuration ---
# Set these in .env.local on the server, or edit them here directly.
# If SMTP_TO is empty, email alerts are disabled.
$script:SmtpTo       = $env:SMTP_TO       # e.g. 'you@example.com'
$script:SmtpFrom     = $env:SMTP_FROM     # e.g. 'deploy@flightpoints.uk'
$script:SmtpServer   = $env:SMTP_SERVER   # e.g. 'smtp.gmail.com'
$script:SmtpPort     = if ($env:SMTP_PORT) { [int]$env:SMTP_PORT } else { 587 }
$script:SmtpUser     = $env:SMTP_USER     # e.g. 'you@gmail.com'
$script:SmtpPass     = $env:SMTP_PASS     # app-specific password

# Load SMTP settings from .env.local if environment variables are not set
function Load-EnvSmtp {
    $envFile = Join-Path $ProjectDir '.env.local'
    if (-not (Test-Path $envFile)) { return }
    Get-Content $envFile | ForEach-Object {
        if ($_ -match '^\s*(SMTP_\w+)\s*=\s*(.+)$') {
            $key = $Matches[1].Trim()
            $val = $Matches[2].Trim().Trim('"').Trim("'")
            switch ($key) {
                'SMTP_TO'     { if (-not $script:SmtpTo)     { $script:SmtpTo     = $val } }
                'SMTP_FROM'   { if (-not $script:SmtpFrom)   { $script:SmtpFrom   = $val } }
                'SMTP_SERVER' { if (-not $script:SmtpServer) { $script:SmtpServer = $val } }
                'SMTP_PORT'   { if (-not $script:SmtpPort -or $script:SmtpPort -eq 587) { $script:SmtpPort = [int]$val } }
                'SMTP_USER'   { if (-not $script:SmtpUser)   { $script:SmtpUser   = $val } }
                'SMTP_PASS'   { if (-not $script:SmtpPass)   { $script:SmtpPass   = $val } }
            }
        }
    }
}
Load-EnvSmtp

function Write-Log {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$timestamp] $Message"
    Write-Host $line
    Add-Content -Path $LogFile -Value $line
}

function Acquire-SingleInstance {
    try {
        $createdNew = $false
        $script:SingleInstanceMutex = New-Object System.Threading.Mutex($false, $MutexName, [ref]$createdNew)
        $hasHandle = $script:SingleInstanceMutex.WaitOne(0, $false)
        if (-not $hasHandle) {
            Write-Log "Another auto-deploy instance is already running. Exiting this instance."
            return $false
        }
        return $true
    }
    catch {
        Write-Log "Failed to acquire single-instance lock: $_"
        return $false
    }
}

function Release-SingleInstance {
    try {
        if ($script:SingleInstanceMutex) {
            $script:SingleInstanceMutex.ReleaseMutex() | Out-Null
            $script:SingleInstanceMutex.Dispose()
            $script:SingleInstanceMutex = $null
        }
    }
    catch {
        # Ignore cleanup issues
    }
}

function Resolve-GitIndexLock {
    $indexLockPath = Join-Path $ProjectDir ".git/index.lock"
    if (-not (Test-Path $indexLockPath)) {
        return $true
    }

    Write-Log "Git index is locked. Waiting for the next check."
    return $false
}

function Test-TcpPort {
    param(
        [string]$HostName,
        [int]$Port,
        [int]$TimeoutMs = 1500
    )
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $iar = $client.BeginConnect($HostName, $Port, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        if (-not $connected) {
            $client.Close()
            return $false
        }
        $client.EndConnect($iar)
        $client.Close()
        return $true
    }
    catch {
        return $false
    }
}

function Wait-OriginServiceReady {
    param(
        [int]$Port = 3001,
        [int]$TimeoutSeconds = 45
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ((Test-TcpPort -HostName "127.0.0.1" -Port $Port) -or (Test-TcpPort -HostName "localhost" -Port $Port)) {
            return $true
        }
        Start-Sleep -Seconds 1
    }
    return $false
}

function Get-CurrentInterval {
    $now = Get-Date
    $secsSinceCommit = ($now - $script:LastCommitTime).TotalSeconds


    # Check for idle (1 week without commit)
    if ($secsSinceCommit -ge $IDLE_THRESHOLD) {
        if ($script:Mode -ne "idle") {
            $script:Mode = "idle"
            Write-Log "MODE -> IDLE (no commits for 7 days). Polling every $($IDLE_INTERVAL / 60) min."
        }
        return $IDLE_INTERVAL
    }

    # If we're in heightened mode (burst or cooldown), check timing
    if ($script:Mode -eq "burst") {
        if ($secsSinceCommit -lt $BURST_DURATION) {
            return $BURST_INTERVAL
        }
        # Transition to cooldown
        $script:Mode = "cooldown"
        Write-Log "MODE -> COOLDOWN (every $($COOLDOWN_INTERVAL)s for 30 min)"
        return $COOLDOWN_INTERVAL
    }

    if ($script:Mode -eq "cooldown") {
        if ($secsSinceCommit -lt ($BURST_DURATION + $COOLDOWN_DURATION)) {
            return $COOLDOWN_INTERVAL
        }
        # Transition to normal
        $script:Mode = "normal"
        Write-Log "MODE -> NORMAL (every $($NORMAL_INTERVAL / 60) min)"
        return $NORMAL_INTERVAL
    }

    # Normal mode
    return $NORMAL_INTERVAL
}

function Enter-HeightenedMode {
    $script:LastCommitTime = Get-Date
    $script:Mode = "burst"
    Write-Log "MODE -> BURST (every $($BURST_INTERVAL)s for 30 min)"
}

function Write-DeployStatus {
    param(
        [string]$Status,   # 'success' or 'failed'
        [string]$Message,
        [string]$ErrorDetails = '',
        [string]$Commit = ''
    )
    try {
        $dataDir = Join-Path $ProjectDir 'data'
        if (-not (Test-Path $dataDir)) {
            New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
        }
        $obj = @{
            status    = $Status
            message   = $Message
            error     = $ErrorDetails
            commit    = $Commit
            timestamp = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
        }
        $obj | ConvertTo-Json -Depth 3 | Set-Content -Path $DeployStatusFile -Encoding UTF8 -Force
    }
    catch {
        Write-Log "WARNING: Failed to write deploy status file: $_"
    }
}

function Send-DeployFailureEmail {
    param(
        [string]$ErrorMessage
    )
    # Skip if email is not configured
    if (-not $script:SmtpTo -or -not $script:SmtpServer -or -not $script:SmtpFrom) {
        Write-Log "Email alerting not configured (SMTP_TO/SMTP_SERVER/SMTP_FROM). Skipping email."
        return
    }
    try {
        # Get current commit info for context
        Push-Location $ProjectDir
        $currentCommit = (& git rev-parse --short HEAD 2>&1).Trim()
        $currentBranch = (& git rev-parse --abbrev-ref HEAD 2>&1).Trim()
        $lastCommitMsg = (& git log -1 --pretty=%B 2>&1).Trim()
        Pop-Location
        
        $subject = "[Flight-Points] Auto-Deploy FAILED - $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
        $body = @"
========================================
FLIGHT-POINTS AUTO-DEPLOY FAILURE
========================================

Time:     $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
Server:   $env:COMPUTERNAME
Branch:   $currentBranch
Commit:   $currentCommit

ERROR DETAILS:
$ErrorMessage

LAST COMMIT MESSAGE:
$lastCommitMsg

========================================
WHAT TO DO NEXT:
========================================

1. Check the deploy log on the server:
   $LogFile

2. View the failure in the web app:
   - Log in to Flight-Points
   - Go to the Integrity tab
   - Red banner will show the error

3. Common fixes:
   - TypeScript errors: Fix code and push
   - npm install failed: Check package.json
   - Service restart failed: Check if port 3001 is blocked

4. Manual deploy (if needed):
   - RDP to the server
   - Run: Deploy.bat

========================================

This is an automated message from the Flight-Points deployment system.
"@
        $mailParams = @{
            To         = $script:SmtpTo
            From       = $script:SmtpFrom
            Subject    = $subject
            Body       = $body
            SmtpServer = $script:SmtpServer
            Port       = $script:SmtpPort
            UseSsl     = $true
        }
        if ($script:SmtpUser -and $script:SmtpPass) {
            $secPass = ConvertTo-SecureString $script:SmtpPass -AsPlainText -Force
            $cred = New-Object System.Management.Automation.PSCredential($script:SmtpUser, $secPass)
            $mailParams['Credential'] = $cred
        }
        Send-MailMessage @mailParams -ErrorAction Stop
        Write-Log "Deploy failure email sent to $($script:SmtpTo)"
    }
    catch {
        Write-Log "WARNING: Failed to send deploy failure email: $_"
    }
}

$PendingDeploy = Join-Path $ProjectDir '.git\flight-points-pending'
function Invoke-Deploy {
    $script:DeploySucceeded = $false
    $lock = [System.Threading.Mutex]::new($false, 'Global\FlightPoints-DeployWork')
    $held = $false
    try {
        try { $held = $lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $held = $true }
        if (-not $held) { Write-Log 'Another deployment is in progress.'; return }
        Invoke-DeployWork
    } finally {
        if ($held) { $lock.ReleaseMutex() }
        $lock.Dispose()
    }
}

function Invoke-DeployWork {
    Write-Log "=== Starting deployment ==="

    Push-Location $ProjectDir
    try {
        if (-not (Resolve-GitIndexLock)) {
            Write-Log "Deployment skipped due to active/stale git lock."
            return
        }

        # Capture current commit for rollback
        $previousCommit = (& git rev-parse HEAD 2>&1).Trim()
        Write-Log "Previous commit: $previousCommit"

        # Keep the current site and server files intact. Git refuses conflicting edits.
        if ((& git branch --show-current) -ne $Branch) { throw "Expected branch $Branch" }
        $pullOutput = & git pull --ff-only origin $Branch 2>&1
        if ($LASTEXITCODE -ne 0) {
            $pullOutput | ForEach-Object { Write-Log "  git pull: $_" }
            throw "Fast-forward pull failed. Review any server edits before retrying."
        }
        if ((& git rev-parse HEAD) -ne (& git rev-parse FETCH_HEAD)) { throw "Server branch differs from origin" }

        $targetCommit = (& git rev-parse HEAD).Trim()
        Set-Content -LiteralPath $PendingDeploy -Value $targetCommit -ErrorAction Stop
        # Install dependencies
        Write-Log "Running npm install..."
        $installOutput = & npm.cmd install --include=dev --no-save --no-fund --no-audit 2>&1
        $installExit = $LASTEXITCODE
        $installOutput | Select-Object -Last 5 | ForEach-Object { Write-Log "  npm: $_" }
        if ($installExit -ne 0) {
            throw "npm install failed with exit code $installExit"
        }

        # Pre-deploy check: TypeScript compilation
        Write-Log "Running pre-deploy TypeScript check..."
        $tscOutput = & .\node_modules\.bin\tsc.cmd --noEmit --incremental false 2>&1
        $tscExit = $LASTEXITCODE
        $tscOutput | Select-Object -Last 10 | ForEach-Object { Write-Log "  tsc: $_" }
        if ($tscExit -ne 0) {
            throw "Pre-deploy TypeScript check failed (exit code $tscExit). Aborting deployment."
        }
        & npm.cmd run test:security 2>&1 | ForEach-Object { Write-Log "  test: $_" }
        if ($LASTEXITCODE -ne 0) { throw "Security regression tests failed" }
        Write-Log "Pre-deploy checks passed."

        # Build
        Write-Log "Running npm build..."
        $buildOutput = & npm.cmd run publish:site 2>&1
        $buildExit = $LASTEXITCODE
        $buildOutput | Select-Object -Last 5 | ForEach-Object { Write-Log "  build: $_" }
        if ($buildExit -ne 0) {
            throw "npm run build failed with exit code $buildExit"
        }

        $restartFailed = $false
        $svc = Get-Service -Name "flight-points" -ErrorAction SilentlyContinue
        if ($svc) {
            Write-Log "Restarting flight-points service..."
            try {
                Restart-Service -Name 'flight-points' -ErrorAction Stop
            } catch {
                Write-Log "Restart failed. Checking whether rollback is needed."
                $restartFailed = $true
            }
            if (-not $restartFailed -and (Wait-OriginServiceReady -Port 3001 -TimeoutSeconds 45)) {
                Write-Log "Service restarted and origin is reachable on port 3001."
            } else {
                Write-Log "Origin is slow to start. Checking health before rollback."
            }
        } else {
            throw "API service not found"
        }

        # Post-deploy smoke test: hit health endpoint
        Write-Log "Running post-deploy smoke test..."
        $smokeTestPassed = $false
        for ($attempt = 1; -not $restartFailed -and $attempt -le 3; $attempt++) {
            try {
                $healthResponse = Invoke-RestMethod -Uri "http://localhost:3001/api/health" -TimeoutSec 10 -ErrorAction Stop
                if ($healthResponse.status -eq "healthy") {
                    Write-Log "Smoke test passed: API healthy (attempt $attempt)"
                    $smokeTestPassed = $true
                    break
                } else {
                    Write-Log "Smoke test warning: API status '$($healthResponse.status)' (attempt $attempt)"
                }
            } catch {
                Write-Log "Smoke test attempt $attempt failed: $_"
            }
            if ($attempt -lt 3) { Start-Sleep -Seconds 5 }
        }

        if (-not $smokeTestPassed) {
            Write-Log "=== SMOKE TEST FAILED - initiating rollback to $previousCommit ==="
            try {
                if ($previousCommit -eq (& git rev-parse HEAD)) { throw "No earlier commit available in this run" }
                & git reset --keep $previousCommit 2>&1 | ForEach-Object { Write-Log "  rollback git: $_" }
                if ($LASTEXITCODE -ne 0) { throw "Rollback blocked by local edits" }
                & npm.cmd install --include=dev --no-save --no-fund --no-audit 2>&1 | Out-Null
                if ($LASTEXITCODE -ne 0) { throw "Rollback install failed" }
                & npm.cmd run build 2>&1 | Out-Null
                if ($LASTEXITCODE -ne 0) { throw "Rollback build failed" }
                Restart-Service -Name 'flight-points' -ErrorAction Stop
                if (-not (Wait-OriginServiceReady -Port 3001 -TimeoutSeconds 45)) { throw "Previous service did not start" }
                $health = Invoke-RestMethod 'http://localhost:3001/api/health' -TimeoutSec 10 -ErrorAction Stop
                if ($health.status -ne 'healthy') { throw "Rollback health check failed" }
            } catch {
                throw "Deployment and rollback failed. Review the server: $_"
            }
            throw "Post-deploy smoke test failed. Rolled back to commit $previousCommit."
        }

        # Get current commit hash for status report
        $currentCommit = (& git rev-parse --short HEAD 2>&1).Trim()

        Remove-Item -LiteralPath $PendingDeploy -ErrorAction Stop
        $script:DeploySucceeded = $true
        Write-Log "=== Deployment complete ==="
        Write-DeployStatus -Status 'success' -Message 'Deployment completed successfully' -Commit $currentCommit
    }
    catch {
        $errMsg = "$_"
        Write-Log "ERROR during deployment: $errMsg"
        Write-DeployStatus -Status 'failed' -Message 'Auto-deploy failed' -ErrorDetails $errMsg
        Send-DeployFailureEmail -ErrorMessage $errMsg
    }
    finally {
        Pop-Location
    }
}

function Test-NewCommits {
    Push-Location $ProjectDir
    try {
        if (-not (Resolve-GitIndexLock)) {
            return $false
        }

        # Fetch latest from remote
        & git fetch origin $Branch 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Git fetch failed" }

        $localHash = (& git rev-parse HEAD 2>&1).Trim()
        $remoteHash = (& git rev-parse "origin/$Branch" 2>&1).Trim()

        if (Test-Path -LiteralPath $PendingDeploy) {
            # Retry failed deployments without restarting the service on every poll.
            $pending = Get-Item -LiteralPath $PendingDeploy
            if ((Get-Content -LiteralPath $PendingDeploy -TotalCount 1) -eq $remoteHash -and
                $pending.LastWriteTime -gt (Get-Date).AddMinutes(-30)) {
                Write-Log "Deployment pending. Automatic retries are spaced 30 minutes apart."
                return $false
            }
            return $true
        }
        if ($localHash -ne $remoteHash) {
            Write-Log "New commits detected (local: $($localHash.Substring(0,7)) -> remote: $($remoteHash.Substring(0,7)))"
            return $true
        }
        return $false
    }
    catch {
        Write-Log "ERROR checking for commits: $_"
        return $false
    }
    finally {
        Pop-Location
    }
}

# --- Main ---
Write-Log "============================================"
Write-Log "Auto-deploy started with adaptive polling."
Write-Log "  Project : $ProjectDir"
Write-Log "  Branch  : $Branch"
Write-Log "  Schedule: burst(30s/30min) -> cooldown(1min/30min) -> normal(2min)"
Write-Log "            idle after 7 days (1hr) indefinitely"
Write-Log "============================================"

# A manual rebuild must also work after Pull, while the watcher is sleeping.
if ($RunOnce) {
    Invoke-Deploy
    if (-not $script:DeploySucceeded) { exit 1 }
    exit 0
}

if (-not (Acquire-SingleInstance)) {
    exit 0
}

# Initial deploy check on startup
if (Test-NewCommits) {
    Invoke-Deploy
    Enter-HeightenedMode
} else {
    Write-Log "No immediate deployment. Starting in NORMAL mode."
}


# Continuous loop with adaptive intervals
$script:CheckCount = 0
$script:LastHeartbeat = Get-Date

while ($true) {
    $interval = Get-CurrentInterval

    Start-Sleep -Seconds $interval

    try {
        $script:CheckCount++
        Write-Log "CHECK #$($script:CheckCount) ($($script:Mode.ToUpper()) mode, interval $($interval)s)"

        if (Test-NewCommits) {
            Invoke-Deploy
            Enter-HeightenedMode  # Reset to burst mode on every new commit
        } else {
            # Periodic heartbeat so the monitor knows we're alive
            $sinceHeartbeat = ((Get-Date) - $script:LastHeartbeat).TotalMinutes
            $heartbeatInterval = switch ($script:Mode) {
                'burst'    { 5 }    # every 5 min during burst
                'cooldown' { 10 }   # every 10 min during cooldown
                'normal'   { 30 }   # every 30 min during normal
                'idle'     { 120 }  # every 2 hrs during idle
                default    { 30 }
            }
            if ($sinceHeartbeat -ge $heartbeatInterval) {
                Write-Log "Heartbeat: $($script:Mode.ToUpper()) mode, checked $($script:CheckCount) times, no new commits. Next check in $($interval)s."
                $script:LastHeartbeat = Get-Date
                $script:CheckCount = 0
            }
        }
    }
    catch {
        Write-Log "ERROR in check loop: $_"
    }
}
