# aegis

A zero-knowledge SSH session manager with a built-in AI assistant. Encrypted
vault, native terminal emulator, and local LLM-powered command help — all in
one desktop app.

![Linux](https://img.shields.io/badge/Linux-deb%20%7C%20AppImage-blue)
![Windows](https://img.shields.io/badge/Windows-NSIS%20.exe-blue)
![License](https://img.shields.io/badge/license-MIT-green)

## Why aegis?

- **Zero-knowledge vault** — Hosts, keys, and snippets are encrypted at rest
  with AES-256-GCM + scrypt. The master password never leaves your machine.
  Lock the vault with `Ctrl/Cmd+L` and all in-memory sessions, keys, and
  transcripts are wiped instantly.
- **Native terminal** — Real xterm.js terminal with proper PTY resize, tabs,
  and multi-session switching. No browser-in-browser, no web-based SSH proxy.
- **AI assistant** — Chat with a local Ollama LLM about your servers. The AI
  sees your terminal context (scrollback) and can suggest commands, but it is
  **read-only** — it never executes anything on your servers.
- **Command snippets** — Save and run reusable commands with variable
  interpolation (`${host}`, `${user}`, `${port}`, etc.). One click to execute
  on the active session.
- **SSH key management** — Import private keys, store them encrypted, or use
  system keys from `~/.ssh/`. Passphrases are supported and encrypted alongside.
- **Cross-platform** — Native builds for Linux (.deb, .AppImage) and Windows
  (.exe NSIS installer). Built with Tauri 2 (Rust backend + React frontend).

## Screenshots

> Add screenshots here after first stable release.

## Quick start

### Download

Grab the latest release from
[GitHub Releases](https://github.com/nullruntime-dev/aegis/releases):

| Platform | File |
|----------|------|
| Linux (Debian/Ubuntu) | `aegis_*_amd64.deb` |
| Linux (portable) | `aegis_*_amd64.AppImage` |
| Windows | `aegis_*_x64-setup.exe` |

### Build from source

**Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.sh | sh
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.ps1 | iex
```

Or from a clone:
```bash
pnpm install
pnpm tauri build
```

### First run

1. Launch aegis — you'll be prompted to set a master password.
2. Add a host (hostname, port, username, auth method).
3. Click connect — a terminal tab opens.
4. (Optional) Install [Ollama](https://ollama.com) and configure the model
   in Settings to enable the AI assistant.

## Features

### Encrypted vault

- AES-256-GCM encryption with scrypt key derivation (N=16384, r=8, p=1).
- Master password set on first run; required to unlock on every launch.
- Lock with `Ctrl/Cmd+L` — tears down all SSH sessions, aborts AI streams,
  and clears the master key from memory.
- Export/import the vault (passwords and private keys stripped on export).

### SSH sessions

- russh-based SSH client (pure Rust, no libssh2 dependency).
- Multi-tab terminal with xterm.js — switch between sessions instantly.
- Proper PTY resize — terminal dimensions sync to the server on every
  window/pane change.
- Password or SSH key authentication (with passphrase support).

### AI assistant

- Powered by [Ollama](https://ollama.com) — runs entirely locally, no API
  keys, no cloud.
- The chat panel shows your terminal scrollback as context so the LLM can
  suggest relevant commands.
- **Read-only** — the AI can suggest commands but never executes them.
  Snippets are the only way to run saved commands.
- Streaming responses with abort support.

### Command snippets

- Save reusable commands with variable interpolation:
  - `${host}` / `${hostname}` — host name/address
  - `${user}` / `${username}` — SSH user
  - `${port}` — SSH port
  - `${name}` — host display name
- Execute on the active session with one click.
- Tag and organize snippets.

### Groups & organization

- Group hosts hierarchically (parent/child groups).
- Tag hosts and snippets for quick filtering.

## Architecture

| Layer | Tech |
|-------|------|
| Backend | Rust + Tauri 2 (russh, AES-GCM, scrypt) |
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS |
| State | Zustand |
| Terminal | xterm.js 5.x + @xterm/addon-fit |
| AI | Ollama (local, streaming via NDJSON) |

### Data storage

| Platform | Path |
|----------|------|
| Linux | `~/.config/aegis/data.json` |
| Windows | `%APPDATA%\aegis\data.json` |

The vault is a single encrypted JSON file. All sensitive fields (passwords,
private keys, passphrases) are encrypted with AES-256-GCM; non-sensitive
metadata (host names, ports, tags) is stored in plaintext for fast listing.

## Build from source

### Prerequisites

**Linux (Ubuntu/Debian):**
```bash
sudo apt install -y build-essential pkg-config \
    libwebkit2gtk-4.1-dev libgtk-3-dev \
    libayatana-appindicator-dev librsvg2-dev \
    libsoup-3.0-dev cmake
```

**Linux (Arch):**
```bash
sudo pacman -S base-devel rust pnpm git \
    webkit2gtk-4.1 gtk3 libayatana-appindicator librsvg libsoup3
```

**Windows:**
- [Rust (MSVC toolchain)](https://win.rustup.rs/x86_64)
- [pnpm](https://pnpm.io/installation)
- [Git](https://git-scm.com/download/win)
- [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/)
  (preinstalled on Windows 10/11)

### Build

```bash
pnpm install
pnpm tauri build          # produces .deb + .AppImage (Linux) or .exe (Windows)
pnpm tauri build --bundles deb    # build a specific target
```

### Development

```bash
pnpm install
pnpm tauri dev            # launches the full app with hot reload
```

## Install scripts

See [`packaging/README.md`](packaging/README.md) for the install scripts
(Linux `install.sh`, Windows `install.ps1`, Arch `PKGBUILD`).

## Uninstall

**Linux:**
```bash
./packaging/install.sh UNINSTALL=1
# or if installed via PKGBUILD:
sudo pacman -R aegis-ssh
```

**Windows:**
```powershell
./packaging/install.ps1 -Uninstall
```

Uninstall preserves your vault data at `~/.config/aegis/` (Linux) or
`%APPDATA%\aegis\` (Windows). Remove manually if desired.

## Optional: Ollama

Install [Ollama](https://ollama.com) for the AI assistant:

```bash
# Linux
curl -fsSL https://ollama.com/install.sh | sh

# Windows
# Download from https://ollama.com/download/windows
```

Then pull a model and configure it in aegis Settings:
```bash
ollama pull llama3.2
```

## License

MIT