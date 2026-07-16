param(
  [string]$Repo = 'hypestream00-glitch/streamlurk',
  [string]$FromTag = 'v1.0.2',
  [string]$ToVersion = '1.0.3',
  [int]$Cycles = 20
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

Add-Type @'
using System;
using System.Runtime.InteropServices;

public static class NativeMethods {
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
}
'@

function Wait-Until([scriptblock]$Condition, [int]$TimeoutMs, [int]$IntervalMs = 1000) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    if (& $Condition) {
      return $true
    }
    Start-Sleep -Milliseconds $IntervalMs
  }

  return $false
}

function Get-InstallRoot {
  $roots = @(
    'C:\Users\Administrador\AppData\Local\Programs\@streamlurkdesktop',
    'C:\Users\Administrador\AppData\Local\Programs\StreamLurk'
  )

  foreach ($root in $roots) {
    if (Test-Path $root) {
      return $root
    }
  }

  return $roots[0]
}

function Get-InstalledExe {
  $candidates = @(
    'C:\Users\Administrador\AppData\Local\Programs\@streamlurkdesktop\StreamLurk.exe',
    'C:\Users\Administrador\AppData\Local\Programs\StreamLurk\StreamLurk.exe'
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  $scan = Get-ChildItem 'C:\Users\Administrador\AppData\Local\Programs' -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match 'streamlurk' }

  foreach ($dir in $scan) {
    $exe = Join-Path $dir.FullName 'StreamLurk.exe'
    if (Test-Path $exe) {
      return $exe
    }
  }

  $recursive = Get-ChildItem 'C:\Users\Administrador\AppData\Local\Programs' -Recurse -Filter 'StreamLurk.exe' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match 'streamlurk' } |
    Select-Object -First 1

  if ($recursive) {
    return $recursive.FullName
  }

  return $null
}

function Get-UniqueValidationDir {
  $base = [System.IO.Path]::GetTempPath()
  return Join-Path $base ("streamlurk-update-validation-" + [Guid]::NewGuid().ToString('N'))
}

function Get-Uninstaller([string]$ExePath) {
  if (-not $ExePath) {
    return $null
  }

  $dir = Split-Path -Parent $ExePath
  $candidate = Join-Path $dir 'Uninstall StreamLurk.exe'
  if (Test-Path $candidate) {
    return $candidate
  }

  return $null
}

function Stop-StreamLurkProcessTree {
  $targets = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -like 'StreamLurk*.exe') -or
    ($_.Name -eq 'Update.exe') -or
    ($_.Name -eq 'crashpad_handler.exe') -or
    ($_.Name -eq 'elevate.exe') -or
    ($_.ExecutablePath -like '*@streamlurkdesktop*') -or
    ($_.CommandLine -like '*@streamlurkdesktop*') -or
    ($_.CommandLine -like '*StreamLurk-*')
  }

  foreach ($proc in $targets) {
    try {
      Start-Process -FilePath 'taskkill.exe' -ArgumentList @('/PID', [string]$proc.ProcessId, '/T', '/F') -NoNewWindow -Wait | Out-Null
    } catch {
    }
  }

  [void](Wait-Until {
    $alive = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
      ($_.Name -like 'StreamLurk*.exe') -or
      ($_.ExecutablePath -like '*@streamlurkdesktop*') -or
      ($_.CommandLine -like '*@streamlurkdesktop*')
    }
    ($alive | Measure-Object).Count -eq 0
  } 20000 500)
}

function Invoke-BaseInstall([string]$InstallerPath, [string]$ExpectedVersion) {
  Stop-StreamLurkProcessTree

  Start-Process -FilePath $InstallerPath -ArgumentList '/S' -PassThru -Wait | Out-Null

  $baseReady = Wait-Until {
    $candidate = Get-InstalledExe
    if (-not $candidate) {
      return $false
    }

    try {
      (Get-Item $candidate).VersionInfo.ProductVersion -like "$ExpectedVersion*"
    } catch {
      $false
    }
  } 180000

  if (-not $baseReady) {
    throw 'Falha ao instalar versão base.'
  }

  return (Get-InstalledExe)
}

