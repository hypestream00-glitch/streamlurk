param(
  [string]$Repo = 'hypestream00-glitch/streamlurk',
  [string]$FromTag = 'v1.0.2',
  [string]$ToVersion = '1.0.3',
  [int]$Cycles = 20
)

$ErrorActionPreference = 'Stop'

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

function Invoke-BaseInstall([string]$InstallerPath, [string]$ExpectedVersion) {
  Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

  $installRoot = Get-InstallRoot
  if (Test-Path $installRoot) {
    Remove-Item $installRoot -Recurse -Force -ErrorAction SilentlyContinue
  }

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

function Invoke-UpdaterSelfTest([string]$ExePath, [string]$FromVersion, [string]$OutputPath) {
  if (Test-Path $OutputPath) {
    Remove-Item $OutputPath -Force
  }

  $env:STREAMLURK_SELFTEST_UPDATER = '1'
  $env:STREAMLURK_SELFTEST_FROM_VERSION = $FromVersion
  $env:STREAMLURK_SELFTEST_OUTPUT = $OutputPath

  Start-Process -FilePath $ExePath | Out-Null

  $fileReady = Wait-Until { Test-Path $OutputPath } 240000
  Remove-Item Env:STREAMLURK_SELFTEST_UPDATER -ErrorAction SilentlyContinue
  Remove-Item Env:STREAMLURK_SELFTEST_FROM_VERSION -ErrorAction SilentlyContinue
  Remove-Item Env:STREAMLURK_SELFTEST_OUTPUT -ErrorAction SilentlyContinue

  if (-not $fileReady) {
    throw 'Self-test do updater não gerou saída.'
  }

  return Get-Content $OutputPath -Raw | ConvertFrom-Json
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

Set-Location 'C:\Users\Administrador\Desktop\streamlurk'

$validationDir = 'C:\Users\Administrador\Desktop\streamlurk-update-validation'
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
    throw "Asset obrigatório ausente na release $toTag: $required"
  }
}

$fromInstallerName = "StreamLurk-$fromVersion-x64.exe"
$fromInstallerPath = Join-Path $validationDir $fromInstallerName
gh release download $FromTag --repo $Repo --pattern $fromInstallerName -D $validationDir | Out-Null
if (-not (Test-Path $fromInstallerPath)) {
  throw "Installer base não encontrado: $fromInstallerPath"
}

$cycleResults = @()
$bootLogPath = Get-BootLogPath
$updaterLogPath = Get-UpdaterLogPath
$selftestOutput = Join-Path $validationDir 'streamlurk-updater-selftest.json'

for ($cycle = 1; $cycle -le $Cycles; $cycle += 1) {
  $baseExe = Invoke-BaseInstall -InstallerPath $fromInstallerPath -ExpectedVersion $fromVersion
  $installedBefore = (Get-Item $baseExe).VersionInfo.ProductVersion

  if (Test-Path $bootLogPath) {
    Remove-Item $bootLogPath -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path $updaterLogPath) {
    Remove-Item $updaterLogPath -Force -ErrorAction SilentlyContinue
  }

  $selftest = Invoke-UpdaterSelfTest -ExePath $baseExe -FromVersion $fromVersion -OutputPath $selftestOutput
  $selftestOk = [bool]$selftest.ok
  $selftestStage = $selftest.stage
  $selftestFinalState = $selftest.finalState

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
  $finalExe = Get-InstalledExe
  $finalVersion = if ($finalExe) { (Get-Item $finalExe).VersionInfo.ProductVersion } else { $null }

  $cycleLog = [ordered]@{
    cycle = $cycle
    installedVersionBefore = $installedBefore
    selftestOk = $selftestOk
    selftestStage = $selftestStage
    selftestFinalStatus = if ($selftestFinalState) { $selftestFinalState.status } else { $null }
    updatedToTarget = $updatedToTarget
    bootVersionReached = $bootVersionReached
    finalVersion = $finalVersion
    success = ($selftestOk -and $updatedToTarget -and $bootVersionReached -and $finalVersion -like "$ToVersion*")
    bootLogTail = Get-LogTail -Path $bootLogPath -Lines 40
    updaterLogTail = Get-LogTail -Path $updaterLogPath -Lines 40
  }

  $cycleResults += [pscustomobject]$cycleLog

  Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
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