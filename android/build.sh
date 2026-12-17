#!/bin/bash
# Builds public/app/ellipse-solar.apk. The app opens the live portal, so this is needed only
# when something in android/ changes, not for rates or portal changes. Raise versionCode and
# versionName in AndroidManifest.xml first.
#
# Needs JAVA_HOME (JDK 17) and ANDROID_HOME (platforms;android-35, build-tools;35.0.0).
# The signing key stays outside the repo. Android accepts an update only with the same key.
#
#   android/build.sh                     release APK
#   android/build.sh --test URL OUT.apk  debuggable APK that opens URL
set -euo pipefail
cd "$(dirname "$0")"
KEY_DIR="${KEY_DIR:-$HOME/Documents/ellipse-solar-app-key}"
TOOLS="$ANDROID_HOME/build-tools/35.0.0"
JAR="$ANDROID_HOME/platforms/android-35/android.jar"
export PATH="$JAVA_HOME/bin:$PATH"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cp -R AndroidManifest.xml res src "$WORK/"
OUT="$PWD/../public/app/ellipse-solar.apk"
MODE=()
if [ "${1:-}" = "--test" ]; then
    OUT="$3"
    MODE=(--debug-mode)
    sed -i.bak "s|https://[^<]*</string>|$2</string>|" "$WORK/res/values/strings.xml"
    sed -i.bak 's|usesCleartextTraffic="false"|usesCleartextTraffic="true"|' "$WORK/AndroidManifest.xml"
    rm "$WORK/res/values/strings.xml.bak"
fi

cd "$WORK"
mkdir gen classes dex
"$TOOLS/aapt2" compile --dir res -o res.zip
"$TOOLS/aapt2" link ${MODE[@]+"${MODE[@]}"} -I "$JAR" --manifest AndroidManifest.xml --java gen -o app.apk res.zip
javac -Xlint:all,-options,-deprecation -source 11 -target 11 -classpath "$JAR" -d classes $(find src gen -name '*.java')
"$TOOLS/d8" --release --min-api 26 --lib "$JAR" --output dex $(find classes -name '*.class')
(cd dex && zip -q ../app.apk classes.dex)
"$TOOLS/zipalign" -f 4 app.apk aligned.apk
mkdir -p "$(dirname "$OUT")"
"$TOOLS/apksigner" sign --ks "$KEY_DIR/ellipse-solar.jks" --ks-pass "file:$KEY_DIR/password.txt" --out "$OUT" aligned.apk
rm -f "$OUT.idsig"
"$TOOLS/apksigner" verify --print-certs "$OUT" | grep "SHA-256"
"$TOOLS/aapt2" dump badging "$OUT" | grep -E "^package|^sdkVersion|^targetSdk|^uses-permission"
ls -l "$OUT"
