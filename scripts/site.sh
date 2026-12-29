#!/usr/bin/env bash
# Builds the website and the F-Droid repository into build/site.
#   scripts/site.sh <folder of Dingus-*.apk> <address of the site>
# Needs fdroidserver, apksigner, node_modules, and KEYSTORE and KEY_PASS. The key named "fdroid" signs the repository's list.
set -euo pipefail
cd "$(dirname "$0")/.."
APKS=$(realpath "$1"); URL=${2%/}; HERE=$PWD; WORK=$HERE/build/fdroid; OUT=$HERE/build/site
rm -rf "$WORK" "$OUT"; mkdir -p "$WORK"/{repo,metadata} "$OUT/fdroid"
KEY=$(realpath "$KEYSTORE")
cp "$APKS"/*.apk "$WORK/repo/"
mkdir -p "$WORK/build/app.dingus" && cp -r fastlane "$WORK/build/app.dingus/" # listing text and pictures
cp fastlane/play/en-US/images/icon.png "$WORK/icon.png"
cat > "$WORK/config.yml" <<Y
repo_url: $URL/fdroid/repo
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
PRINT=$(keytool -list -keystore "$KEY" -storepass:env KEY_PASS -alias fdroid 2>/dev/null | grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' | tr -d :)
cp site/*.html site/site.css "$OUT/"; cp fastlane/play/en-US/images/icon.png "$OUT/icon.png"
cp node_modules/@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2 "$OUT/bagel.woff2"
cp node_modules/@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2 "$OUT/gabarito.woff2"
node - "$OUT/index.html" "$URL/fdroid/repo?fingerprint=$PRINT" <<'J'
const fs = require('fs'), [, , file, link] = process.argv, app = fs.readFileSync('web/ui/index.html', 'utf8');
const defs = app.match(/<defs>[^]*?<\/defs>/)[0], art = app.match(/<svg viewBox="4 6 92 84"[^>]*>([^]*?)<\/svg>/)[1];
const css = '.shine{fill:none;stroke:#fff;stroke-opacity:.5;stroke-linecap:round}.pupil{fill:#3b0a28}.smile{fill:none;stroke:#3b0a28;stroke-width:3.5;stroke-linecap:round}.white{fill:#fff6fa}';
fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('REPO_LINK', link).replace('<!--bell-->', `<svg class="bell" viewBox="4 6 92 84" aria-hidden="true"><style>${css}</style>${defs}${art}</svg>`));
J
echo "Site ready in build/site. Repository fingerprint: $PRINT"
