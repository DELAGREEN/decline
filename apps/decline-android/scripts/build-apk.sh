#!/usr/bin/env bash
# Builds a debug-signed Decline for Android APK without Gradle:
#   aapt2 (resources) -> javac -> d8 (dex) -> zipalign -> apksigner
#
# Requirements: Android SDK build-tools + a platform jar (ANDROID_HOME or
# ~/Android/Sdk) and a JDK (JAVA_HOME, ~/.local/opt/jdk-*, ~/.jdks/*, or javac
# on PATH). Pass `--install` to push the result to a connected device via adb.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ID="bot.decline.app"
VERSION_NAME="0.1.0"
VERSION_CODE="1"
MIN_SDK="26"
TARGET_SDK="36"

ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
if [ ! -d "$ANDROID_HOME" ]; then
	echo "error: Android SDK not found (set ANDROID_HOME)" >&2
	exit 1
fi
BUILD_TOOLS="${BUILD_TOOLS:-$(ls -d "$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -1)}"
PLATFORM="${PLATFORM:-$(ls -d "$ANDROID_HOME"/platforms/android-* 2>/dev/null | sort -V | tail -1)}"
ANDROID_JAR="$PLATFORM/android.jar"
if [ ! -f "$ANDROID_JAR" ]; then
	echo "error: android.jar not found under $ANDROID_HOME/platforms" >&2
	exit 1
fi

find_jdk_bin() {
	if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/javac" ]; then
		echo "$JAVA_HOME/bin"
		return 0
	fi
	for dir in "$HOME"/.local/opt/jdk-*/bin "$HOME"/.jdks/*/bin "$HOME"/.sdkman/candidates/java/current/bin; do
		if [ -x "$dir/javac" ]; then
			echo "$dir"
			return 0
		fi
	done
	if command -v javac >/dev/null 2>&1; then
		dirname "$(command -v javac)"
		return 0
	fi
	return 1
}
JDK_BIN="$(find_jdk_bin)" || {
	echo "error: javac not found (install a JDK or set JAVA_HOME)" >&2
	exit 1
}

OUT="$ROOT/build"
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

# aapt2 wants the package in the manifest; Gradle reads it from `namespace`,
# so the build-time copy is the only place it is injected.
python3 - "$ROOT/app/src/main/AndroidManifest.xml" "$OUT/AndroidManifest.xml" "$APP_ID" <<'PY'
import sys
src, dst, app_id = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(src, encoding="utf-8").read()
text = text.replace(
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="%s">' % app_id,
    1,
)
open(dst, "w", encoding="utf-8").write(text)
PY

echo "1/6 aapt2 compile"
"$BUILD_TOOLS/aapt2" compile --dir "$ROOT/app/src/main/res" -o "$OUT/res.zip"

echo "2/6 aapt2 link"
"$BUILD_TOOLS/aapt2" link \
	-o "$OUT/app-unsigned.apk" \
	-I "$ANDROID_JAR" \
	--manifest "$OUT/AndroidManifest.xml" \
	-R "$OUT/res.zip" \
	--auto-add-overlay \
	--java "$OUT/gen" \
	--min-sdk-version "$MIN_SDK" \
	--target-sdk-version "$TARGET_SDK" \
	--version-code "$VERSION_CODE" \
	--version-name "$VERSION_NAME"

echo "3/6 javac"
SOURCES=()
while IFS= read -r -d '' file; do
	SOURCES+=("$file")
done < <(find "$ROOT/app/src/main/java" "$OUT/gen" -name '*.java' -print0)
# Bundled jars (ZXing core for the QR scanner).
LIB_JARS=()
for jar in "$ROOT"/app/libs/*.jar; do
	if [ -f "$jar" ]; then
		LIB_JARS+=("$jar")
	fi
done
LIB_CP=""
if [ "${#LIB_JARS[@]}" -gt 0 ]; then
	LIB_CP="$(IFS=:; echo "${LIB_JARS[*]}")"
fi
if ! "$JDK_BIN/javac" -source 8 -target 8 -encoding UTF-8 \
	-bootclasspath "$ANDROID_JAR:$BUILD_TOOLS/core-lambda-stubs.jar" \
	${LIB_CP:+-classpath "$LIB_CP"} \
	-d "$OUT/classes" "${SOURCES[@]}" > "$OUT/javac.log" 2>&1; then
	cat "$OUT/javac.log" >&2
	echo "error: javac failed" >&2
	exit 1
fi
grep -v -E 'warning: \[options\]|bootstrap class path|source value 8|target value 8' \
	"$OUT/javac.log" || true

echo "4/6 d8"
"$BUILD_TOOLS/d8" --lib "$ANDROID_JAR" --min-api "$MIN_SDK" \
	--output "$OUT/dex" $(find "$OUT/classes" -name '*.class' -print | sort) \
	${LIB_JARS[@]+"${LIB_JARS[@]}"}
(cd "$OUT/dex" && zip -q "$OUT/app-unsigned.apk" classes.dex)

echo "5/6 zipalign"
"$BUILD_TOOLS/zipalign" -f 4 "$OUT/app-unsigned.apk" "$OUT/app-aligned.apk"

echo "6/6 apksigner"
KEYSTORE="${DECLINE_ANDROID_KEYSTORE:-$HOME/.android/debug.keystore}"
if [ ! -f "$KEYSTORE" ]; then
	mkdir -p "$(dirname "$KEYSTORE")"
	"$JDK_BIN/keytool" -genkeypair -keystore "$KEYSTORE" -alias androiddebugkey \
		-storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
		-dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
"$BUILD_TOOLS/apksigner" sign \
	--ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
	--out "$OUT/decline-android.apk" "$OUT/app-aligned.apk"
"$BUILD_TOOLS/apksigner" verify --print-certs "$OUT/decline-android.apk" | head -4
echo "built: $OUT/decline-android.apk ($(du -h "$OUT/decline-android.apk" | cut -f1))"

if [ "${1:-}" = "--install" ]; then
	"$ANDROID_HOME/platform-tools/adb" install -r "$OUT/decline-android.apk"
fi
