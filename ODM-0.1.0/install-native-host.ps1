#Requires -Version 5.1
<#
.SYNOPSIS
    Registers the ODM native messaging host for Chromium-based browsers.

.DESCRIPTION
    Reads the extension public key from extension/manifest.json, derives the
    stable extension ID, writes the native host manifest and points Chrome,
    Edge, Brave and Chromium at it through HKCU.

.PARAMETER HostPath
    Path to ODM.Host.exe. Auto-detected from dist/ or the build output.

.PARAMETER Uninstall
    Removes the registry entries and the generated manifest.
#>
param(
    [string]$HostPath = "",
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = (Get-Location).Path }

$manifestPath = Join-Path $env:LOCALAPPDATA 'ODM\native\com.orx.odm.json'
$registryKeys = @(
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.orx.odm',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.orx.odm',
    'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.orx.odm',
    'HKCU:\Software\Chromium\NativeMessagingHosts\com.orx.odm'
)

# Pre-rebrand FetchFlow registration, removed so the old host cannot shadow ODM.
$legacyManifestPath = Join-Path $env:LOCALAPPDATA 'FetchFlow\native\com.fetchflow.host.json'
$legacyRegistryKeys = @(
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.fetchflow.host',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.fetchflow.host',
    'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.fetchflow.host',
    'HKCU:\Software\Chromium\NativeMessagingHosts\com.fetchflow.host'
)

if ($Uninstall) {
    foreach ($key in $registryKeys + $legacyRegistryKeys) {
        if (Test-Path $key) { Remove-Item -Path $key -Recurse -Force }
    }
    if (Test-Path $manifestPath) { Remove-Item -Path $manifestPath -Force }
    if (Test-Path $legacyManifestPath) { Remove-Item -Path $legacyManifestPath -Force }
    Write-Host "ODM native host unregistered." -ForegroundColor Yellow
    return
}

foreach ($key in $legacyRegistryKeys) {
    if (Test-Path $key) { Remove-Item -Path $key -Recurse -Force }
}
if (Test-Path $legacyManifestPath) { Remove-Item -Path $legacyManifestPath -Force }
$legacyNativeDir = Split-Path -Parent $legacyManifestPath
if ((Test-Path $legacyNativeDir) -and -not (Get-ChildItem $legacyNativeDir -Force)) {
    Remove-Item -Path $legacyNativeDir -Force
}
if (Test-Path 'HKCU:\Software\FetchFlow') {
    Remove-Item -Path 'HKCU:\Software\FetchFlow' -Recurse -Force
}
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' `
    -Name 'FetchFlow' -ErrorAction SilentlyContinue

# --- derive the extension ID from the manifest public key -------------------
$extensionManifest = Join-Path $root 'extension\manifest.json'
if (-not (Test-Path $extensionManifest)) {
    throw "Extension manifest not found: $extensionManifest"
}

$manifest = Get-Content $extensionManifest -Raw | ConvertFrom-Json
if (-not $manifest.key) {
    throw "extension/manifest.json has no 'key'. Add one to get a stable extension ID."
}

$publicKey = [Convert]::FromBase64String($manifest.key)
$sha256 = [System.Security.Cryptography.SHA256]::Create()
try { $sha = $sha256.ComputeHash($publicKey) } finally { $sha256.Dispose() }
$extensionId = -join ($sha[0..15] | ForEach-Object {
    $hi = [char](97 + ($_ -shr 4))
    $lo = [char](97 + ($_ -band 15))
    "$hi$lo"
})

# --- locate the host executable --------------------------------------------
if (-not $HostPath) {
    $candidates = @(
        (Join-Path $root 'dist\ODM.Host.exe'),
        (Join-Path $root 'src\IdmClone.Cli\bin\Release\net10.0\ODM.Host.exe'),
        (Join-Path $root 'src\IdmClone.Cli\bin\Debug\net10.0\ODM.Host.exe')
    )
    $HostPath = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if (-not $HostPath -or -not (Test-Path $HostPath)) {
    throw "ODM.Host.exe was not found. Publish the app first (tools\build.ps1), or pass -HostPath."
}

$HostPath = (Resolve-Path $HostPath).Path
$hostDir = Split-Path -Parent $HostPath

# --- write the native host manifest ----------------------------------------
$nativeDir = Split-Path -Parent $manifestPath
New-Item -ItemType Directory -Force -Path $nativeDir | Out-Null

$nativeManifest = [ordered]@{
    name            = 'com.orx.odm'
    description     = 'ODM (ORX Download Manager) native messaging host'
    path            = $HostPath
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$extensionId/")
}

$nativeJson = $nativeManifest | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($manifestPath, $nativeJson, (New-Object System.Text.UTF8Encoding($false)))

# --- register with each browser --------------------------------------------
foreach ($key in $registryKeys) {
    New-Item -Path $key -Force | Out-Null
    Set-Item -Path $key -Value $manifestPath
}

# --- remember where the app lives ------------------------------------------
$appKey = 'HKCU:\Software\ODM'
New-Item -Path $appKey -Force | Out-Null
Set-ItemProperty -Path $appKey -Name 'InstallDir' -Value $hostDir
Set-ItemProperty -Path $appKey -Name 'ExtensionId' -Value $extensionId

Write-Host ""
Write-Host "ODM native host registered." -ForegroundColor Green
Write-Host "  Extension ID : $extensionId"
Write-Host "  Host         : $HostPath"
Write-Host "  Manifest     : $manifestPath"
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Cyan
Write-Host "  1. Open chrome://extensions (or edge://extensions)"
Write-Host "  2. Turn on Developer mode"
Write-Host "  3. Load unpacked -> select: $root\extension"
Write-Host "  4. The extension ID must be $extensionId"
Write-Host ""
