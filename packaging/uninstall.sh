#!/bin/sh
# Uninstall aegis SSH Manager.
# This is a thin wrapper around `install.sh UNINSTALL=1`.
#
# Usage:
#   ./uninstall.sh
#   PREFIX=/usr/local ./uninstall.sh
#
set -eu

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Forward any env vars / args to install.sh
exec sh "$SCRIPT_DIR/install.sh" UNINSTALL=1 "$@"