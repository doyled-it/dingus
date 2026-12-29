# Releasing Dingus

## Every release

1. Write commits as `feat: ...` or `fix: ...`. Those lines become the release notes. Use `feat(youtube): ...` or `fix(youtube): ...`
   for anything about YouTube, which keeps it out of the store notes.
2. In GitHub, open **Actions, Release, Run workflow**.

That tests everything, picks the version, tags it, publishes the GitHub release, updates the F-Droid repository, and sends the store
edition to Google Play and the App Store. A store that is not set up is skipped. If a store fails, fix the cause and choose
**Re-run failed jobs**.

## Settings in GitHub

Settings, Secrets and variables, Actions.

| Secret | What it is |
|---|---|
| `ANDROID_KEYSTORE_B64` | The keystore file as base64. It holds three keys: `dingus` signs the app, `upload` signs what goes to Google, `fdroid` signs the F-Droid list |
| `ANDROID_KEYSTORE_PASSWORD` | Its password |
| `PLAY_SERVICE_ACCOUNT_JSON` | The whole JSON key file of a Google service account |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | From App Store Connect, Users and Access, Integrations |
| `ASC_KEY_P8` | The whole text of the `.p8` file that goes with them. The key needs the Admin role, or Apple refuses to sign in the cloud |

| Variable | Default | Change it to |
|---|---|---|
| `PLAY_TRACK` | `internal` | `alpha` for closed testing, `production` once Google allows it |
| `APP_STORE_SUBMIT` | off: uploads to TestFlight and fills in the listing | `true` to also send each release to App Review and publish it when approved |

Settings, Pages, Source: **GitHub Actions**. This turns on the website, the privacy policy and the F-Droid repository.

Losing the keystore means that nobody can update the full edition without removing it first. Keep a copy outside GitHub.

## Google Play, once

1. In Play Console, **Create app**: name `Dingus: Ringtone Maker`, app, free.
2. Run a release. From its page in GitHub Actions download `google-play-bundle`, unzip it, and upload the `.aab` by hand under
   Testing, Internal testing. Google needs one upload by hand before it accepts any from outside. Accept Play App Signing.
3. In Google Cloud, enable the **Google Play Android Developer API**, create a service account, and make a JSON key for it.
4. In Play Console, Users and permissions, invite the service account's address. For Dingus, allow releases to testing tracks and to
   production, and managing the store presence. Save the JSON as `PLAY_SERVICE_ACCOUNT_JSON`.
5. Fill in **App content**:
   - Privacy policy: `https://doyled-it.github.io/dingus/privacy.html`
   - Ads: none. App access: everything is available without an account.
   - Data safety: no data collected, none shared.
   - Content rating: answer the questions (nothing applies). Target audience: 13 and up.
6. Until the app has been published once, uploads arrive as drafts. Open the draft in Play Console and send it out.
7. A personal account made after November 13, 2023 must first run a closed test with 12 people for 14 days in a row, then apply for
   production. Set `PLAY_TRACK` to `alpha` for that, then to `production`.
8. In Play Console, also register `app.dingus`, the full edition, under Android developer verification. It is signed with the
   `dingus` key. From 2027 certified Android phones make unregistered apps harder to install.

## App Store, once

1. In the [developer portal](https://developer.apple.com/account/resources/identifiers/list), add an App ID, `com.doyledit.dingus`, with no
   capabilities.
2. In App Store Connect, add an app: iOS, name `Dingus: Ringtone Maker`, that bundle ID, SKU `dingus`.
3. Under Users and Access, Integrations, make a team key with the Admin role. Save its three parts as the `ASC_` secrets.
4. Run a release. The build shows up in TestFlight, and the texts and pictures in the listing.
5. Fill in what cannot be sent from here: price (free), age rating, App Privacy (data not collected), content rights, and a contact
   for the reviewer. In the European Union, also your trader status.
6. Pick the build and press **Add for Review**. After it is approved, set `APP_STORE_SUBMIT` to `true`.

## F-Droid

**Our own repository** needs only the Pages setting above. People add `https://doyled-it.github.io/dingus/` once and get every release.

**The main catalogue** asks for six months of public development, or signs that people use the app. When that is true, copy
`docs/fdroid/fdroiddata.yml` into a fork of [fdroiddata](https://gitlab.com/fdroid/fdroiddata) as `metadata/app.dingus.yml` and open a
merge request. After it is accepted, F-Droid follows the tags here by itself. F-Droid signs with its own key, so someone who has the
GitHub version must remove it before installing that one.

## Changing the listings

Google Play: `fastlane/play`. App Store: `fastlane/appstore` and `fastlane/screenshots`. F-Droid: `fastlane/metadata/android`.
The next release sends them.
