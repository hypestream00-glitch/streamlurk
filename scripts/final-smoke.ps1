$installer = 'C:\Users\Administrador\Desktop\streamlurk\apps\desktop\dist\StreamLurk-0.1.102-x64.exe'
$base = 'C:\Users\Administrador\AppData\Local\Programs\@streamlurkdesktop'
$exe = Join-Path $base 'StreamLurk.exe'
$un = Join-Path $base 'Uninstall StreamLurk.exe'
$boot = 'C:\Users\Administrador\AppData\Roaming\@streamlurk\desktop\logs\boot.log'
$diagGlob = Join-Path $env:USERPROFILE 'Desktop\StreamLurk-diagnostics-*.json'
$protocolKey = 'Registry::HKEY_CLASSES_ROOT\streamlurk'

function Wait-Cond($timeoutMs, [scriptblock]$cond){
  $sw=[System.Diagnostics.Stopwatch]::StartNew()
  while($sw.ElapsedMilliseconds -lt $timeoutMs){ if(& $cond){ return $true } }
  return $false
}

Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $un) { Start-Process -FilePath $un -ArgumentList '/S' -PassThru -Wait | Out-Null }
$ins = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait
$installed = Test-Path $exe
$version = $null
if ($installed) { $version = (Get-Item $exe).VersionInfo.ProductVersion }

if (Test-Path $boot) { Remove-Item $boot -Force }
if ($installed) { Start-Process -FilePath $exe | Out-Null }
$dashboardReady = Wait-Cond 22000 { if(Test-Path $boot){ (Get-Content $boot -Raw) -match 'dashboard ready' } else { $false } }
$hadUnhandled = $false
if (Test-Path $boot) { $hadUnhandled = ((Get-Content $boot -Raw) -match 'unhandledRejection|uncaughtException|startup error') }

if (Test-Path $boot) { Remove-Item $boot -Force }
Start-Process 'streamlurk://auth/kick/callback?code=z_open&state=s_open' | Out-Null
$callbackOpen = Wait-Cond 12000 { if(Test-Path $boot){ $raw=Get-Content $boot -Raw; ($raw -match 'DEEP_LINK.*source=second-instance' -or $raw -match 'DEEP_LINK.*source=open-url') } else { $false } }

Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if (Test-Path $boot) { Remove-Item $boot -Force }
Start-Process 'streamlurk://auth/kick/callback?code=z_closed&state=s_closed' | Out-Null
$callbackClosedStart = Wait-Cond 18000 { Get-Process StreamLurk -ErrorAction SilentlyContinue }
$callbackClosedHandled = Wait-Cond 18000 { if(Test-Path $boot){ $raw=Get-Content $boot -Raw; ($raw -match 'DEEP_LINK.*source=startup-argv' -or $raw -match 'DEEP_LINK.*source=initial-argv') } else { $false } }

Get-ChildItem $diagGlob -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Get-Process StreamLurk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
if ($installed) { Start-Process -FilePath $exe -ArgumentList '--diagnostics' | Out-Null }
$diagFile = $null
$diagReady = Wait-Cond 25000 {
  $f = Get-ChildItem $diagGlob -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($f) { $script:diagFile = $f.FullName; return $true }
  return $false
}

$result = [ordered]@{
  installExit = $ins.ExitCode
  installed = $installed
  version = $version
  dashboardReady = $dashboardReady
  unhandledOrStartupErrorInBoot = $hadUnhandled
  callbackOpen = $callbackOpen
  callbackClosedStart = $callbackClosedStart
  callbackClosedHandled = $callbackClosedHandled
  diagnosticsGenerated = $diagReady
  diagnosticsFile = $diagFile
  protocolRegistered = (Test-Path $protocolKey)
}

$result | ConvertTo-Json -Depth 4
