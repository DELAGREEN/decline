#!/usr/bin/env bash
# Repackages the rpm Tauri produced with this build's public version label.
#
# Tauri requires a semver `version` in tauri.conf.json and semver forbids "_",
# while rpm forbids "-" in its Version field. The bundle is therefore built as
# "X.Y.Z+pre" and re-stamped here as "X.Y.Z_pre" from the payload of that very
# same rpm, so dnf/rpm and the app both report the underscore label.
#
# Usage: scripts/build-decline-rpm.sh [public-version]
set -euo pipefail

APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RPM_OUT="$APP_ROOT/src-tauri/target/release/bundle/rpm"
PUBLIC_VERSION="${1:-$(node -p "require('$APP_ROOT/package.json').version")}"
TAURI_VERSION="$(node -p "require('$APP_ROOT/src-tauri/tauri.decline.conf.json').version")"
SOURCE_RPM="$RPM_OUT/Decline-${TAURI_VERSION}-1.x86_64.rpm"

if [ ! -f "$SOURCE_RPM" ]; then
	echo "source rpm not found: $SOURCE_RPM (run tauri build first)" >&2
	exit 1
fi

WORK="$(mktemp -d)"
# shellcheck disable=SC2064
trap "rm -rf '$WORK'" EXIT

# Tauri removes its staging tree after bundling, so take the payload back out
# of the rpm it produced.
mkdir -p "$WORK/root"
(cd "$WORK/root" && rpm2cpio "$SOURCE_RPM" | cpio -idm --quiet)

cat > "$WORK/decline.spec" <<SPEC
%define debug_package %{nil}
%define _build_id_links none
# No post-install processing: strip would corrupt the Bun-compiled CLI, whose
# module payload lives after the ELF sections.
%define __os_install_post %{nil}
Name: decline
Version: ${PUBLIC_VERSION}
Release: 1
Summary: Decline AI coding agent
License: Apache-2.0
URL: https://github.com/DELAGREEN/decline
AutoReqProv: no
Requires: libappindicator3.so.1()(64bit)
Requires: libgtk-3.so.0()(64bit)
Requires: libwebkit2gtk-4.1.so.0()(64bit)

%description
Decline is an AI coding agent (fork of Cline). It reads your code, edits files,
runs commands, and works through tasks with you in any project on your machine.

%install
mkdir -p %{buildroot}
cp -a ${WORK}/root/. %{buildroot}/

%files
/usr/bin/decline-app
/usr/bin/decline-cli
/usr/lib/Decline
/usr/share/applications/Decline.desktop
/usr/share/icons/hicolor/128x128/apps/decline-app.png
/usr/share/icons/hicolor/256x256@2/apps/decline-app.png
/usr/share/icons/hicolor/32x32/apps/decline-app.png
/usr/share/metainfo/bot.decline.app.metainfo.xml
SPEC

rpmbuild -bb --define "_topdir $WORK/rpmbuild" "$WORK/decline.spec" >/dev/null

PRODUCED="$WORK/rpmbuild/RPMS/x86_64/decline-${PUBLIC_VERSION}-1.x86_64.rpm"
TARGET="$RPM_OUT/Decline-${PUBLIC_VERSION}-1.x86_64.rpm"
cp "$PRODUCED" "$TARGET"
echo "$TARGET"
