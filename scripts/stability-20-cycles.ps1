param(
  [string]$Installer = 'C:\Users\Administrador\Desktop\streamlurk\apps\desktop\dist\StreamLurk-1.0.0-x64.exe',
  [int]$Cycles = 50
)

$ErrorActionPreference = 'Stop'

function Wait-Until([scriptblock]$Condition, [int]$TimeoutMs) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 120
  }
  return $false
}

function Stop-AppGracefully {
  $procs = Get-Process StreamLurk -ErrorAction SilentlyContinue
  if (-not $procs) { return }

  foreach ($proc in $procs) {
    try { [void]$proc.CloseMainWindow() } catch {}
  }

  $closed = Wait-Until { -not (Get-Process StreamLurk -ErrorAction SilentlyContinue) } 7000
  if (-not $closed) {
    Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    [void](Wait-Until { -not (Get-Process StreamLurk -ErrorAction SilentlyContinue) } 4000)
  }
}

function Read-BootRaw([string]$Path) {
  if (Test-Path $Path) {
    return Get-Content $Path -Raw
  }
  return ''
}

function Get-CrashCounters([string]$Raw) {
  return [ordered]@{
    renderProcessGone = ([regex]::Matches($Raw, 'render-process-gone=')).Count
    childProcessGone = ([regex]::Matches($Raw, 'child-process-gone=')).Count
    gpuCrash = ([regex]::Matches($Raw, 'child-process-gone=GPU:crashed|gpu_process_host\.cc\(1007\)|GPU process exited unexpectedly')).Count
    networkServiceCrash = ([regex]::Matches($Raw, 'Network service crashed|network\.mojom\.NetworkService')).Count
    didFailLoad = ([regex]::Matches($Raw, 'did-fail-load=')).Count
    preloadError = ([regex]::Matches($Raw, 'preload-error=')).Count
  }
}

function Add-CrashCounters($Target, $Increment) {
  $Target.renderProcessGone += [int]$Increment.renderProcessGone
  $Target.childProcessGone += [int]$Increment.childProcessGone
  $Target.gpuCrash += [int]$Increment.gpuCrash
  $Target.networkServiceCrash += [int]$Increment.networkServiceCrash
  $Target.didFailLoad += [int]$Increment.didFailLoad
  $Target.preloadError += [int]$Increment.preloadError
}

function Has-CrashSignals([string]$Raw) {
  return ($Raw -match 'render-process-gone=crashed' -or
    $Raw -match 'child-process-gone=' -or
    $Raw -match 'gpu_process_host\.cc\(1007\)' -or
    $Raw -match 'Network service crashed' -or
    $Raw -match 'did-fail-load=' -or
    $Raw -match 'preload-error=' -or
    $Raw -match 'startup error=')
}

$base = 'C:\Users\Administrador\AppData\Local\Programs\@streamlurkdesktop'
$exe = Join-Path $base 'StreamLurk.exe'
$un = Join-Path $base 'Uninstall StreamLurk.exe'
$userData = 'C:\Users\Administrador\AppData\Roaming\@streamlurk\desktop'
$boot = Join-Path $userData 'logs\boot.log'
$selftestOut = Join-Path $env:TEMP 'streamlurk-login-selftest.json'
$summaryOut = Join-Path $env:TEMP 'streamlurk-50-cycles-summary.json'

Stop-AppGracefully
if (Test-Path $un) {
  Start-Process -FilePath $un -ArgumentList '/S' -PassThru -Wait | Out-Null
}
if (Test-Path $userData) {
  Remove-Item $userData -Recurse -Force -ErrorAction SilentlyContinue
}

$install = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru -Wait

if (-not (Test-Path $exe)) {
  $resolvedExe = Get-ChildItem 'C:\Users\Administrador\AppData\Local\Programs' -Recurse -Filter 'StreamLurk.exe' -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName

  if ($resolvedExe) {
    $exe = $resolvedExe
    $base = Split-Path -Path $resolvedExe -Parent
    $resolvedUninstaller = Join-Path $base 'Uninstall StreamLurk.exe'
    if (Test-Path $resolvedUninstaller) {
      $un = $resolvedUninstaller
    }
  }
}

if (-not (Test-Path $exe)) {
  throw 'Install failed: StreamLurk.exe not found after installation scan.'
}

$cycleResults = @()
$passed = 0
$lastAttemptState = $null
$globalCounters = [ordered]@{
  renderProcessGone = 0
  childProcessGone = 0
  gpuCrash = 0
  networkServiceCrash = 0
  didFailLoad = 0
  preloadError = 0
}

