#!/bin/sh
# aegis SSH Manager installer — build from source on the local machine.
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.sh | sh
# Or from a clone:
#   ./install.sh
#
# Options:
#   PREFIX=<dir>      install prefix (default: /usr/local)
#   NO_DESKTOP=1      skip .desktop / icon install
#   NO_BUILD=1        skip build (assumes src-tauri/target/release/aegis exists)
#   UNINSTALL=1       remove aegis
set -eu

REPO="https://github.com/aegis/ssh-manager.git"
REPO_RAW="https://raw.githubusercontent.com/aegis/ssh-manager/main/packaging/install.sh"
APP_NAME="aegis"
BINARY_NAME="aegis"
APP_TITLE="aegis"
APP_DESC="A zero-knowledge SSH session manager with AI assistant"
IDENTIFIER="com.aegis.ssh"
PREFIX="${PREFIX:-/usr/local}"
NO_BUILD="${NO_BUILD:-0}"
NO_DESKTOP="${NO_DESKTOP:-0}"
UNINSTALL="${UNINSTALL:-0}"

# Accept flags as positional args too (e.g. `./install.sh UNINSTALL=1 PREFIX=/opt`)
for _arg in "$@"; do
  case "$_arg" in
    UNINSTALL=1)  UNINSTALL=1 ;;
    UNINSTALL=0)  UNINSTALL=0 ;;
    PREFIX=*)     PREFIX="${_arg#PREFIX=}" ;;
    NO_BUILD=1)   NO_BUILD=1 ;;
    NO_DESKTOP=1) NO_DESKTOP=1 ;;
  esac
done

color() { printf '\033[%sm%s\033[0m' "$1" "$2"; }
info()  { printf '%s %s\n' "$(color '1;34' '==>')" "$*"; }
warn()  { printf '%s %s\n' "$(color '1;33' '->')" "$*" >&2; }
die()   { printf '%s %s\n' "$(color '1;31' '!!')" "$*" >&2; exit 1; }

have() { command -v "$1" >/dev/null 2>&1; }

# --- Uninstall --------------------------------------------------------------
if [ "${UNINSTALL:-0}" = "1" ]; then
  info "Uninstalling $APP_TITLE"
  rm -f "$PREFIX/bin/$APP_NAME"
  rm -f "$HOME/.local/share/applications/$APP_NAME.desktop"
  rm -f "$HOME/.local/share/icons/hicolor/32x32/apps/$APP_NAME.png"
  rm -f "$HOME/.local/share/icons/hicolor/128x128/apps/$APP_NAME.png"
  rm -f "$HOME/.local/share/icons/hicolor/256x256/apps/$APP_NAME.png"
  rm -f "$HOME/.local/share/icons/hicolor/512x512/apps/$APP_NAME.png"
  # System-wide too (in case it was installed with sudo)
  if [ -w "/usr/share/applications" ] 2>/dev/null; then
    rm -f "/usr/share/applications/$APP_NAME.desktop"
  elif have sudo; then
    sudo rm -f "/usr/share/applications/$APP_NAME.desktop" 2>/dev/null || true
    sudo rm -f "/usr/share/icons/hicolor/"*/apps/"$APP_NAME.png" 2>/dev/null || true
  fi
  update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
  gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
  info "Done. $APP_TITLE removed."
  info "Note: Your vault data at ~/.config/aegis/ was NOT removed."
  info "Remove it manually if desired:  rm -rf ~/.config/aegis/"
  exit 0
fi

# --- Preflight: check deps --------------------------------------------------
missing=""
for dep in cargo pnpm git; do
  have "$dep" || missing="$missing $dep"
done
if [ -n "$missing" ]; then
  warn "Missing required tools:$missing"
  if have pacman; then
    info "On Arch:  sudo pacman -S rust pnpm git base-devel webkit2gtk-4.1 gtk3 librsvg libsoup3"
  elif have apt; then
    info "On Debian/Ubuntu:  sudo apt install -y build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator-dev librsvg2-dev libsoup-3.0-dev cmake"
    info "  Rust:  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
    info "  pnpm:  curl -fsSL https://get.pnpm.io/install.sh | sh -"
  elif have dnf; then
    info "On Fedora:  sudo dnf install -y webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel libsoup3-devel openssl-devel cmake"
  fi
  die "Install the missing tools and re-run."
fi

target_triple() {
  rustc -vV 2>/dev/null | awk '/^host:/{print $2}'
}

TARGET="$(target_triple)"
[ -n "$TARGET" ] || die "Could not detect rustc host target."

