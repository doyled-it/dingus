#!/usr/bin/env bash
# The app store edition opens files only and has no internet permission, and it and its listings mention or link to no other edition.
# Give it an .apk, .aab or .app. It always checks the listing texts too.
set -euo pipefail
cd "$(dirname "$0")/.."
OTHER='youtube|youtu\.be|googlevideo|ytimg|f-?droid|github|open source'
for f in "$@"; do
  t=$(mktemp -d)
  case "$f" in *.apk|*.aab) unzip -q "$f" -d "$t";; *) cp -R "$f" "$t/";; esac
  if LC_ALL=C grep -raliE "$OTHER" "$t"; then echo "$f mentions another edition" >&2; exit 1; fi
  if LC_ALL=C grep -raohE '[a-z0-9.-]*doyled-it\.com[a-zA-Z0-9/_.-]*' "$t" | grep -vx 'dingus.doyled-it.com/store-privacy'; then echo "$f links somewhere else" >&2; exit 1; fi
  if LC_ALL=C grep -raqE 'permission\.INTERNET' "$t"; then echo "$f asks for the internet" >&2; exit 1; fi
  rm -rf "$t"; echo "$f: clean"
done
if grep -rniE "$OTHER" fastlane/play fastlane/appstore; then echo 'A store listing mentions another edition' >&2; exit 1; fi
if grep -rohE 'https?://[^ )]+' fastlane/play fastlane/appstore | grep -vxE 'https://dingus\.doyled-it\.com/store-(privacy|support)'; then echo 'A store listing links somewhere else' >&2; exit 1; fi
echo 'Store listings: clean'
