$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$packageJsonPath = Join-Path $projectRoot "package.json"
$releaseDir = Join-Path $projectRoot "release"
$sourceDir = Join-Path $releaseDir "win-unpacked"
$installerScript = Join-Path $projectRoot "build\installer.iss"

if (!(Test-Path $sourceDir)) {
  throw "Missing '$sourceDir'. Run 'npm run dist:app' first."
}

if (!(Test-Path $installerScript)) {
  throw "Missing installer script: $installerScript"
}

$packageJson = Get-Content $packageJsonPath -Raw | ConvertFrom-Json
$appVersion = $packageJson.version
$iconPath = Join-Path $projectRoot "build\icon.ico"

if (!(Test-Path $iconPath)) {
  throw "Missing icon file: $iconPath"
}

$isccCandidates = @(
  (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe"),
  (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe"),
  "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
  "C:\Program Files\Inno Setup 6\ISCC.exe"
)

$isccPath = $isccCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $isccPath) {
  throw "Inno Setup 6 not found. Install it from https://jrsoftware.org/isdl.php and rerun 'npm run dist:inno'."
}

Write-Host "Building Inno installer with ISCC..."
Write-Host "ISCC: $isccPath"
Write-Host "Version: $appVersion"

& $isccPath `
  "/DMyAppVersion=$appVersion" `
  "/DSourceDir=$sourceDir" `
  "/DOutputDir=$releaseDir" `
  "/DIconFile=$iconPath" `
  $installerScript

if ($LASTEXITCODE -ne 0) {
  throw "Inno build failed with exit code $LASTEXITCODE"
}

Write-Host "Inno installer build completed."