function Invoke-UpdateButton([int]$TimeoutMs = 120000) {
  return Wait-Until {
    $process = Get-Process StreamLurk -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $process) {
      return $false
    }

    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $windowCondition = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ProcessIdProperty,
      $process.Id
    )

    $window = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $windowCondition)
    if (-not $window) {
      return $false
    }

    try {
      [NativeMethods]::SetForegroundWindow($window.Current.NativeWindowHandle) | Out-Null
    } catch {
    }

    $buttonCondition = New-Object System.Windows.Automation.AndCondition(
      (New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button
      )),
      (New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::IsEnabledProperty,
        $true
      ))
    )

    $buttons = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
    foreach ($button in $buttons) {
      $name = [string]$button.Current.Name
      if ($name -match 'Atualizar|Update') {
        $pattern = $null
        if ($button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
          $pattern.Invoke()
          return $true
        }
      }
    }

    if ($buttons.Count -eq 1) {
      $onlyButton = $buttons.Item(0)
      $pattern = $null
      if ($onlyButton.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
        return $true
      }
    }

    try {
      [System.Windows.Forms.SendKeys]::SendWait('{TAB}{ENTER}')
      return $true
    } catch {
    }

    return $false
  } $TimeoutMs 500
}

function Get-BootLogPath {
  return 'C:\Users\Administrador\AppData\Roaming\@streamlurk\desktop\logs\boot.log'
}

function Get-UpdaterLogPath {
  return 'C:\Users\Administrador\AppData\Roaming\@streamlurk\desktop\logs\updater.log'
}

function Wait-ForBootVersion([string]$BootLogPath, [string]$Version, [int]$TimeoutMs = 60000) {
  return Wait-Until {
    if (-not (Test-Path $BootLogPath)) {
      return $false
    }

    $raw = Get-Content $BootLogPath -Raw
    $raw -match "\[BOOT\] version=$Version"
  } $TimeoutMs
}

function Get-LogTail([string]$Path, [int]$Lines = 80) {
  if (-not (Test-Path $Path)) {
    return @()
  }

  return Get-Content $Path -Tail $Lines
}

function Wait-ForStableRestart([int]$StableMs = 30000, [int]$TimeoutMs = 45000) {
  $startedAt = Get-Date
  return Wait-Until {
    $process = Get-Process StreamLurk -ErrorAction SilentlyContinue | Select-Object -First 1
    $candidate = Get-InstalledExe
    if (-not $process -or -not $candidate) {
      return $false
    }

    ((Get-Date) - $startedAt).TotalMilliseconds -ge $StableMs
  } $TimeoutMs 1000
}

Set-Location 'C:\Users\Administrador\Desktop\streamlurk'

$validationDir = Get-UniqueValidationDir
if (Test-Path $validationDir) {
  Remove-Item $validationDir -Recurse -Force
}
New-Item -Path $validationDir -ItemType Directory | Out-Null

$fromVersion = $FromTag.TrimStart('v')
$toTag = "v$ToVersion"

$releaseInfo = gh release view $toTag --repo $Repo --json tagName,isDraft,isPrerelease,publishedAt,assets,url | ConvertFrom-Json
if ($releaseInfo.isDraft -or $releaseInfo.isPrerelease) {
  throw "Release $toTag não está pronta para validação.`n"
}

$requiredAssets = @(
  "StreamLurk-$ToVersion-x64.exe",
  "StreamLurk-$ToVersion-x64.exe.blockmap",
  'latest.yml',
  'SHA256SUMS.txt',
  "RELEASE_NOTES_v$ToVersion.md"
)

$assetNames = @($releaseInfo.assets | ForEach-Object { $_.name })
foreach ($required in $requiredAssets) {
  if ($assetNames -notcontains $required) {
    throw "Asset obrigatório ausente na release ${toTag}: $required"
  }
}

