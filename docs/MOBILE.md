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
| Downloads (stock requisition, pilot CSV, a patient's FHIR record) | The system share sheet opens, to save to Files or Drive, print, or send to another app. The file is written to the app's private cache and deleted at the next export and at every start (`lib/native/files.ts`). |
| Copying a patient's FHIR record | Not offered: the system clipboard keeps the whole record where keyboards keep a history, Android 13 and later show a preview, and iOS passes it to the user's other Apple devices. The share sheet does the same job from app-private storage. |
| Printing the patient wristband | The system print dialog (Mopria or AirPrint printers, or save as PDF), through the app's `NalamPrint` plugin, with scripts off. Every printout carries its own Content Security Policy, so it loads nothing from the network (`lib/native/print.ts`). The print job is named "NalamMesh wristband", never after the patient. |
| Opening at a screen's own address | iOS reloads the app's page where it was after the system ends the web view to free memory, often while the app is in the background; the app reopens that screen. An address the app has no screen for ends on the home screen, rather than reloading again and again (`lib/native/openAt.ts`). |
| Back | Android's back button and gesture go back a screen; on the first screen they put the app in the background. |
| Status bar, notch, home indicator, navigation bar | The app draws behind them and keeps its content clear of them (`app/globals.css`, safe areas). |
| Screenshots and the app switcher | Android: blocked (`FLAG_SECURE`), so no screenshot, recording or recent-apps thumbnail shows a patient. iPhone and iPad: the app switcher shows a NalamMesh cover instead of the screen, and so does screen recording or mirroring. |
| Backups | Excluded on both: Android `allowBackup="false"` and no device transfer; iOS marks the web view's storage as excluded from iCloud and computer backups. A replacement device gets its records from the relay and the district service. |
| Microphone and voice input | Asked for only when voice input is pressed in OPD triage. The apps transcribe with Bhashini only, through the relay, so voice input shows only where the relay has Bhashini set up; the phone's own speech recognition (Apple's on iOS) is never used, so dictation goes nowhere else. Refused, typing works as before. |
| Camera | Asked for only when *Scan referral slip* is pressed on Referrals. The picture is read on the device and never kept or sent. Refused, or on a device without a camera, a handheld scanner works in its place. |
| Plain HTTP | To the relay and district service this build was made for, and on iOS also to local names (see below). Everything else needs HTTPS. |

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
| `NEXT_PUBLIC_VAULT_ESCROW_KEY` | The relay's recovery key, as the relay prints it at start. A production build whose relay is on plain HTTP (not this machine) refuses to build without it, because a key fetched over plain HTTP could be anyone's, and the device would keep no recovery copy of its records' key. |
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
ios:network-config` (both run by the scripts above) allow plain HTTP to the
hosts in `NEXT_PUBLIC_MESH_URL` and `NEXT_PUBLIC_REPORTING_URL`. Exactly what
each platform then allows:

- **Android** (`android/app/src/main/res/xml/network_security_config.xml`): those
  hosts and `localhost`, the app's own origin, and nothing else. The emulator's
  name for its computer, `10.0.2.2`, only when the build names it.
- **iOS** (`NSAppTransportSecurity` in `ios/App/App/Info.plist`): those hosts,
  each with its own exception, plus any `.local` or single-label name
  (`NSAllowsLocalNetworking`). From iOS 17 an IP address passes only with its
  own exception; iOS 16 still lets plain HTTP reach any IP address. iOS asks the
  user once for permission to use the local network.

An HTTPS relay or district service needs none of this. A changed address
needs a new build.

Plain HTTP is not encrypted: anyone on the facility network can read patient
records in transit. The lasting fix is HTTPS on the LAN, with a certificate from
the department's own certificate authority. The apps would then need to trust
that authority (on Android, a `<certificates src="@raw/…"/>` entry in the
network security config; on iOS, the authority's profile installed through
device management), and no plain-HTTP exception at all.

### The servers must accept the apps

The relay accepts any origin. The district service accepts only the origins in
`CORS_ORIGINS` (`backend/README.md`); for the apps, add both:

```
CORS_ORIGINS=https://<the web app>,http://localhost,capacitor://localhost
```

`http://localhost` is the Android app and `capacitor://localhost` the iOS app.

## Signing

Signing keys never go in the repository (`.gitignore` covers them). This
repository's CI builds unsigned and holds no keys. A build machine or a CI that
signs releases keeps the key in its own secret store and passes it through the
`NALAMMESH_KEYSTORE_*` variables below.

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
identifiers (ABHA numbers, the last four digits of an Aadhaar number, staff
IDs), and voice notes when Bhashini is set up, for app functionality only, sent
to the deployment's own servers, not shared with third parties, no ads. Data
sent over plain HTTP is **not encrypted in transit**: answer the form that
way unless the relay and district service use HTTPS, and expect Play's User
Data policy, which asks for sensitive data to be sent with modern cryptography,
to weigh against a public listing until they do. Health apps also answer
Play's health apps declaration. For a closed group, use internal or closed
testing, or a managed Google Play private app.

**App Store and TestFlight.** In Xcode's Organizer, distribute the archive to
App Store Connect. The privacy answers must match
`ios/App/App/PrivacyInfo.xcprivacy` (health, name, phone number, user ID and
audio data, linked to the user, for app functionality, no tracking). App Review
looks closely at medical apps (guideline 1.4.1) and asks for a sign-in to try
the app: give a demo account on an evaluation build. Every plain-HTTP
exception in `Info.plist` (`NSExceptionAllowsInsecureHTTPLoads`, for a host
name or an IP address alike) needs a reason at review; `NSAllowsLocalNetworking`
for `.local` and single-label names does not, and HTTPS needs nothing. For
facility devices only, Apple Business Manager's custom apps or the Developer
Enterprise Program distribute through device management without a public
listing.

