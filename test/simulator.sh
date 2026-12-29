#!/usr/bin/env bash
# Opens both editions in the iPhone simulator, checks that they stay open, and takes a picture of each.
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p build/simulator
ID=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices;const p=Object.entries(d).filter(([k])=>/iOS-(2[6-9]|3)/.test(k)).flatMap(([,v])=>v).filter((x)=>/^iPhone/.test(x.name));console.error(p.at(-1).name);console.log(p.at(-1).udid)')
xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b >/dev/null
for e in full store; do
  EDITION=$e node build.mjs
  X=(); APP=app.dingus; if [ $e = store ]; then APP=com.doyledit.dingus; X=("PRODUCT_BUNDLE_IDENTIFIER=$APP" SWIFT_ACTIVE_COMPILATION_CONDITIONS=); fi
  xcodebuild build -quiet -project ios/Dingus.xcodeproj -target Dingus -configuration Debug -sdk iphonesimulator SYMROOT="$PWD/build/sim-$e" OBJROOT="$PWD/build/sim-$e/work" CODE_SIGNING_ALLOWED=NO ${X[@]+"${X[@]}"}
  xcrun simctl install "$ID" "build/sim-$e/Debug-iphonesimulator/Dingus.app"
  PID=$(xcrun simctl launch "$ID" $APP | awk '{print $2}'); sleep 12
  xcrun simctl io "$ID" screenshot "build/simulator/$e.png"
  kill -0 "$PID" || { echo "The $e edition closed by itself"; exit 1; }
  echo "$e edition stays open"
done