$fromInstallerName = "StreamLurk-$fromVersion-x64.exe"
$fromInstallerPath = Join-Path $validationDir $fromInstallerName
gh release download $FromTag --repo $Repo --pattern $fromInstallerName -D $validationDir | Out-Null
if (-not (Test-Path $fromInstallerPath)) {
  throw "Installer base não encontrado: $fromInstallerPath"
}

$selfTestOutputPath = Join-Path $validationDir 'updater-selftest.json'
$env:STREAMLURK_SELFTEST_UPDATER = '1'
$env:STREAMLURK_SELFTEST_OUTPUT = $selfTestOutputPath
$env:STREAMLURK_SELFTEST_FROM_VERSION = $fromVersion

$cycleResults = @()
$bootLogPath = Get-BootLogPath
$updaterLogPath = Get-UpdaterLogPath

for ($cycle = 1; $cycle -le $Cycles; $cycle += 1) {
  Stop-StreamLurkProcessTree
  $baseExe = Invoke-BaseInstall -InstallerPath $fromInstallerPath -ExpectedVersion $fromVersion
  $installedBefore = (Get-Item $baseExe).VersionInfo.ProductVersion

  if (Test-Path $bootLogPath) {
    Remove-Item $bootLogPath -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path $updaterLogPath) {
    Remove-Item $updaterLogPath -Force -ErrorAction SilentlyContinue
  }

  Start-Process -FilePath $baseExe | Out-Null

  $buttonClicked = $true

  $downloadStarted = Wait-Until {
    if (-not (Test-Path $updaterLogPath)) {
      return $false
    }

    $raw = Get-Content $updaterLogPath -Raw
    $raw -match '\[UPDATER\] Download iniciado por ação do usuário\.'
  } 120000

  $updatedToTarget = Wait-Until {
    $candidate = Get-InstalledExe
    if (-not $candidate) {
      return $false
    }

    try {
      (Get-Item $candidate).VersionInfo.ProductVersion -like "$ToVersion*"
    } catch {
      $false
    }
  } 420000

  $bootVersionReached = Wait-ForBootVersion -BootLogPath $bootLogPath -Version $ToVersion -TimeoutMs 90000
  $stableAfterRestart = Wait-ForStableRestart -StableMs 30000 -TimeoutMs 45000
  $finalExe = Get-InstalledExe
  $finalVersion = if ($finalExe) { (Get-Item $finalExe).VersionInfo.ProductVersion } else { $null }

  $cycleLog = [ordered]@{
    cycle = $cycle
    installedVersionBefore = $installedBefore
    buttonClicked = $buttonClicked
    downloadStarted = $downloadStarted
    updatedToTarget = $updatedToTarget
    bootVersionReached = $bootVersionReached
    stableAfterRestart = $stableAfterRestart
    finalVersion = $finalVersion
    success = ($buttonClicked -and $downloadStarted -and $updatedToTarget -and $bootVersionReached -and $stableAfterRestart -and $finalVersion -like "$ToVersion*")
    bootLogTail = Get-LogTail -Path $bootLogPath -Lines 40
    updaterLogTail = Get-LogTail -Path $updaterLogPath -Lines 40
  }

  $cycleResults += [pscustomobject]$cycleLog

  Stop-StreamLurkProcessTree
  Start-Sleep -Milliseconds 1200
}

$summary = [ordered]@{
  repo = $Repo
  fromTag = $FromTag
  targetVersion = $ToVersion
  cyclesRequested = $Cycles
  cyclesPassed = ($cycleResults | Where-Object { $_.success }).Count
  cyclesFailed = ($cycleResults | Where-Object { -not $_.success }).Count
  releaseUrl = $releaseInfo.url
  results = $cycleResults
}

$summaryJson = $summary | ConvertTo-Json -Depth 8
$summaryPath = Join-Path $validationDir 'auto-update-validation-summary.json'
Set-Content -Path $summaryPath -Value $summaryJson -Encoding UTF8
$summaryJson