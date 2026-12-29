#!/usr/bin/env bash
# Builds the website into build/site, and next to it the F-Droid repository, if there is anything to put in it.
#   scripts/site.sh <folder of Dingus-1.2.3.apk files, can be empty>
# The page alone needs only node_modules. The repository also needs fdroidserver, apksigner, and KEYSTORE and KEY_PASS:
# the key named "fdroid" signs its list. People's phones remember the address and that key, so neither may ever change.
set -euo pipefail
cd "$(dirname "$0")/.."
export SITE=${SITE:-https://dingus.doyled-it.com}
APKS=$(realpath "$1"); WORK=$PWD/build/fdroid; OUT=$PWD/build/site
rm -rf "$WORK" "$OUT"; mkdir -p "$OUT"
NEWEST=$(find "$APKS" -name 'Dingus-*.apk' | sort -V | tail -1)
if [ -n "$NEWEST" ]; then
  KEY=$(realpath "$KEYSTORE")
  mkdir -p "$WORK"/{repo,metadata} "$WORK/build/app.dingus" "$OUT/fdroid"
  cp "$APKS"/*.apk "$WORK/repo/"
  cp -r fastlane "$WORK/build/app.dingus/" # listing text and pictures
  cp fastlane/play/en-US/images/icon.png "$WORK/icon.png"
  cat > "$WORK/config.yml" <<Y
repo_url: $SITE/fdroid/repo
repo_name: Dingus
repo_description: Dingus, straight from the person who makes it.
repo_icon: icon.png
repo_keyalias: fdroid
keystore: $KEY
keystorepass: {env: KEY_PASS}
keypass: {env: KEY_PASS}
keydname: CN=Dingus
Y
  chmod 600 "$WORK/config.yml"
  cp docs/fdroid/app.dingus.yml "$WORK/metadata/app.dingus.yml"
  (cd "$WORK" && fdroid update --pretty)
  cp -r "$WORK/repo" "$OUT/fdroid/repo"
  FDROID=$(keytool -list -keystore "$KEY" -storepass:env KEY_PASS -alias fdroid 2>/dev/null | grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' | tr -d :)
  VERSION=$(basename "$NEWEST" .apk); VERSION=${VERSION#Dingus-}
  APK_URL=https://github.com/doyled-it/dingus/releases/download/v$VERSION/Dingus-$VERSION.apk; APK_BYTES=$(wc -c < "$NEWEST")
  export FDROID VERSION APK_URL APK_BYTES
fi
node site/build.mjs "$OUT"
