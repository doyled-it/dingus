#!/usr/bin/env bash
# Runs both editions on an Android phone or emulator: opens them, cuts and saves a sound from a file, and goes back.
set -euo pipefail
cd "$(dirname "$0")/.."; OUT=build/phone; mkdir -p $OUT
finish() {
  local code=$?
  adb exec-out screencap -p > $OUT/last.png || true
  adb logcat -d > $OUT/log.txt || true
  if [ $code != 0 ]; then
    echo '== what the phone said'
    grep -E ' [EF] AndroidRuntime|Force finishing|has died|Killing [0-9]+:.*dingus|am_(crash|anr|proc_died|kill)|ANR in|lowmemorykiller|Fatal signal|onRenderProcessGone|(ActivityTaskManager|ActivityManager|chromium|Dingus|WindowManager).*(dingus|START u0|launcher)' $OUT/log.txt | grep -v AccessibilityNodeInfoDumper | tail -80 | cut -c1-260 || true
  fi
}
trap finish EXIT
see() { # waits for words on the screen; leaves the screen's layout in $OUT/screen.xml
  for _ in $(seq 40); do
    adb shell uiautomator dump /sdcard/screen.xml >/dev/null 2>&1 && adb exec-out cat /sdcard/screen.xml > $OUT/screen.xml || true
    if grep -q "$1" $OUT/screen.xml; then return; fi
    if grep -q "isn.t responding" $OUT/screen.xml; then tap 'Wait'; fi # a slow emulator, not Dingus
    sleep 1.5
  done
  echo "Never saw: $1"; grep -oE '(text|content-desc)="[^"]+"' $OUT/screen.xml | sort -u; exit 1
}
tap() { # the middle of the first thing with these words on it
  read -r x1 y1 x2 y2 < <(grep -oE '<node [^>]*>' $OUT/screen.xml | grep -E "(text|content-desc)=\"$1" | tail -1 | grep -oE 'bounds="[^"]+"' | tr -c '0-9\n' ' ')
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
}
adb shell settings put secure immersive_mode_confirmations confirmed
for _ in $(seq 30); do # a phone that has just started is busy with itself for a while, and then drops key presses
  [ "$(adb shell cat /proc/loadavg | cut -d. -f1)" -lt 4 ] && break; sleep 4
done
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null || true; adb shell input keyevent KEYCODE_HOME; sleep 3
for _ in $(seq 40); do adb push /tmp/t/song.m4a /sdcard/Download/song.m4a 2>/dev/null && break; sleep 3; done # a fresh phone needs a moment before it has storage
sleep 5
adb shell content call --uri content://media --method scan_volume --arg external_primary >/dev/null
SONG=$(adb shell content query --uri content://media/external/audio/media --projection _id:_display_name | sed -n 's/.*_id=\([0-9]*\), _display_name=song.m4a.*/\1/p' | head -1)
[ -n "$SONG" ] || { echo 'The phone did not find the test song'; exit 1; }

for id in app.dingus com.doyledit.dingus; do
  echo "== $id"
  adb install -r "build/Dingus$([ $id = app.dingus ] || echo -store).apk"
  adb shell am start -W -n $id/app.dingus.MainActivity
  see 'Get a ding'; adb exec-out screencap -p > $OUT/$id-home.png
  # a file opened from another app
  adb shell am start -W -a android.intent.action.VIEW -d content://media/external/audio/media/$SONG -t audio/mp4 --grant-read-uri-permission -n $id/app.dingus.MainActivity
  see 'Save ringtone'; adb exec-out screencap -p > $OUT/$id-editor.png
  tap 'Save ringtone'; see 'Who gets'; adb exec-out screencap -p > $OUT/$id-who.png
  adb shell ls -l /sdcard/Ringtones/Dingus | tee $OUT/$id-saved.txt; grep -qE ' [1-9][0-9]{4,} .*song' $OUT/$id-saved.txt
  # back leaves this screen, then the editor, then the app, which must still be running
  sleep 1; adb shell input keyevent KEYCODE_BACK; see 'Save ringtone'
  sleep 1; adb shell input keyevent KEYCODE_BACK; see 'Get a ding'
  adb shell input keyevent KEYCODE_BACK
  for t in $(seq 10); do
    sleep 2; adb shell dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' | grep -q $id || break
    if [ $t = 10 ]; then echo 'Back did not leave the app'; exit 1; fi
  done
  adb shell pidof $id >/dev/null || { echo 'Back closed the app instead of setting it aside'; exit 1; }
  if adb logcat -d | grep -A5 'FATAL EXCEPTION' | grep -q "Process: $id"; then echo 'It crashed'; exit 1; fi
  if [ $id = com.doyledit.dingus ]; then # its privacy policy opens in the browser
    adb logcat -c; adb shell am start -W -n $id/app.dingus.MainActivity >/dev/null; see 'Privacy policy'; tap 'Privacy policy'; sleep 4
    adb logcat -d | grep -q 'START.*dat=https://dingus.doyled-it.com' || { echo 'The privacy policy did not open'; exit 1; }
  fi
  echo "$id works"
done
