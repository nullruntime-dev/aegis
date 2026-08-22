# aegis SSH Manager installer for Windows - build from source.
# Usage:
#   irm https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.ps1 | iex
# Or from a clone:
#   ./packaging/install.ps1
#
# Options (pass as args or env vars):
#   -InstallDir <dir>   install dir for the binary (default: $env:LOCALAPPDATA\Programs\aegis)
#   -NoShortcut         skip Start Menu shortcut creation
#   -NoBuild            skip build (assumes src-tauri/target/release/aegis.exe exists)
#   -Uninstall          remove aegis
[CmdletBinding()]
param(
    [string]$InstallDir = "$env:LOCALAPPDATA\Programs\aegis",
    [switch]$NoShortcut,
    [switch]$NoBuild,
    [switch]$Uninstall
)

# Allow env-var overrides: AEGIS_INSTALL_DIR, AEGIS_NO_SHORTCUT=1, etc.
if ($env:AEGIS_INSTALL_DIR) { $InstallDir = $env:AEGIS_INSTALL_DIR }
if ($env:AEGIS_NO_SHORTCUT -eq '1') { $NoShortcut = $true }
if ($env:AEGIS_NO_BUILD   -eq '1') { $NoBuild = $true }
if ($env:AEGIS_UNINSTALL -eq '1') { $Uninstall = $true }

$AppTitle = 'aegis'
$BinaryName = 'aegis'
$AppDesc = 'A zero-knowledge SSH session manager with AI assistant'

function Info($msg)  { Write-Host "==> $msg" -ForegroundColor Cyan }
function Warn($msg)  { Write-Host "-> $msg" -ForegroundColor Yellow }
function Die($msg)   { Write-Host "!! $msg" -ForegroundColor Red; exit 1 }

# --- Uninstall --------------------------------------------------------------
if ($Uninstall) {
    Info "Uninstalling $AppTitle"
    $binPath = Join-Path $InstallDir "$BinaryName.exe"
    if (Test-Path $binPath) { Remove-Item $binPath -Force }
    if ((Get-ChildItem $InstallDir -ErrorAction SilentlyContinue | Measure-Object).Count -eq 0) {
        Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    $shortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$AppTitle.lnk"
    if (Test-Path $shortcut) { Remove-Item $shortcut -Force }
    Info "Done. $AppTitle removed."
    Info "Note: Your vault data at $env:APPDATA\aegis\ was NOT removed."
    Info "Remove it manually if desired:  Remove-Item -Recurse $env:APPDATA\aegis\"
    exit 0
}

# --- Preflight: check deps -------------------------------------------------
$missing = @()
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { $missing += 'cargo (Rust)' }
if (-not (Get-Command pnpm  -ErrorAction SilentlyContinue)) { $missing += 'pnpm' }
if (-not (Get-Command git   -ErrorAction SilentlyContinue)) { $missing += 'git' }
if ($missing.Count -gt 0) {
    Warn "Missing required tools: $($missing -join ', ')"
    Info "Install Rust:  https://win.rustup.rs/x86_64"
    Info "Install pnpm:  https://pnpm.io/installation"
    Info "Install Git:   https://git-scm.com/download/win"
    Die "Install the missing tools and re-run."
}

# Tauri 2 on Windows requires the MSVC toolchain (rustup default) and
# WebView2 (preinstalled on Win10/11; fallback runtime for older systems).
Info "Ensure MSVC toolchain is installed (rustup default on Windows)."
Info "WebView2 runtime is required (preinstalled on Windows 10/11)."

# --- Decide where to build -------------------------------------------------
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if ((Test-Path (Join-Path $ScriptDir '..\src-tauri\Cargo.toml')) -and
    (Test-Path (Join-Path $ScriptDir '..\package.json'))) {
    $SrcDir = Resolve-Path (Join-Path $ScriptDir '..') | Select-Object -ExpandProperty Path
    Info "Building from existing source: $SrcDir"
} elseif ((Test-Path '.\src-tauri\Cargo.toml') -and (Test-Path '.\package.json')) {
    $SrcDir = (Get-Location).Path
    Info "Building from existing source: $SrcDir"
} else {
    Die "Run this script from the aegis repo root or packaging/ directory."
}

# --- Build -----------------------------------------------------------------
if (-not $NoBuild) {
    Info "Installing JS deps"
    Push-Location $SrcDir
    try { pnpm install } finally { Pop-Location }

    Info "Building release binary (no bundling)"
    Push-Location $SrcDir
    try { pnpm tauri build --no-bundle } finally { Pop-Location }
}

$Binary = Join-Path $SrcDir "src-tauri\target\release\$BinaryName.exe"
if (-not (Test-Path $Binary)) { Die "Built binary not found at $Binary" }

# --- Install ---------------------------------------------------------------
if (-not (Test-Path $InstallDir)) { New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null }

$dest = Join-Path $InstallDir "$BinaryName.exe"
Info "Installing binary to $dest"
Copy-Item $Binary $dest -Force

if (-not $NoShortcut) {
    $shortcutDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    if (-not (Test-Path $shortcutDir)) { New-Item -ItemType Directory -Path $shortcutDir -Force | Out-Null }
    $shortcut = Join-Path $shortcutDir "$AppTitle.lnk"
    try {
        $ws = New-Object -ComObject WScript.Shell
        $sc = $ws.CreateShortcut($shortcut)
        $sc.TargetPath = $dest
        $sc.Description = $AppDesc
        $sc.Save()
        Info "Installed Start Menu shortcut -> $shortcut"
    } catch {
        Warn "Could not create shortcut: $_"
    }
}

Write-Host ""
Write-Host "Done! $AppTitle installed." -ForegroundColor Green
Write-Host ""
Write-Host "  Run from Start Menu:  $AppTitle"
Write-Host "  Or from terminal:     $dest"
Write-Host ""
Write-Host "  Uninstall:            ./install.ps1 -Uninstall -InstallDir `"$InstallDir`""
Write-Host ""
Write-Host "  Optional: Install Ollama for the AI assistant:"
Write-Host "                       https://ollama.com/download/windows"
Write-Host ""