for ($i = 1; $i -le $Cycles; $i++) {
  $cycleOk = $true
  $phase = [ordered]@{}

  if (Test-Path $boot) { Remove-Item $boot -Force }
  Start-Process -FilePath $exe | Out-Null
  $openOk = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
  $dashOk = Wait-Until {
    $raw = Read-BootRaw $boot
    ($raw -match 'dashboard ready') -and ($raw -match 'Renderer carregado')
  } 25000
  $openRaw = Read-BootRaw $boot
  $phase.startup = [ordered]@{
    open = $openOk
    dashboard = $dashOk
    crash = Has-CrashSignals $openRaw
    counters = Get-CrashCounters $openRaw
  }
  Add-CrashCounters $globalCounters $phase.startup.counters
  if (-not $openOk -or -not $dashOk -or (Has-CrashSignals $openRaw)) { $cycleOk = $false }

  Stop-AppGracefully

  if (Test-Path $selftestOut) { Remove-Item $selftestOut -Force }
  if (Test-Path $boot) { Remove-Item $boot -Force }
  $env:STREAMLURK_SELFTEST_KICK_IPC = '1'
  $env:STREAMLURK_SELFTEST_OUTPUT = $selftestOut
  Start-Process -FilePath $exe | Out-Null
  $loginReady = Wait-Until { Test-Path $selftestOut } 30000
  $loginOk = $false
  $attemptState = $null
  if ($loginReady) {
    try {
      $sj = Get-Content $selftestOut -Raw | ConvertFrom-Json
      $loginOk = [bool]$sj.ok
      $attemptState = $sj.state
    } catch {
      $loginOk = $false
    }
  }
  Remove-Item Env:STREAMLURK_SELFTEST_KICK_IPC -ErrorAction SilentlyContinue
  Remove-Item Env:STREAMLURK_SELFTEST_OUTPUT -ErrorAction SilentlyContinue
  [void](Wait-Until { -not (Get-Process StreamLurk -ErrorAction SilentlyContinue) } 12000)

  $loginRaw = Read-BootRaw $boot
  $phase.login = [ordered]@{
    selftest = $loginOk
    crash = Has-CrashSignals $loginRaw
    counters = Get-CrashCounters $loginRaw
  }
  Add-CrashCounters $globalCounters $phase.login.counters
  if (-not $loginOk -or (Has-CrashSignals $loginRaw)) { $cycleOk = $false }

  if ($attemptState) {
    $lastAttemptState = $attemptState
  }

  if (Test-Path $boot) { Remove-Item $boot -Force }
  Start-Process -FilePath $exe | Out-Null
  $reopenOk = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
  $reopenDash = Wait-Until {
    $raw = Read-BootRaw $boot
    ($raw -match 'dashboard ready') -and ($raw -match 'Renderer carregado')
  } 25000
  $reopenRaw = Read-BootRaw $boot
  $phase.reopen = [ordered]@{
    open = $reopenOk
    dashboard = $reopenDash
    crash = Has-CrashSignals $reopenRaw
    counters = Get-CrashCounters $reopenRaw
  }
  Add-CrashCounters $globalCounters $phase.reopen.counters
  if (-not $reopenOk -or -not $reopenDash -or (Has-CrashSignals $reopenRaw)) { $cycleOk = $false }

  Stop-AppGracefully

  if ($cycleOk) { $passed += 1 }

  $cycleResults += [ordered]@{
    cycle = $i
    ok = $cycleOk
    phases = $phase
  }
}

$callbackValidated = $false
$callbackCrash = $false
if ($lastAttemptState) {
  if (Test-Path $boot) { Remove-Item $boot -Force }
  $encodedState = [uri]::EscapeDataString([string]$lastAttemptState)
  Start-Process "streamlurk://auth/kick/callback?code=smoke_callback&state=$encodedState" | Out-Null
  $cbProcess = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
  $cbHandled = Wait-Until {
    $raw = Read-BootRaw $boot
    ($raw -match 'KICK_CALLBACK' -or $raw -match 'DEEP_LINK')
  } 15000
  $cbRaw = Read-BootRaw $boot
  $callbackCrash = Has-CrashSignals $cbRaw
  $callbackCounters = Get-CrashCounters $cbRaw
  Add-CrashCounters $globalCounters $callbackCounters
  $callbackValidated = $cbProcess -and $cbHandled -and (-not $callbackCrash)
  Stop-AppGracefully
}

$strictApproved =
  ($passed -eq $Cycles) -and
  ($globalCounters.renderProcessGone -eq 0) -and
  ($globalCounters.childProcessGone -eq 0) -and
  ($globalCounters.gpuCrash -eq 0) -and
  ($globalCounters.networkServiceCrash -eq 0)

$result = [ordered]@{
  installExit = $install.ExitCode
  cyclesRequested = $Cycles
  cyclesPassed = $passed
  passRate = [math]::Round(($passed / [math]::Max(1, $Cycles)) * 100, 2)
  callbackValidated = $callbackValidated
  callbackCrash = $callbackCrash
  noCrashAllCycles = ($passed -eq $Cycles)
  strictApproved = $strictApproved
  counters = $globalCounters
  details = $cycleResults
}

$result | ConvertTo-Json -Depth 8 | Set-Content -Path $summaryOut -Encoding utf8
Write-Output "SUMMARY_FILE=$summaryOut"
Write-Output ($result | ConvertTo-Json -Depth 4)
