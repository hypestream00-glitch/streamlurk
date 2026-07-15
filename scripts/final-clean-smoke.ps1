param(
  [string]$Installer = 'C:\Users\Administrador\Desktop\streamlurk\apps\desktop\dist\StreamLurk-0.1.102-x64.exe'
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
    try {
      [void]$proc.CloseMainWindow()
    } catch {}
  }

  $closed = Wait-Until { -not (Get-Process StreamLurk -ErrorAction SilentlyContinue) } 7000
  if (-not $closed) {
    Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    [void](Wait-Until { -not (Get-Process StreamLurk -ErrorAction SilentlyContinue) } 4000)
  }
}

$base = 'C:\Users\Administrador\AppData\Local\Programs\@streamlurkdesktop'
$exe = Join-Path $base 'StreamLurk.exe'
$un = Join-Path $base 'Uninstall StreamLurk.exe'
$userData = 'C:\Users\Administrador\AppData\Roaming\@streamlurk\desktop'
$boot = Join-Path $userData 'logs\boot.log'
$diagGlob = Join-Path $env:USERPROFILE 'Desktop\StreamLurk-diagnostics-*.json'
$selftestOut = Join-Path $env:TEMP 'streamlurk-login-selftest.json'

$bootSnapshots = New-Object System.Collections.Generic.List[string]

Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $un) {
  Start-Process -FilePath $un -ArgumentList '/S' -PassThru -Wait | Out-Null
}
Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $userData) {
  Remove-Item $userData -Recurse -Force -ErrorAction SilentlyContinue
}

$install = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru -Wait
$installed = Test-Path $exe
$version = $null
if ($installed) {
  $version = (Get-Item $exe).VersionInfo.ProductVersion
}

if (Test-Path $boot) { Remove-Item $boot -Force }
if ($installed) { Start-Process -FilePath $exe | Out-Null }
$opened = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
$dashboard = Wait-Until {
  if (-not (Test-Path $boot)) { return $false }
  (Get-Content $boot -Raw) -match 'dashboard ready'
} 25000

$preloadReady = Wait-Until {
  if (-not (Test-Path $boot)) { return $false }
  (Get-Content $boot -Raw) -match 'Renderer carregado'
} 25000

if (Test-Path $boot) { $bootSnapshots.Add((Get-Content $boot -Raw)) }

if (Test-Path $boot) { Remove-Item $boot -Force }
Start-Process 'streamlurk://auth/kick/callback?code=smoke_open&state=smoke_open' | Out-Null
$callbackOpen = Wait-Until {
  if (-not (Test-Path $boot)) { return $false }
  $raw = Get-Content $boot -Raw
  ($raw -match 'DEEP_LINK.*source=second-instance' -or $raw -match 'DEEP_LINK.*source=open-url')
} 15000

if (Test-Path $boot) { $bootSnapshots.Add((Get-Content $boot -Raw)) }

Stop-AppGracefully
if (Test-Path $boot) { Remove-Item $boot -Force }
Start-Process 'streamlurk://auth/kick/callback?code=smoke_closed&state=smoke_closed' | Out-Null
$callbackClosedStart = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
$callbackClosed = Wait-Until {
  if (-not (Test-Path $boot)) { return $false }
  $raw = Get-Content $boot -Raw
  ($raw -match 'DEEP_LINK.*source=startup-argv' -or $raw -match 'DEEP_LINK.*source=initial-argv')
} 15000

if (Test-Path $boot) { $bootSnapshots.Add((Get-Content $boot -Raw)) }

if (Test-Path $selftestOut) { Remove-Item $selftestOut -Force }
$env:STREAMLURK_SELFTEST_KICK_IPC = '1'
$env:STREAMLURK_SELFTEST_OUTPUT = $selftestOut
Stop-AppGracefully
Start-Process -FilePath $exe | Out-Null
$selftestReady = Wait-Until { Test-Path $selftestOut } 30000
$selftestOk = $false
if ($selftestReady) {
  try {
    $sj = Get-Content $selftestOut -Raw | ConvertFrom-Json
    $selftestOk = [bool]$sj.ok
  } catch {
    $selftestOk = $false
  }
}
Remove-Item Env:STREAMLURK_SELFTEST_KICK_IPC -ErrorAction SilentlyContinue
Remove-Item Env:STREAMLURK_SELFTEST_OUTPUT -ErrorAction SilentlyContinue

if (Test-Path $boot) { $bootSnapshots.Add((Get-Content $boot -Raw)) }

Stop-AppGracefully
if ($installed) { Start-Process -FilePath $exe | Out-Null }
$reopen = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000

Get-ChildItem $diagGlob -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if ($installed) { Start-Process -FilePath $exe -ArgumentList '--diagnostics' | Out-Null }
$diagReady = Wait-Until { (Get-ChildItem $diagGlob -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0 } 30000
$diagFile = $null
$diagCore = $false
if ($diagReady) {
  $diagFile = (Get-ChildItem $diagGlob | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
  try {
    $dj = Get-Content $diagFile -Raw | ConvertFrom-Json
    $diagCore = [bool]($dj.app -and $dj.runtime -and $dj.protocol -and $dj.connectivity -and $dj.lastErrors)
  } catch {
    $diagCore = $false
  }
}

$rawBoot = ''
if (Test-Path $boot) { $rawBoot = Get-Content $boot -Raw }
$bootSnapshots.Add($rawBoot)
$joinedBoot = ($bootSnapshots -join "`n---SNAPSHOT---`n")

$hasCrash = ($joinedBoot -match 'render-process-gone=crashed' -or $joinedBoot -match 'child-process-gone=GPU:crashed' -or $joinedBoot -match 'startup error=')
$hasWhiteScreenSignal = ($joinedBoot -match 'did-fail-load' -or $joinedBoot -match 'preload-error' -or $joinedBoot -match 'ERR_REQUIRE_ESM')
$noUnhandled = -not ($joinedBoot -match 'unhandledRejection|uncaughtException')

[pscustomobject]@{
  installExit = $install.ExitCode
  installed = $installed
  version = $version
  opens = $opened
  rendererStarts = $preloadReady
  preloadStarts = $preloadReady
  loginKick = $selftestOk
  callbackOpen = $callbackOpen
  callbackClosedStart = $callbackClosedStart
  callbackClosedHandled = $callbackClosed
  dashboard = $dashboard
  sessionReopen = $reopen
  diagnostics = $diagReady
  diagnosticsCore = $diagCore
  protocolRegistered = (Test-Path 'Registry::HKEY_CLASSES_ROOT\streamlurk')
  noCrash = -not $hasCrash
  noWhiteScreen = -not $hasWhiteScreenSignal
  noUnexpectedExit = $noUnhandled
  diagnosticsFile = $diagFile
} | ConvertTo-Json -Depth 5
