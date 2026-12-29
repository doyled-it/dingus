#!/usr/bin/env bash
# Builds Dingus for Android without Gradle or the Android SDK. Needs, on Ubuntu 24.04 or Debian:
#   sudo apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java default-jdk-headless nodejs npm
#
#   android/build.sh          the full app, build/Dingus.apk
#   android/build.sh store    the app store edition (no YouTube, no internet permission), build/Dingus-store.apk,
#                             and build/Dingus-store.aab for Google Play if BUNDLETOOL is the path of bundletool.jar
#
# KEYSTORE, KEY_PASS and KEY_ALIAS choose the signing key; BUNDLE_ALIAS the one for the .aab (Google's "upload key").
# UNSIGNED=1 skips signing the full app, for F-Droid, which signs with its own key.
set -euo pipefail
cd "$(dirname "$0")/.."
EDITION=${1:-full}
JAR=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
KEY=${KEYSTORE:-android/signing/dingus.jks}; export KEY_PASS=${KEY_PASS:-dingus}; ALIAS=${KEY_ALIAS:-dingus}
if [ "$EDITION" = store ]; then ID=com.doyledit.dingus; NAME=Dingus-store; ENGINE=android/store
else EDITION=full; ID=app.dingus; NAME=Dingus; ENGINE=android/youtube; fi
OUT=build/android-$EDITION; APK=build/$NAME.apk
[ -d node_modules ] || npm ci
EDITION=$EDITION node build.mjs
rm -rf $OUT $APK build/$NAME.aab; mkdir -p $OUT/{gen,classes,assets}; cp -r dist/* $OUT/assets/
if [ -n "${ADI_REGISTRATION:-}" ]; then printf '%s' "$ADI_REGISTRATION" > $OUT/assets/adi-registration.properties; fi # only for register.yml
MANIFEST=$OUT/AndroidManifest.xml
if [ "$EDITION" = store ]; then sed '/<!--youtube-->/,/<!--\/youtube-->/d' android/AndroidManifest.xml > $MANIFEST; else cp android/AndroidManifest.xml $MANIFEST; fi

# The code keeps the name app.dingus in both editions; only the name the phone knows it by changes.
aapt package -f -m -J $OUT/gen -M $MANIFEST --rename-manifest-package $ID -S android/res -A $OUT/assets -I "$JAR" -F $OUT/raw.apk
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$JAR" -d $OUT/classes $(find android/src android/stubs $ENGINE $OUT/gen -name '*.java')
rm -r $OUT/classes/android # the stand-in is only for compiling
dalvik-exchange --dex --min-sdk-version=26 --output=$OUT/classes.dex $OUT/classes
(cd $OUT && aapt add raw.apk classes.dex >/dev/null)
zipalign -f 4 $OUT/raw.apk $OUT/aligned.apk

if [ -n "${UNSIGNED:-}" ]; then cp $OUT/aligned.apk $APK; ls -la $APK; exit; fi
if [ ! -f "$KEY" ]; then # keep this file: updates must be signed with the same key
  mkdir -p "$(dirname "$KEY")"
  keytool -genkeypair -keystore "$KEY" -storepass:env KEY_PASS -alias "$ALIAS" -keyalg RSA -keysize 3072 -validity 10950 -dname "CN=Dingus"
fi
apksigner sign --ks "$KEY" --ks-key-alias "$ALIAS" --ks-pass env:KEY_PASS --min-sdk-version 29 --v4-signing-enabled false --out $APK $OUT/aligned.apk
apksigner verify --min-sdk-version 29 --verbose $APK | head -5

if [ "$EDITION" = store ] && [ -n "${BUNDLETOOL:-}" ]; then # the same app again, in the shape Google Play wants
  aapt2 compile --dir android/res -o $OUT/res.zip
  aapt2 link --proto-format --auto-add-overlay -I "$JAR" --manifest $MANIFEST --rename-manifest-package $ID -A $OUT/assets -o $OUT/proto.apk $OUT/res.zip
  rm -rf $OUT/base && mkdir -p $OUT/base && (cd $OUT/base && unzip -q ../proto.apk && mkdir manifest dex && mv AndroidManifest.xml manifest/ && cp ../classes.dex dex/ && zip -qr ../base.zip .)
  java -jar "$BUNDLETOOL" build-bundle --modules=$OUT/base.zip --output=build/$NAME.aab
  jarsigner -keystore "$KEY" -storepass:env KEY_PASS -sigalg SHA256withRSA -digestalg SHA-256 build/$NAME.aab "${BUNDLE_ALIAS:-$ALIAS}" >/dev/null
fi
ls -la build/$NAME.*
