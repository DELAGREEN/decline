#!/usr/bin/env bash
# Installs the Decline Dev test channel into a per-user prefix so a test build
# runs next to the installed stable Decline without touching it (no root, no
# rpm transaction). The payload keeps its /usr layout under the prefix: the app
# finds its resources at <exe>/../lib/<productName>, i.e. prefix/usr/lib/Decline Dev.
#
# Usage: scripts/install-decline-dev.sh [path/to/Decline-Dev-*.rpm]
#
# Build the rpm first:
#   CLINE_DESKTOP_CLI_NAME=decline-dev-cli \
#     ./node_modules/.bin/tauri build --config src-tauri/tauri.decline-dev.conf.json
#
# Uninstall: rm -rf ~/.local/opt/decline-dev ~/.local/share/applications/decline-dev.desktop
# (data lives in ~/.decline-dev and is kept on purpose; delete it yourself to reset.)
set -euo pipefail

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="${DECLINE_DEV_PREFIX:-$HOME/.local/opt/decline-dev}"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"

RPM="${1:-}"
if [ -z "$RPM" ]; then
	RPM="$(ls -t "$APP_ROOT"/src-tauri/target/release/bundle/rpm/Decline?Dev-*.rpm 2>/dev/null | head -1 || true)"
fi
if [ -z "$RPM" ] || [ ! -f "$RPM" ]; then
	echo "Decline Dev rpm not found. Build it first:" >&2
	echo "  CLINE_DESKTOP_CLI_NAME=decline-dev-cli ./node_modules/.bin/tauri build --config src-tauri/tauri.decline-dev.conf.json" >&2
	exit 1
fi

rm -rf "$PREFIX"
mkdir -p "$PREFIX"
(cd "$PREFIX" && rpm2cpio "$RPM" | cpio -idm --quiet)

APP_BIN="$PREFIX/usr/bin/decline-dev-app"
if [ ! -x "$APP_BIN" ]; then
	echo "unexpected payload: $APP_BIN not found in $RPM" >&2
	exit 1
fi

# Prefer the largest icon (the largest file wins) for the launcher entry.
ICON="$(find "$PREFIX/usr/share/icons" -name 'decline-dev-app.png' -printf '%s %p\n' 2>/dev/null | sort -n | tail -1 | cut -d' ' -f2- || true)"
mkdir -p "$DATA_HOME/applications"
cat > "$DATA_HOME/applications/decline-dev.desktop" <<DESKTOP
[Desktop Entry]
Categories=Development;
Comment=Decline Dev (test channel)
Exec=$APP_BIN %U
StartupWMClass=decline-dev-app
Icon=${ICON:-decline-dev-app}
Name=Decline Dev
Terminal=false
Type=Application
DESKTOP

echo "installed: $APP_BIN"
echo "launcher:  $DATA_HOME/applications/decline-dev.desktop"
echo "data dir:  ~/.decline-dev (hub port 25465) — the stable ~/.decline is untouched"