# --- Decide where to build --------------------------------------------------
TMPDIR_BUILD="${TMPDIR:-/tmp}/aegis-build-$$"
IN_REPO=0
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/../src-tauri/Cargo.toml" ] && [ -f "$SCRIPT_DIR/../package.json" ]; then
  IN_REPO=1
  SRCDIR="$(cd "$SCRIPT_DIR/.." && pwd)"
  info "Building from existing source: $SRCDIR"
elif [ -f "./src-tauri/Cargo.toml" ] && [ -f "./package.json" ]; then
  IN_REPO=1
  SRCDIR="$(pwd)"
  info "Building from existing source: $SRCDIR"
else
  info "Cloning $REPO"
  git clone --depth 1 "$REPO" "$TMPDIR_BUILD"
  SRCDIR="$TMPDIR_BUILD"
fi

# --- Build ------------------------------------------------------------------
if [ "${NO_BUILD:-0}" != "1" ]; then
  info "Installing JS deps"
  ( cd "$SRCDIR" && pnpm install )

  info "Building release binary for $TARGET (no bundling)"
  ( cd "$SRCDIR" && pnpm tauri build --no-bundle )
fi

BINARY="$SRCDIR/src-tauri/target/release/$BINARY_NAME"
if [ "${NO_BUILD:-0}" = "1" ] && ! [ -f "$BINARY" ]; then
  # fallback to target-triple dir
  BINARY="$SRCDIR/src-tauri/target/$TARGET/release/$BINARY_NAME"
fi
[ -f "$BINARY" ] || die "Built binary not found at $BINARY"

# --- Install ----------------------------------------------------------------
# Use sudo if prefix isn't user-writable
if [ ! -d "$PREFIX/bin" ]; then
  mkdir -p "$PREFIX/bin" 2>/dev/null || true
fi
if [ -w "$PREFIX/bin" ] 2>/dev/null; then
  SUDO=""
else
  have sudo && SUDO="sudo" || SUDO=""
  if [ -z "$SUDO" ] && [ "$(id -u)" != "0" ]; then
    warn "Cannot write to $PREFIX/bin and no sudo; falling back to ~/.local/bin"
    PREFIX="$HOME/.local"
    mkdir -p "$PREFIX/bin"
  fi
fi

info "Installing binary to $PREFIX/bin/$APP_NAME"
$SUDO install -Dm755 "$BINARY" "$PREFIX/bin/$APP_NAME"

if [ "${NO_DESKTOP:-0}" != "1" ]; then
  ICONDIR="$HOME/.local/share/icons/hicolor"
  APPSDIR="$HOME/.local/share/applications"
  mkdir -p "$ICONDIR/32x32/apps" "$ICONDIR/128x128/apps" "$ICONDIR/256x256/apps" "$ICONDIR/512x512/apps" "$APPSDIR"

  ICONSRC="$SRCDIR/src-tauri/icons"
  for size in 32x32 128x128 256x256 512x512; do
    if [ -f "$ICONSRC/$size.png" ]; then
      install -Dm644 "$ICONSRC/$size.png" "$ICONDIR/$size/apps/$APP_NAME.png"
    fi
  done
  # Fallback: use icon.png for any missing sizes
  if [ -f "$ICONSRC/icon.png" ] && ! [ -f "$ICONDIR/512x512/apps/$APP_NAME.png" ]; then
    install -Dm644 "$ICONSRC/icon.png" "$ICONDIR/512x512/apps/$APP_NAME.png"
  fi

  # Resolve absolute exec path for the .desktop file
  case "$PREFIX" in
    /*) ABS_BIN="$PREFIX/bin/$APP_NAME" ;;
    *)  ABS_BIN="$(cd "$PREFIX/bin" 2>/dev/null && pwd)/$APP_NAME" ;;
  esac

  cat > "$APPSDIR/$APP_NAME.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=$APP_TITLE
Comment=$APP_DESC
Exec=$ABS_BIN
Icon=$APP_NAME
Terminal=false
Categories=Network;System;Utility;
StartupWMClass=$APP_TITLE
EOF

  update-desktop-database "$APPSDIR" 2>/dev/null || true
  gtk-update-icon-cache -f -t "$ICONDIR" 2>/dev/null || true
  info "Installed app launcher -> $APPSDIR/$APP_NAME.desktop"
fi

# Cleanup clone
[ "$IN_REPO" = "0" ] && rm -rf "$TMPDIR_BUILD"

cat <<EOF

$(color '1;32' 'Done!') $APP_TITLE installed.

  Run from terminal:  $APP_NAME
  Or launch from your app menu.

  Uninstall:          PREFIX=$PREFIX ./install.sh UNINSTALL=1
                     (or: curl -fsSL $REPO_RAW | sh -s -- UNINSTALL=1)

  Optional: Install Ollama for the AI assistant:
                     curl -fsSL https://ollama.com/install.sh | sh

EOF