**Device management.** Facility devices belong under the department's mobile
device management, as the readiness document says: device encryption (on by
default on both platforms with a passcode), a screen lock, remote wipe, and
app updates pushed rather than left to each user. Install the release `.apk`
or the App Store, custom or enterprise app from there. On iOS the app keeps
the default Data Protection class, under which its files can be read once the
phone has been unlocked after starting: that lets records save and sync while
the phone is locked in a pocket. The stricter "complete" class would make the
web view's storage unreadable whenever the phone locks, and records being
saved at that moment could be lost.

## Testing

`.github/workflows/mobile.yml` runs on every pull request:

- **Android**: builds the debug APK, and the release APK and bundle
  (unsigned), then runs the debug APK with a relay on the host on three
  emulators: a Pixel 7 and a Pixel Tablet on Android 15, and a Pixel 7 on the
  newest Android image the SDK offers. How the app clears the system bars
  depends on the WebView: before version 140 Capacitor fits the web view
  inside them; from 140, as on phones that update their WebView from Google
  Play, the web view runs under them and the page pads itself by the sizes it
  is told. An emulator keeps the WebView its image shipped with: Android
  15's (124) is older than 140, and Android 17's (149), the newest image at
  the time of writing, is not. So the Android 15 runs check the first way and
  the newest image's run checks the second, the one most phones take (it
  warns on the run if a newer image ever ships a WebView older than 140). The
  second way is also checked by emulation on every pull request and by hand on
  a phone, both described below. It checks that the native bridge
  loads, the page clears the system bars, nothing scrolls sideways, each
  screen loaded at its own address renders itself, an address with no screen
  ends on the home screen instead of reloading again and again, Android back
  goes back, the relay answers over plain HTTP, there is no service worker, an
  ANM and a DHO sign in through the relay, and no page throws an error.
  Screenshots of each screen, and the phone in landscape, are attached to the
  run (`scripts/mobile/android-smoke.mjs`). The emulator jobs first replace
  the runner's Android command-line tools with version 20: older ones name the
  wrong Android version in an emulator made from an image with a minor
  version, such as 37.2, and that image's display then crashes in a loop.
  The test opens the app only once the system has heard of the installation:
  heard later, it starts an open app anew and the test loses its page.
  It also turns off Android's "isn't responding" boxes: one for the emulator's
  own launcher took the back key that was meant for the app.
- **iOS**: builds for the simulator and, unsigned, for devices, then opens the
  app on an iPhone and an iPad simulator at four screens, each at its own
  address as when iOS reloads the page, at a screen behind sign-in, which must
  pass the signed-out user on to the "not permitted" screen cleanly, and at an
  address with no screen (`scripts/mobile/ios-smoke.mjs`). The build under
  test is made for a relay at the Mac's IP address, and carries a probe that
  reports what each screen rendered to the test (`lib/native/smokeProbe.ts`;
  only this workflow turns it on, and the release build scripts refuse it).
  For every screen it checks the screen itself (not the home screen), no
  uncaught error (a hydration error included), nothing scrolling sideways, the
  header below the status bar or Dynamic Island, no service worker, and that
  the relay answers over plain HTTP at that IP address, which only the App
  Transport Security exception lets through; for the address with no screen,
  that the app ends on the home screen, having loaded the page once.
  Screenshots are attached. Signing in on iOS is not automated; check it by
  hand.

`.github/workflows/ci.yml` also runs `npm run check:app-shell` on every pull
request (`scripts/check-app-shell.mjs`). Chromium, with the export served as
Capacitor serves it on each platform and that platform's bridge on the page,
opens screens at their own address (a screen behind sign-in included, and one
twice in a row) and an address with no screen, which must end on the home
screen after one page load; and it sets the system bars' sizes on the page as
Capacitor does with WebView 140 or newer, checking that the page pads itself
clear of them on a phone upright and turned and on a tablet. It is an
emulation: the runs above are the test of the real web views.

None of these runs checks `FLAG_SECURE`, the app-switcher cover or the backup
exclusions: check those by hand. The run also attaches the debug APK and the
simulator app, for trying them without building. Both are test builds (the APK
can be inspected with debugging tools, and the simulator app reports to the
probe), never for real patients' records.

By hand on real devices before each release: sign in and register a patient
with the network off, then on again and watch it sync; print a wristband to a
real printer; share an export to Files or Drive; voice input in OPD triage;
turn the device; on an Android phone with Google Play's current WebView (140
or newer), the header and the bottom of each screen clear the status and
navigation bars, upright and turned; a tablet in split screen and an iPad in
Split View and Slide Over; the app on the cheapest phone the department will use. And the privacy
protections no emulator shows: no screenshot or recent-apps thumbnail on
Android; the cover in the iOS app switcher, Control Centre and a screen
recording; and nothing of the app's in an encrypted iPhone backup made from a
computer.

## Keeping the native projects up to date

`npm run cap:sync` copies the build and the plugins into both projects; run
it after `npm install` or a build. App code of our own lives in
`android/app/src/main/java/com/nalammesh/app/` and `ios/App/App/` (the print
plugin, the privacy cover, the backup exclusion). The app icon and splash
screens are drawn by `python3 scripts/generate-app-icons.py`. Capacitor is on
8.7.1; move to a new major version with its upgrade guide and the
`npx cap migrate` command, then run this workflow.
