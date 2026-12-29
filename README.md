# Dingus

Paste a YouTube link or open a file, trim it on a waveform, save it as a ringtone or notification sound.
Android and iPhone share the same editor and YouTube code; each phone has a thin native shell. Free software, AGPL-3.0.

Get it from [dingus.doyled-it.com](https://dingus.doyled-it.com).

## Two editions

| | Full | Store |
|---|---|---|
| Where | GitHub, F-Droid | Google Play, App Store |
| YouTube links | Yes | No. Files only |
| Internet permission on Android | Yes, for YouTube | None |
| App ID | `app.dingus` | `com.doyledit.dingus` |

The stores do not allow apps that download from YouTube, so the store edition is an app for files only. That code is not in it.
`EDITION=store` in `build.mjs`, `android/store` in place of `android/youtube`, and the `YOUTUBE` flag in Swift do that.
The app, its listings, and the two pages they link to (`site/store-*.html`) are about that app and neither mention nor link to the full one,
because Google Play holds an app responsible for the downloads it links to. `scripts/check-store.sh` and `test/site.mjs` check this.

[docs/releasing.md](docs/releasing.md) covers releases and setting up the stores.

## Android

For Android 10 or later. To build on Ubuntu 24.04 or Debian, with no Gradle or Android SDK:

    sudo apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java default-jdk-headless nodejs npm
    npm ci && android/build.sh        # writes build/Dingus.apk
    android/build.sh store            # writes build/Dingus-store.apk

Updates install over the old version only if they are signed with the same key. Without `KEYSTORE`, the script makes a
throwaway key in `android/signing`, which is in `.gitignore`.

Tones are saved to `Ringtones/Dingus` and `Notifications/Dingus`.

## iPhone

For iOS 26 or later, the first version where an app can hand over a ringtone. On a Mac with Xcode 26 or later:

    npm ci && node build.mjs         # EDITION=store for the store edition
    open ios/Dingus.xcodeproj        # pick your team under Signing, then Run

Tones are saved to On My iPhone/Dingus. iOS lets no app set a ringtone directly: the app hands the file over and you pick Use as Ringtone.
Tones are capped at 29.5 seconds for that reason. If the option is missing from the share menu, share the file from the Files app.

## What each phone allows

| | Android | iPhone |
|---|---|---|
| Phone ringtone | Set in the app | Share, Use as Ringtone |
| One person's ringtone | Set in the app | Contacts app, after the step above |
| Default notification sound | Set in the app | Not possible; text tones only |
| One person's messages | In the messaging app's conversation settings | Contacts app, text tone |

## Design

- `web/ui` is the editor. It loads only bundled files and holds the native bridge (tones, contacts, files).
- `web/engine` gets YouTube audio. It runs scripts from Google, so it has its own web view whose only native ability is
  HTTPS requests to YouTube hosts (`Broker`). It keeps no cookies and needs no account.
- The heavy part runs in a worker (`worker.js`). It tries four ways in turn: `quick` (VISIONOS client, no player script, no token),
  `tv` (player script, no token), `direct` (YouTube Music, token), `stream` (SABR, token). Each step has a time limit in `engine.js`.
  Without a trusted token the stream stops after about a minute; Dingus keeps that minute.
- On Android, `Client.shouldInterceptRequest` is asked about `data:` pages too. Load pages with `loadUrl`, not `loadDataWithBaseURL`.
- Preview and export use the same render, so what plays is what gets saved. A ringtone preview repeats; a notification sounds once.
- One light from above, three heights: sunk (tracks, fields), level (text), raised (things to press). Tokens are at the top of `style.css`.
- Only the two knobs and the pill can change the cut, and only by dragging. Undo covers every change to the cut and the marks.
- The app remembers each saved ding's outline, people and YouTube video on the phone (`dings` in localStorage). Deleting waits 8 seconds so it can be undone.
- Marks are kept on the phone per song (the 60 most recent songs).
- The bell is the play button. His eyes follow the sound, and he shakes each time the clip comes round.
- Closing the editor keeps the cut until you load something else.
- Who has which tone: Android is asked for the phone-wide one each time. People are remembered in the app, so a change made in Contacts does not show here.
- Back on Android goes through `listenForBack`: from Android 16 on, apps that target it are no longer asked through `onBackPressed`.
- There is no analytics and no other network use.

## When YouTube stops working

YouTube changes often. Update the libraries and rebuild:

    npm update youtubei.js googlevideo bgutils-js && npm test && android/build.sh

When a client stops working, see which ones yt-dlp uses now (`_DEFAULT_CLIENTS` in its `youtube/_video.py`) and update `CLIENTS` in `worker.js`.
Copy details on the error screen shows which route failed and why. Opening or sharing in an audio file always works.
Videos over 15 minutes load as a 15 minute window; `&t=` in the link picks where.

Downloading from YouTube is against its terms of service. Use sounds that you have the right to use.

## Tests

    test/make-audio.sh && npm test

They need ffmpeg and Chrome at `/usr/bin/google-chrome`. `test/engine.mjs` runs against a simulated YouTube, so it checks the app's side only.
`test/phone.sh` cuts and saves a real sound on a connected Android phone or emulator. `test/simulator.sh` opens the app in the iPhone simulator.
The Build workflow runs all of them on every push.

`site/` is the website; its demo runs the app's own `wave.js` and `audio.js`. To look at it:

    node site/build.mjs build/site && npx wrangler dev

`node scripts/icons.mjs` and `SHOTS=1 node test/store.mjs` redraw the icons and the pictures in `fastlane/`.
