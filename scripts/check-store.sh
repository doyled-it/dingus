#!/usr/bin/env bash
# The app store edition must hold no trace of YouTube and must not ask for the internet. Give it an .apk, .aab or .app.
set -euo pipefail
for f in "$@"; do
  t=$(mktemp -d)
  case "$f" in *.apk|*.aab) unzip -q "$f" -d "$t";; *) cp -R "$f" "$t/";; esac
  if LC_ALL=C grep -raliE 'youtube|youtu\.be|googlevideo|ytimg' "$t"; then echo "$f mentions YouTube" >&2; exit 1; fi
  if LC_ALL=C grep -raqE 'permission\.INTERNET' "$t"; then echo "$f asks for the internet" >&2; exit 1; fi
  rm -rf "$t"; echo "$f: clean"
done
