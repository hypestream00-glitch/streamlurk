param(
  [string]$InstallerPath = 'C:\Users\Administrador\Desktop\streamlurk\apps\desktop\dist\StreamLurk-0.1.102-x64.exe'
)

$ErrorActionPreference = 'SilentlyContinue'

$startMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\StreamLurk.lnk'
$desktopLnk = Join-Path $env:USERPROFILE 'Desktop\StreamLurk.lnk'
$candidateInstallDirs = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\StreamLurk'),
  (Join-Path $env:LOCALAPPDATA 'Programs\@streamlurkdesktop')
)
$userData = Join-Path $env:APPDATA '@streamlurk\desktop'
$bootLog = Join-Path $userData 'logs\boot.log'
$sessionFile = Join-Path $userData 'kick-session.json'
$diagPattern = Join-Path $env:USERPROFILE 'Desktop\StreamLurk-diagnostics-*.json'

function Wait-Until([scriptblock]$Condition, [int]$TimeoutMs) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    if (& $Condition) {
      return $true
    }
  }
  return $false
}

function Resolve-AppExe {
  foreach ($dir in $candidateInstallDirs) {
    $candidate = Join-Path $dir 'StreamLurk.exe'
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  foreach ($lnk in @($startMenuLnk, $desktopLnk)) {
    if (-not (Test-Path $lnk)) { continue }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($lnk)
    if ($shortcut.TargetPath -and (Test-Path $shortcut.TargetPath)) {
      return $shortcut.TargetPath
    }
  }

  return $null
}

Get-Process StreamLurk | Stop-Process -Force

$installExitCode = $null
if (Test-Path $InstallerPath) {
  $installProc = Start-Process -FilePath $InstallerPath -ArgumentList '/S' -PassThru -Wait
  $installExitCode = $installProc.ExitCode
}
$appExe = Resolve-AppExe
$installed = [bool]$appExe
$installDir = if ($appExe) { Split-Path -Parent $appExe } else { $null }
$uninstaller = if ($installDir) { Join-Path $installDir 'Uninstall StreamLurk.exe' } else { $null }

Get-Process StreamLurk | Stop-Process -Force
if (Test-Path $bootLog) { Remove-Item $bootLog -Force }
if ($installed -and $appExe) {
  Start-Process -FilePath $appExe
}
$openByExe = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000

Get-Process StreamLurk | Stop-Process -Force
$shortcutUsed = $null
$openByShortcut = $false
if (Test-Path $startMenuLnk) {
  $shortcutUsed = $startMenuLnk
  Start-Process -FilePath $startMenuLnk
  $openByShortcut = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
} elseif (Test-Path $desktopLnk) {
  $shortcutUsed = $desktopLnk
  Start-Process -FilePath $desktopLnk
  $openByShortcut = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
}

if (Test-Path $bootLog) { Remove-Item $bootLog -Force }
if (-not (Get-Process StreamLurk -ErrorAction SilentlyContinue) -and $installed -and $appExe) {
  Start-Process -FilePath $appExe | Out-Null
  [void](Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 10000)
}
Start-Process 'streamlurk://auth/kick/callback?code=test_open&state=state_open'
$protocolOpen = Wait-Until {
  if (-not (Test-Path $bootLog)) { return $false }
  $content = Get-Content $bootLog -Raw
  ($content -match 'DEEP_LINK.*source=second-instance' -or $content -match 'DEEP_LINK.*source=open-url')
} 15000

Get-Process StreamLurk | Stop-Process -Force
if (Test-Path $bootLog) { Remove-Item $bootLog -Force }
Start-Process 'streamlurk://auth/kick/callback?code=test_closed&state=state_closed'
$protocolClosed = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
$protocolClosedLog = Wait-Until {
  if (-not (Test-Path $bootLog)) { return $false }
  $content = Get-Content $bootLog -Raw
  ($content -match 'DEEP_LINK.*source=startup-argv' -or $content -match 'DEEP_LINK.*source=initial-argv')
} 15000

$sessionExistsBefore = Test-Path $sessionFile
Get-Process StreamLurk | Stop-Process -Force
if ($installed -and $appExe) {
  Start-Process -FilePath $appExe
}
$reopenProcess = Wait-Until { Get-Process StreamLurk -ErrorAction SilentlyContinue } 15000
$sessionExistsAfter = Test-Path $sessionFile
$reopenKeepsSession = $reopenProcess -and $sessionExistsAfter

Get-ChildItem $diagPattern | Remove-Item -Force -ErrorAction SilentlyContinue
if ($installed -and $appExe) {
  Start-Process -FilePath $appExe -ArgumentList '--diagnostics'
}
$diagReady = Wait-Until { (Get-ChildItem $diagPattern -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0 } 25000
$diagFile = $null
if ($diagReady) {
  $diagFile = (Get-ChildItem $diagPattern | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}

Get-Process StreamLurk | Stop-Process -Force
$uninstallRan = $false
if (Test-Path $uninstaller) {
  Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait | Out-Null
  $uninstallRan = $true
}
$appRemoved = -not (Test-Path $appExe)

$result = [ordered]@{
  installerPath = $InstallerPath
  installExitCode = $installExitCode
  installed = $installed
  appExe = $appExe
  startMenuShortcutExists = (Test-Path $startMenuLnk)
  desktopShortcutExists = (Test-Path $desktopLnk)
  shortcutUsed = $shortcutUsed
  openByExecutable = $openByExe
  openByShortcut = $openByShortcut
  protocolWithAppOpen = $protocolOpen
  protocolWithAppClosedProcessStart = $protocolClosed
  protocolWithAppClosedLog = $protocolClosedLog
  sessionFileBefore = $sessionExistsBefore
  sessionFileAfter = $sessionExistsAfter
  reopenKeepingSession = $reopenKeepsSession
  diagnosticsGenerated = $diagReady
  diagnosticsFile = $diagFile
  uninstallRan = $uninstallRan
  appRemovedAfterUninstall = $appRemoved
}

$result | ConvertTo-Json -Depth 4
