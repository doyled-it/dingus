#!/usr/bin/env bash
# Builds the signed F-Droid repository as build/fdroid-repo.tar.gz, and build/release.json, which tells the website about it.
#   scripts/fdroid.sh <folder of Dingus-1.2.3.apk files>
# Needs fdroidserver, apksigner, and KEYSTORE and KEY_PASS: the key named "fdroid" signs the list of apps.
# Phones remember the address below and that key, so neither may ever change.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE=https://dingus.doyled-it.com; APKS=$(realpath "$1"); KEY=$(realpath "$KEYSTORE"); WORK=$PWD/build/fdroid
rm -rf "$WORK"; mkdir -p "$WORK"/{repo,metadata} "$WORK/build/app.dingus"
cp "$APKS"/Dingus-*.apk "$WORK/repo/"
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
tar -C "$WORK" --exclude=repo/status -czf build/fdroid-repo.tar.gz repo
NEWEST=$(find "$APKS" -name 'Dingus-*.apk' | sort -V | tail -1); VERSION=$(basename "$NEWEST" .apk); VERSION=${VERSION#Dingus-}
PRINT=$(keytool -list -keystore "$KEY" -storepass:env KEY_PASS -alias fdroid 2>/dev/null | grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' | tr -d :)
cat > build/release.json <<J
{
  "version": "$VERSION",
  "bytes": $(wc -c < "$NEWEST"),
  "fingerprint": "$PRINT",
  "repoSha256": "$(sha256sum build/fdroid-repo.tar.gz | cut -d' ' -f1)"
}
J
cat build/release.json
