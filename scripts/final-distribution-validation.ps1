param(
  [string]$PreviousInstaller = 'C:\Users\Administrador\Desktop\streamlurk\apps\desktop\dist\StreamLurk-0.1.101-x64.exe',
  [string]$CurrentInstaller = 'C:\Users\Administrador\Desktop\streamlurk\apps\desktop\dist\StreamLurk-0.1.102-x64.exe'
)

$ErrorActionPreference = 'SilentlyContinue'

function Wait-Until([scriptblock]$Condition, [int]$TimeoutMs) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    if (& $Condition) {
      return $true
    }
  }
  return $false
}

function Get-InstallCandidates {
  $roots = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\StreamLurk\StreamLurk.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\@streamlurkdesktop\StreamLurk.exe')
  )
  return $roots | Where-Object { Test-Path $_ }
}

function Get-InstalledExe {
  $candidates = Get-InstallCandidates
  if ($candidates.Count -gt 0) {
    return $candidates[0]
  }

  $scan = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Programs') -Directory | Where-Object { $_.Name -match 'streamlurk' }
  foreach ($dir in $scan) {
    $exe = Join-Path $dir.FullName 'StreamLurk.exe'
    if (Test-Path $exe) {
      return $exe
    }
  }

  return $null
}

function Get-Uninstaller($exePath) {
  if (-not $exePath) { return $null }
  $dir = Split-Path -Parent $exePath
  $candidate1 = Join-Path $dir 'Uninstall StreamLurk.exe'
  $candidate2 = Join-Path $dir '__uninstaller-nsis-StreamLurk.exe'
  if (Test-Path $candidate1) { return $candidate1 }
  if (Test-Path $candidate2) { return $candidate2 }
  return $null
}

function Stop-App {
  Get-Process StreamLurk | Stop-Process -Force
}

$userData = Join-Path $env:APPDATA '@streamlurk\desktop'
$bootLog = Join-Path $userData 'logs\boot.log'
$diagPattern = Join-Path $env:USERPROFILE 'Desktop\StreamLurk-diagnostics-*.json'
$protocolKey = 'Registry::HKEY_CLASSES_ROOT\streamlurk'
$startMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\StreamLurk.lnk'
$desktopLnk = Join-Path $env:USERPROFILE 'Desktop\StreamLurk.lnk'

Stop-App
$existingExe = Get-InstalledExe
$existingUninstall = Get-Uninstaller $existingExe
if ($existingUninstall) {
  Start-Process -FilePath $existingUninstall -ArgumentList '/S' -PassThru -Wait | Out-Null
}
Stop-App
if (Test-Path $userData) {
  Remove-Item $userData -Recurse -Force
}

$installPrevExit = $null
if (Test-Path $PreviousInstaller) {
  $p = Start-Process -FilePath $PreviousInstaller -ArgumentList '/S' -PassThru -Wait
  $installPrevExit = $p.ExitCode
}

$prevExe = Get-InstalledExe
$prevVersion = $null
if ($prevExe -and (Test-Path $prevExe)) {
  $prevVersion = (Get-Item $prevExe).VersionInfo.ProductVersion
}

$updateExit = $null
if (Test-Path $CurrentInstaller) {
  $u = Start-Process -FilePath $CurrentInstaller -ArgumentList '/S' -PassThru -Wait
  $updateExit = $u.ExitCode
}

$currentExe = Get-InstalledExe
$currentVersion = $null
if ($currentExe -and (Test-Path $currentExe)) {
  $currentVersion = (Get-Item $currentExe).VersionInfo.ProductVersion
}

Stop-App
if (Test-Path $bootLog) { Remove-Item $bootLog -Force }
if ($currentExe) { Start-Process -FilePath $currentExe }
$firstOpen = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
$dashboardReady = Wait-Until {
  if (-not (Test-Path $bootLog)) { return $false }
  (Get-Content $bootLog -Raw) -match 'dashboard ready'
} 20000

$shortcutUsed = $null
$openByShortcut = $false
Stop-App
if (Test-Path $startMenuLnk) {
  $shortcutUsed = $startMenuLnk
  Start-Process -FilePath $startMenuLnk
  $openByShortcut = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
} elseif (Test-Path $desktopLnk) {
  $shortcutUsed = $desktopLnk
  Start-Process -FilePath $desktopLnk
  $openByShortcut = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
}

$protocolRegisteredAfterUpdate = Test-Path $protocolKey

if (Test-Path $bootLog) { Remove-Item $bootLog -Force }
if (-not (Get-Process StreamLurk -ErrorAction SilentlyContinue) -and $currentExe) {
  Start-Process -FilePath $currentExe | Out-Null
  [void](Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 10000)
}
Start-Process 'streamlurk://auth/kick/callback?code=test_open&state=state_open'
$callbackOpen = Wait-Until {
  if (-not (Test-Path $bootLog)) { return $false }
  $c = Get-Content $bootLog -Raw
  ($c -match 'DEEP_LINK.*source=second-instance' -or $c -match 'DEEP_LINK.*source=open-url')
} 15000

