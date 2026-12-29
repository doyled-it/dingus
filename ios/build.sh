#!/usr/bin/env bash
# Builds Dingus for iPhone without signing it. Needs a Mac with Xcode 26 or later.
#   ios/build.sh full            build/Dingus-unsigned.ipa, for sideloading apps that sign it for you
#   ios/build.sh store           the app store edition, as a check
#   ios/build.sh store archive   the app store edition as build/Dingus.xcarchive, ready to be signed and sent to Apple
set -euo pipefail
cd "$(dirname "$0")/.."
EDITION=${1:-full}; OUT=$PWD/build/ios-$EDITION
[ -d node_modules ] || npm ci
EDITION=$EDITION node build.mjs
SET=(CODE_SIGNING_ALLOWED=NO "CURRENT_PROJECT_VERSION=${BUILD_NUMBER:-$(sed -n 's/.*versionCode="\([0-9]*\)".*/\1/p' android/AndroidManifest.xml)}")
if [ "$EDITION" = store ]; then SET+=(PRODUCT_BUNDLE_IDENTIFIER=com.doyledit.dingus SWIFT_ACTIVE_COMPILATION_CONDITIONS=); fi
if [ "${2:-}" = archive ]; then
  xcodebuild archive -quiet -project ios/Dingus.xcodeproj -scheme Dingus -configuration Release -destination generic/platform=iOS -archivePath build/Dingus.xcarchive "${SET[@]}"
  exit
fi
xcodebuild build -quiet -project ios/Dingus.xcodeproj -target Dingus -configuration Release -sdk iphoneos SYMROOT="$OUT" OBJROOT="$OUT/work" "${SET[@]}"
if [ "$EDITION" = full ]; then
  rm -rf "$OUT/Payload" build/Dingus-unsigned.ipa; mkdir "$OUT/Payload"; cp -R "$OUT/Release-iphoneos/Dingus.app" "$OUT/Payload/"
  (cd "$OUT" && zip -qry ../Dingus-unsigned.ipa Payload); ls -la build/Dingus-unsigned.ipa
fi
