#!/usr/bin/env bash
# Fetches Google's bundletool, which makes the .aab that Google Play wants, into build/bundletool.jar.
set -euo pipefail
V=1.18.3 SUM=a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29
cd "$(dirname "$0")/.."; mkdir -p build
curl -fsSL --retry 3 -o build/bundletool.jar "https://github.com/google/bundletool/releases/download/$V/bundletool-all-$V.jar"
echo "$SUM  build/bundletool.jar" | sha256sum -c