Stop-App
if (Test-Path $bootLog) { Remove-Item $bootLog -Force }
Start-Process 'streamlurk://auth/kick/callback?code=test_closed&state=state_closed'
$callbackClosedStart = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
$callbackClosedHandled = Wait-Until {
  if (-not (Test-Path $bootLog)) { return $false }
  $c = Get-Content $bootLog -Raw
  ($c -match 'DEEP_LINK.*source=startup-argv' -or $c -match 'DEEP_LINK.*source=initial-argv')
} 15000

$loginSelftestFile = Join-Path $env:TEMP 'streamlurk-login-selftest.json'
if (Test-Path $loginSelftestFile) { Remove-Item $loginSelftestFile -Force }
$env:STREAMLURK_SELFTEST_KICK_IPC = '1'
$env:STREAMLURK_SELFTEST_OUTPUT = $loginSelftestFile
Stop-App
if ($currentExe) { Start-Process -FilePath $currentExe }
$loginSelftestReady = Wait-Until { Test-Path $loginSelftestFile } 30000
$loginSelftestRaw = $null
$loginSelftestOk = $false
if ($loginSelftestReady) {
  $loginSelftestRaw = Get-Content $loginSelftestFile -Raw
  try {
    $loginSelftestJson = $loginSelftestRaw | ConvertFrom-Json
    $loginSelftestOk = [bool]$loginSelftestJson.ok
  } catch {
    $loginSelftestOk = $false
  }
}
Remove-Item Env:STREAMLURK_SELFTEST_KICK_IPC -ErrorAction SilentlyContinue
Remove-Item Env:STREAMLURK_SELFTEST_OUTPUT -ErrorAction SilentlyContinue

Stop-App
if ($currentExe) { Start-Process -FilePath $currentExe }
$reopen = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000

Get-ChildItem $diagPattern | Remove-Item -Force -ErrorAction SilentlyContinue
Stop-App
if ($currentExe) { Start-Process -FilePath $currentExe -ArgumentList '--diagnostics' }
$diagReady = Wait-Until { (Get-ChildItem $diagPattern -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0 } 25000
$diagFile = $null
if ($diagReady) {
  $diagFile = (Get-ChildItem $diagPattern | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}

$normalFlowErrors = @()
if (Test-Path $bootLog) {
  $normalFlowErrors = Get-Content $bootLog | Where-Object { $_ -match 'error|exception|unhandled|failed' } | Select-Object -Last 25
}

Stop-App
$uninstaller = Get-Uninstaller $currentExe
$uninstallExit = $null
$uninstalled = $false
if ($uninstaller) {
  $un = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait
  $uninstallExit = $un.ExitCode
}
$afterUninstallExe = Get-InstalledExe
$uninstalled = -not [bool]$afterUninstallExe

$reinstallExit = $null
if (Test-Path $CurrentInstaller) {
  $r = Start-Process -FilePath $CurrentInstaller -ArgumentList '/S' -PassThru -Wait
  $reinstallExit = $r.ExitCode
}
$reinstalledExe = Get-InstalledExe
$reinstalled = [bool]$reinstalledExe
$protocolRegisteredAfterReinstall = Test-Path $protocolKey

$result = [ordered]@{
  previousInstaller = $PreviousInstaller
  currentInstaller = $CurrentInstaller
  previousInstallExitCode = $installPrevExit
  previousInstalledVersion = $prevVersion
  updateInstallExitCode = $updateExit
  updatedVersion = $currentVersion
  installation = [ordered]@{
    firstOpenProcess = $firstOpen
    dashboardReady = $dashboardReady
    openByShortcut = $openByShortcut
    shortcutUsed = $shortcutUsed
  }
  login = [ordered]@{
    selftestKickAuthStart = $loginSelftestOk
    selftestRaw = $loginSelftestRaw
    fullInteractiveKickLogin = 'NOT_AUTOMATED'
  }
  callback = [ordered]@{
    appOpen = $callbackOpen
    appClosedProcessStart = $callbackClosedStart
    appClosedHandled = $callbackClosedHandled
  }
  sessionPersistence = [ordered]@{
    reopenProcess = $reopen
  }
  diagnostics = [ordered]@{
    generated = $diagReady
    file = $diagFile
  }
  protocol = [ordered]@{
    registeredAfterUpdate = $protocolRegisteredAfterUpdate
    registeredAfterReinstall = $protocolRegisteredAfterReinstall
  }
  uninstall = [ordered]@{
    uninstallExitCode = $uninstallExit
    appRemoved = $uninstalled
  }
  reinstall = [ordered]@{
    reinstallExitCode = $reinstallExit
    appPresent = $reinstalled
  }
  normalFlowLogErrors = $normalFlowErrors
}

$result | ConvertTo-Json -Depth 6
