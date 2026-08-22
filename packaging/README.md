# Packaging — aegis SSH Manager

Install scripts for Linux (Arch, Ubuntu/Debian, Fedora) and Windows.

## Quick start

### Linux — one-liner (any distro)

```bash
curl -fsSL https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.sh | sh
```

This auto-detects whether you're in the repo or need to clone, installs JS
deps, builds the release binary with `pnpm tauri build --no-bundle`, and
installs it to `/usr/local/bin/aegis` with a `.desktop` entry and icons.

### Linux — from a clone

```bash
./packaging/install.sh
```

### Windows — one-liner (PowerShell)

```powershell
irm https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.ps1 | iex
```

Builds the release binary with `pnpm tauri build --no-bundle` and installs
it to `%LOCALAPPDATA%\Programs\aegis\aegis.exe` with a Start Menu shortcut.

### Windows — from a clone

```powershell
./packaging/install.ps1
```

### Windows — bundled installer (NSIS)

```powershell
pnpm tauri build          # produces src-tauri/target/release/bundle/nsis/aegis_*.exe
```

Double-click the generated `.exe` installer. Requires the
[WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/)
(preinstalled on Windows 10/11).

### Arch Linux (PKGBUILD)

```bash
cd packaging
makepkg -si
```

### Uninstall

```bash
# Linux
./packaging/uninstall.sh
# or
./packaging/install.sh UNINSTALL=1
# or
curl -fsSL https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.sh | sh -s -- UNINSTALL=1
```

On Arch: `sudo pacman -R aegis-ssh`

```powershell
# Windows
./packaging/install.ps1 -Uninstall
```

## Options

### Linux (`install.sh`)

| Flag | Default | Description |
|------|---------|-------------|
| `PREFIX=<dir>` | `/usr/local` | Install prefix for the binary |
| `NO_BUILD=1` | `0` | Skip build (use existing `src-tauri/target/release/aegis`) |
| `NO_DESKTOP=1` | `0` | Skip `.desktop` and icon installation |
| `UNINSTALL=1` | `0` | Remove aegis instead of installing |

Examples:

```bash
PREFIX=/opt ./install.sh               # install to /opt/bin/aegis
NO_BUILD=1 ./install.sh                # install pre-built binary
./install.sh UNINSTALL=1 PREFIX=/opt   # uninstall from /opt
```

### Windows (`install.ps1`)

| Flag | Default | Description |
|------|---------|-------------|
| `-InstallDir <dir>` | `%LOCALAPPDATA%\Programs\aegis` | Install dir for the binary |
| `-NoBuild` | off | Skip build (use existing `src-tauri\target\release\aegis.exe`) |
| `-NoShortcut` | off | Skip Start Menu shortcut creation |
| `-Uninstall` | off | Remove aegis instead of installing |

Env-var equivalents: `AEGIS_INSTALL_DIR`, `AEGIS_NO_BUILD=1`,
`AEGIS_NO_SHORTCUT=1`, `AEGIS_UNINSTALL=1`.

Examples:

```powershell
./install.ps1 -InstallDir 'C:\Program Files\aegis'
./install.ps1 -NoBuild                  # install pre-built binary
./install.ps1 -Uninstall -InstallDir 'C:\Program Files\aegis'
```

## Build dependencies

### Linux

#### Arch Linux

```bash
sudo pacman -S base-devel rust pnpm git \
    webkit2gtk-4.1 gtk3 libayatana-appindicator librsvg libsoup3
```

#### Ubuntu / Debian

```bash
sudo apt install -y build-essential pkg-config \
    libwebkit2gtk-4.1-dev libgtk-3-dev \
    libayatana-appindicator-dev librsvg2-dev \
    libsoup-3.0-dev cmake
```

Rust + pnpm if you don't have them:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

#### Fedora

```bash
sudo dnf install -y webkit2gtk4.1-devel gtk3-devel \
    libappindicator-gtk3-devel librsvg2-devel \
    libsoup3-devel openssl-devel cmake
```

### Windows

- **Rust (MSVC toolchain):** https://win.rustup.rs/x86_64
  (the `rustup` default on Windows; Tauri 2 does not support the GNU
  toolchain for bundling.)
- **pnpm:** https://pnpm.io/installation
- **Git:** https://git-scm.com/download/win
- **WebView2 runtime:** preinstalled on Windows 10/11. For older systems
  or CI, download the Evergreen Bootstrapper from
  https://developer.microsoft.com/microsoft-edge/webview2/

## Optional

- **Ollama** — for the AI assistant: `curl -fsSL https://ollama.com/install.sh | sh`

## Files

| File | Description |
|------|-------------|
| `install.sh` | Universal POSIX sh build + install script (all Linux distros) |
| `install.ps1` | PowerShell build + install script for Windows |
| `uninstall.sh` | Thin wrapper — delegates to `install.sh UNINSTALL=1` |
| `PKGBUILD` | Arch Linux package build script (`makepkg -si`) |
| `aegis.desktop` | Freedesktop.org desktop entry (used by PKGBUILD) |

## Notes

- The install scripts build with `--no-bundle` (raw binary, no `.deb`/
  AppImage/NSIS) so they work on any OS without packaging tools.
- The `PKGBUILD` `sha256sums` is set to `SKIP` — replace with the actual
  hash when distributing release tarballs.
- Uninstall preserves your vault data:
  - Linux: `~/.config/aegis/`
  - Windows: `%APPDATA%\aegis\`