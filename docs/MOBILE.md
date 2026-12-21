# NalamMesh on Android, iPhone and iPad

The apps are the same static build as the website (`out/`), inside a native
shell made with [Capacitor 8](https://capacitorjs.com/docs). Every screen, rule
and record is the same; the layouts follow the screen width, so a phone, a
tablet in either orientation, an Android tablet in split screen and an iPad in
Split View each get the layout that fits.

| | Android | iPhone and iPad |
|---|---|---|
| Runs on | Android 7.0 or later, with Android System WebView kept up to date through Google Play; phones, tablets and Chromebooks | iOS and iPadOS 16 or later (the app's scripts use what Safari 16 added) |
| Project | `android/` (Gradle) | `ios/` (Xcode, Swift Package Manager) |
| App id | `com.nalammesh.app` | `com.nalammesh.app` |
| Store file | `.aab` (Google Play), `.apk` (device management) | `.xcarchive` → App Store Connect, or device management |

## What the apps do differently from the website

| | In the apps |
|---|---|
| Offline | Every file is inside the app, so it opens with no network from the first start. No service worker runs; one left by an older Android build is removed. |
| Downloads (stock requisition, pilot CSV, a patient's FHIR record) | The system share sheet opens, to save to Files or Drive, print, or send to another app. The file is written to the app's cache and deleted at the next export and at every start (`lib/native/files.ts`). |
| Printing the patient wristband | The system print dialog (Mopria or AirPrint printers, or save as PDF), through the app's `NalamPrint` plugin. The print job is named "NalamMesh wristband", never after the patient. |
| Back | Android's back button and gesture go back a screen; on the first screen they put the app in the background. |
| Status bar, notch, home indicator, navigation bar | The app draws behind them and keeps its content clear of them (`app/globals.css`, safe areas). |
| Screenshots and the app switcher | Android: blocked (`FLAG_SECURE`), so no screenshot, recording or recent-apps thumbnail shows a patient. iPhone and iPad: the app switcher shows a NalamMesh cover instead of the screen, and so does screen recording or mirroring. |
| Backups | Excluded on both: Android `allowBackup="false"` and no device transfer; iOS marks the web view's storage as excluded from iCloud and computer backups. A replacement device gets its records from the relay and the district service. |
| Microphone | Asked for only when voice input is pressed in OPD triage. Refused, typing works as before. |
| Plain HTTP | Only to the relay and district service this build was made for (see below). Everything else needs HTTPS. |

## Building

Each deployment builds its own apps, because the addresses of its relay,
district service and assistant are fixed in the build, as is the Content
Security Policy that allows exactly those:

| Setting | |
|---|---|
| `NEXT_PUBLIC_MESH_URL` | The relay, e.g. `http://192.168.1.20:3001` on a facility LAN. **Required**: inside an app, the app itself is `localhost`, so there is no host to guess from. |
| `NEXT_PUBLIC_REPORTING_URL` | The district service, e.g. `http://192.168.1.20:8000`. |
| `NEXT_PUBLIC_CHAT_URL` | The assistant, if it is not on the district service. |
| `NEXT_PUBLIC_MESH_TRANSPORT` | `http` for a hosted relay without websockets. |
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `production` for a production build (no demo accounts). |
| `NALAMMESH_VERSION_CODE` | A whole number, raised for every upload to Google Play, TestFlight or the App Store (Android `versionCode`, iOS build number). The version people see is `version` in `package.json`. |

### Android

Needs Node 24, JDK 21 and the Android SDK (Android Studio brings both).

```bash
export NEXT_PUBLIC_MESH_URL=http://192.168.1.20:3001 NEXT_PUBLIC_REPORTING_URL=http://192.168.1.20:8000
npm run apk            # dist/NalamMesh-<mode>-debug.apk: testing and evaluation only
npm run apk:release    # dist/NalamMesh-<mode>-<version>.apk and .aab, signed with your key
```

To work in Android Studio instead: `npm run cap:sync`, then `npm run cap:open`.

### iPhone and iPad

Needs a Mac with Xcode 26 or later, and Node 24.

```bash
export NEXT_PUBLIC_MESH_URL=http://192.168.1.20:3001 NEXT_PUBLIC_REPORTING_URL=http://192.168.1.20:8000
npm run ios:simulator                      # dist/NalamMesh-<mode>-simulator.zip, for the iOS Simulator
IOS_TEAM_ID=ABCDE12345 npm run ios:archive # dist/NalamMesh-<mode>.xcarchive, signed for your team
```

To work in Xcode instead: `npm run cap:sync`, then `npm run cap:open:ios`, and
run the `App` scheme on a simulator or a device.

### Plain HTTP on the facility LAN

A facility's relay and district service usually run over plain HTTP on its own
network. Before each build, `npm run android:network-config` and `npm run
ios:network-config` (both run by the scripts above) allow plain HTTP to exactly
the hosts in `NEXT_PUBLIC_MESH_URL` and `NEXT_PUBLIC_REPORTING_URL`:

- Android: `android/app/src/main/res/xml/network_security_config.xml`.
- iOS: `NSAppTransportSecurity` in `ios/App/App/Info.plist`. Since iOS 17 an IP
  address needs its own entry, which the script writes; `.local` and
  single-label names are allowed by `NSAllowsLocalNetworking`. iOS asks the
  user once for permission to use the local network.

An HTTPS relay or district service needs none of this. A changed address
needs a new build.

### The servers must accept the apps

The relay accepts any origin. The district service accepts only the origins in
`CORS_ORIGINS` (`backend/README.md`); for the apps, add both:

```
CORS_ORIGINS=https://<the web app>,http://localhost,capacitor://localhost
```

`http://localhost` is the Android app and `capacitor://localhost` the iOS app.

## Signing

Signing keys never go in the repository (`.gitignore` covers them) or in CI.

### Android

Create the key once, and keep it and its passwords where the department keeps
secrets, with a backup. An app signed with a different key cannot update the
installed one.

```bash
keytool -genkeypair -v -keystore nalammesh-release.jks -alias nalammesh \
  -keyalg RSA -keysize 4096 -validity 10000
```

Then either write `android/keystore.properties`:

```properties
storeFile=/secure/path/nalammesh-release.jks
storePassword=…
keyAlias=nalammesh
keyPassword=…
```

or set `NALAMMESH_KEYSTORE_FILE`, `NALAMMESH_KEYSTORE_PASSWORD`,
`NALAMMESH_KEY_ALIAS` and `NALAMMESH_KEY_PASSWORD`. For Google Play, use Play
App Signing: this key becomes the upload key, and Google holds the app
signing key.

### iPhone and iPad

The department needs an Apple Developer Program membership (an organisation
account, with its D-U-N-S number). Register the bundle id `com.nalammesh.app`
under its team, and pass the team id as `IOS_TEAM_ID`; Xcode then signs
automatically. In Xcode, the same is the team on the App target's Signing &
Capabilities tab.

## Releasing

Before the first release to anyone outside the team, read
[`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md): the apps carry the same
patient records as the website and need the same approvals.

**Google Play.** Upload the `.aab`. The Data safety form must match what the
app does: it collects health information, names and phone numbers of patients,
and voice notes when Bhashini is set up, for app functionality only, sent over
the deployment's own servers, not shared with third parties, no ads. Health
apps also answer Play's health apps declaration. For a closed group, use
internal or closed testing, or a managed Google Play private app.

**App Store and TestFlight.** In Xcode's Organizer, distribute the archive to
App Store Connect. The privacy answers must match
`ios/App/App/PrivacyInfo.xcprivacy` (health, name, phone number and audio
data, linked to the user, for app functionality, no tracking). App Review
looks closely at medical apps (guideline 1.4.1) and asks for a sign-in to try
the app: give a demo account on an evaluation build. A plain-HTTP host name in
`Info.plist` needs a reason at review; IP addresses and `.local` names on the
LAN, or HTTPS, avoid it. For facility devices only, Apple Business Manager's
custom apps or the Developer Enterprise Program distribute through device
management without a public listing.

**Device management.** Facility devices belong under the department's mobile
device management, as the readiness document says: device encryption (on by
default on both platforms with a passcode), a screen lock, remote wipe, and
app updates pushed rather than left to each user. Install the release `.apk`
or the App Store, custom or enterprise app from there.

## Testing

`.github/workflows/mobile.yml` runs on every pull request:

- **Android**: builds the debug APK, and the release APK and bundle (unsigned),
  then runs the debug APK on a Pixel 7 and a Pixel Tablet emulator (Android 15)
  with a relay on the host: the native bridge loads, the page clears the
  system bars, nothing scrolls sideways, Android back goes back, the relay
  answers over plain HTTP, there is no service worker, and an ANM and a DHO
  sign in through the relay. Screenshots of each screen, and the phone in
  landscape, are attached to the run (`scripts/mobile/android-smoke.mjs`).
- **iOS**: builds for the simulator and, unsigned, for devices, then opens the
  app at four screens on an iPhone and an iPad simulator and attaches
  screenshots (`scripts/mobile/ios-smoke.mjs`). Each screenshot must show its
  own screen, styled: that proves the app's scripts and styles load and its
  routing works. Signing in on iOS is not automated; check it by hand.

The run also attaches the debug APK and the simulator app, for trying them
without building.

By hand on real devices before each release: sign in and register a patient
with the network off, then on again and watch it sync; print a wristband to a
real printer; share an export to Files or Drive; voice input in OPD triage;
turn the device; a tablet in split screen and an iPad in Split View and Slide
Over; the app on the cheapest phone the department will use.

## Keeping the native projects up to date

`npm run cap:sync` copies the build and the plugins into both projects; run
it after `npm install` or a build. App code of our own lives in
`android/app/src/main/java/com/nalammesh/app/` and `ios/App/App/` (the print
plugin, the privacy cover, the backup exclusion). The app icon and splash
screens are drawn by `python3 scripts/generate-app-icons.py`. Capacitor is on
8.7.1; move to a new major version with its upgrade guide and the
`npx cap migrate` command, then run this workflow.
