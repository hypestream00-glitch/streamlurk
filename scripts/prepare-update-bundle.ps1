$ErrorActionPreference = 'Stop'

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$desktopPackagePath = Join-Path $root 'apps/desktop/package.json'
$distPath = Join-Path $root 'apps/desktop/dist'

if (-not (Test-Path $desktopPackagePath)) {
  throw "Desktop package.json nao encontrado em $desktopPackagePath"
}

if (-not (Test-Path $distPath)) {
  throw "Pasta dist nao encontrada em $distPath"
}

$desktopPackage = Get-Content $desktopPackagePath | ConvertFrom-Json
$version = [string]$desktopPackage.version

if ([string]::IsNullOrWhiteSpace($version)) {
  throw 'Versao do desktop nao definida em apps/desktop/package.json'
}

$required = @(
  "latest.yml",
  "StreamLurk-$version-x64.exe",
  "StreamLurk-$version-x64.exe.blockmap",
  "StreamLurk-$version-portable.exe"
)

foreach ($name in $required) {
  $filePath = Join-Path $distPath $name
  if (-not (Test-Path $filePath)) {
    throw "Arquivo obrigatorio ausente em dist: $name"
  }
}

$bundleDir = Join-Path $distPath "update-bundle-$version"
if (Test-Path $bundleDir) {
  Remove-Item -Recurse -Force $bundleDir
}
New-Item -ItemType Directory -Path $bundleDir | Out-Null

foreach ($name in $required) {
  Copy-Item (Join-Path $distPath $name) (Join-Path $bundleDir $name) -Force
}

$hashLines = @('SHA256')
foreach ($name in $required) {
  $hash = (Get-FileHash -Algorithm SHA256 (Join-Path $bundleDir $name)).Hash
  $hashLines += "$hash  $name"
}
Set-Content -Path (Join-Path $bundleDir 'checksums.sha256.txt') -Value $hashLines -Encoding ascii

$publishLines = @(
  "Versao: $version",
  "",
  "Upload recomendado no GitHub Release v${version}:",
  "1. latest.yml",
  "2. StreamLurk-$version-x64.exe",
  "3. StreamLurk-$version-x64.exe.blockmap",
  "4. StreamLurk-$version-portable.exe",
  "",
  "Observacao: para auto update do app, os 3 primeiros arquivos sao obrigatorios."
)
Set-Content -Path (Join-Path $bundleDir 'PUBLISH-CHECKLIST.txt') -Value $publishLines -Encoding ascii

$zipPath = Join-Path $distPath "update-bundle-$version.zip"
if (Test-Path $zipPath) {
  Remove-Item -Force $zipPath
}
Compress-Archive -Path (Join-Path $bundleDir '*') -DestinationPath $zipPath -Force

Write-Host "Bundle preparado com sucesso: $bundleDir"
Write-Host "Zip pronto: $zipPath"
