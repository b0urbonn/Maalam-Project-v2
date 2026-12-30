# Maalam

An Android-first detector app for deepfakes and harmful content. It is
**offline-first**: scans, detections and settings all live in a local
SQLite database, so everything works with no network at all.

What it does:

- **Scan** (`src/app/(tabs)/scan.tsx`) — five modes on a segmented picker:
  image, video, audio (record or pick a file) and text run through
  `src/detection/analyze.ts`; **Live** either adds an installed app to the
  protected-app monitor and launches it, or starts a one-off Android
  screen-share session (MediaProjection) over an app window or the display.
- **Verdict reports** — every scan ends with a verdict
  (`deepfake` / `ai_generated` / `harmful` / `safe`), a confidence score,
  a summary and per-finding chips (`src/components/VerdictReport.tsx`).
  AI-localized image regions are cropped natively and shown inline.
  Results persist in SQLite and open at `src/app/scans/[id].tsx`.
- **Protection monitoring** — pick apps to watch
  (`src/app/protected-apps.tsx`); a native accessibility service
  (`modules/app-monitor/MaalamMonitorService`) shows a draggable floating
  bubble over them. Live mode auto-scans changed screens; Manual mode checks
  text, links and screenshots on demand. Flagged frames become detections
  (`src/db/detections.ts`) and surface in **Alerts** (`src/app/alerts.tsx`).
- **Screen share** — `MaalamProjectionService` captures only the window or
  display the user picks in Android's permission prompt, ~one frame per
  15 s, with a persistent notification and a Stop action.
- **Learn** — offline lessons on spotting manipulated media
  (`src/learn/lessons.ts`, `src/app/(tabs)/learn.tsx`).
- **History** (`src/app/(tabs)/history.tsx`) — merged scan + detection
  timeline with filters, coverage rings (protected-app
  screen time via Usage access, alerts, scans) and a day-grouped full view.
- **Privacy** — no account, and scanned content stays on the phone. Optional app lock uses Android biometrics/device credential
  (`src/security/`).

Detection uses the bundled ScrollShield models; see [LOCAL-AI.md](LOCAL-AI.md).

Built with Expo SDK 57 + TypeScript + expo-router.

**Students: start with the [guide](GUIDE.md)** (requirements, setup, renaming,
first run, checklist, troubleshooting).

## Prerequisites

- Node.js 20.19+ and npm
- JDK 17 (e.g. `brew install openjdk@17` on macOS)
- Android SDK (via Android Studio, or `brew install --cask android-commandlinetools`)
- A **physical ARM Android phone** is strongly recommended. The local model
  requires ARM hardware and sufficient total device RAM (6–8 GB or more is
  recommended). The app estimates compatibility from total RAM; available
  RAM can still affect whether the native runtime can load the model. It
  will not run on x86_64 emulators; arm64 emulator images on Apple Silicon
  may work but are slow.

> **No Expo Go.** The app uses native modules (LiteRT-LM, SQLite), so it
> must be built as a development build with `expo run:android`.

## Setup

**No Android Studio needed:** build in Expo's cloud with
`eas build --profile development --platform android` (profiles are in
`eas.json`), install the APK, then run `npx expo start`. See
[GUIDE.md](GUIDE.md) section 6.2. The local build below is optional.

```bash
SKIP_IOS_FRAMEWORK_DOWNLOAD=1 npm install
npx expo run:android # builds the dev client and installs on your device
```

`expo run:android` compiles the Android app (Gradle), installs it, and
starts Metro. Set `ANDROID_HOME` / `JAVA_HOME` first if they aren't in your
environment, e.g. on macOS with Homebrew:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@17
export ANDROID_HOME=$HOME/Library/Android/sdk   # Android Studio default
# or, with brew's android-commandlinetools:
# export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
```

## Architecture

```
index.js                       Registers the MaalamScan headless task (Android),
                               then hands off to expo-router/entry
src/app/_layout.tsx            Settings + DB init w/ retry, onboarding gate
                               (Stack.Protected), app lock, monitor sync
src/app/onboarding.tsx         Intro slides + nickname/avatar + choose apps +
                               accessibility step (first launch only)
src/app/(tabs)/_layout.tsx     Floating tab bar: Home, Scan, History, Learn +
                               center protection button → /apps
src/app/(tabs)/index.tsx       Home: greeting, mascot scene, alerts bell,
                               weekly activity chart, coverage stats, quick
                               actions, safety tip, monitor preview link
src/app/(tabs)/scan.tsx        Scan: Live (app monitor or screen share), Image,
                               Video, Audio (record/pick), Text
src/app/(tabs)/history.tsx     Scan + detection timeline, coverage rings
src/app/(tabs)/learn.tsx       Lesson list
src/app/learn/[id].tsx         Lesson detail
src/app/scans/[id].tsx         Manual-scan result: verdict report, delete
src/app/detections/[id].tsx    Monitor detection detail (maalam://detections/<id>)
src/app/apps/index.tsx         Protected-apps dashboard: status, launcher, per-app stats
src/app/apps/[packageName].tsx Per-app detection log + launcher
src/app/alerts.tsx             Unread detections inbox (marks alertsSeenAt)
src/app/protected-apps.tsx     Choose apps (searchable AppPicker allow list)
src/app/profile.tsx            Avatar, nickname, join date, protection summary
src/app/settings.tsx           System settings: theme, app lock, backup/restore,
                               about, privacy/terms links, reset all data
src/app/detector-settings.tsx  Detector status, hardware delegate, audio test
src/app/privacy.tsx, terms.tsx Legal documents (src/legal/content.ts)
src/detection/analyze.ts       Scan + frame prompts, strict JSON verdict parsing
src/detection/task.ts          Headless MaalamScan task: frame analysis +
                               manual checks
src/detection/manualCheck.ts   Manual mode: text, link and attachment checks
src/db/legacyChat.ts           Clears messages from versions that had a chat
src/ai/ScrollShieldEngine.ts   Two-stage TFLite detector
src/detection/publicLink.ts    Public URL fetch (page text, preview media)
src/detection/publicUrl.ts     URL allow-listing + HTML→text extraction
src/monitor/native.ts          AppMonitor Expo-module bridge
src/monitor/useMonitorSync.ts  Pushes monitor config to the native service
src/monitor/useMonitorService.ts  Live enabled/connected/sharing status
src/attachments/               Pickers, storage, size limits, region crops,
                               temp linked media
src/db/client.ts               SQLite open + PRAGMA user_version migrations
src/db/scans.ts                Manual-scan rows + scan media cleanup
src/db/detections.ts           Monitor detection rows + per-day/app stats
src/history/data.ts            Timeline merge, day grouping
src/learn/lessons.ts           Offline lesson content
src/security/                  Device authentication (app lock)
src/legal/content.ts           Privacy policy + terms text
src/settings/storage.ts        kv-store settings
src/settings/SettingsContext.tsx  Settings provider + local-device report
src/ai/deviceCapabilities.ts   Hardware probe + RAM/storage compatibility
src/backup/                    Backup/restore to a JSON file (nickname, theme,
                               detector backend)
modules/local-ai-device/       Android hardware probes + native audio conversion
modules/app-monitor/           Android native module: MaalamMonitorService
                               (accessibility capture + overlay),
                               MaalamProjectionService (screen share),
                               MaalamScanTaskService (headless task),
                               OverlayAttachmentActivity, ScreenRegionCropper
src/hooks/                     useDetectorStatus, useVoiceRecorder,
                               useWeeklyActivity
src/components/                Button/IconButton, Section, Dropdown, VerdictReport,
                               DetectionRow, AppPicker, AppLockScreen,
                               ActivityChart, FloatingTabBar,
                               LiveScanPickerModal,
                               CoverageRings, TimelineList, ProfileAvatar,
                               MascotImage, Popup + PopupProvider, Banner,
                               AudioChip, DownloadStatusIndicator, and more
src/utils/confirm.ts           Confirm/message dialogs (Android + web)
src/motion.ts, typography.ts, theme.ts  Motion presets, text styles, colors
src/generated/                 Bundled-asset helpers (mascot poster, onboarding
                               images; .web.ts variants for the browser)
plugins/withFrescoAnimatedWebp Config plugin enabling animated WebP on Android
tests/                         Node test files (node --test tests/*.test.cjs)
demo-video/                    Standalone Remotion promo video project
                               (npm run render:all → 81s landscape+portrait,
                               npm run render:60 → 60s pair)
```

### Onboarding and profile

On first launch the app shows `src/app/onboarding.tsx`: four illustrated
intro slides (edit the `SLIDES` array), a nickname + avatar step (DiceBear
Micah avatars generated offline in `src/components/ProfileAvatar.tsx`), a
protected-app picker, and a step that opens Android's accessibility
settings to enable the monitor. Finishing sets the `onboarded` and
`joinedAt` settings, and the root layout's `Stack.Protected` guard swaps
to the main tabs. The nickname is shown on Home. The avatar
and nickname can be changed on the **Profile** screen (avatar icon on
Home). **Settings > Reset all data** deletes scans, detections and all
settings, then starts again from onboarding.

**Settings > Appearance** switches between Light (default) and Dark.
**Settings > Security** enables app lock (device biometrics or screen lock;
immediate / 1 min / 5 min relock). **Settings > Data** backs up the
nickname, theme and detector backend to a JSON file and restores them later.
Scans and detections are not included.

### Home actions

The Home tab (`src/app/(tabs)/index.tsx`) shows a greeting and date, an
animated day/night scene with the Maalam fox mascot, an alerts bell with an unread badge, a
profile avatar shortcut, a weekly activity chart (protected-app screen time
vs alerts; needs Usage access), coverage stats, two quick actions
(**Check content** → Scan, **View history** → History), a safety-tip lesson
card, and a link to the monitor-overlay preview. To add a feature: create
a screen under `src/app/` and link it with `router.push('/route')`.

The floating tab bar shows Home, Scan, History and Learn plus a center
protection button that opens `/apps` and reflects the monitor state
(Protected / Paused / Enable / Reconnect / Choose apps / Set up).

### Offline-first data flow

Running a manual scan:

1. The Scan tab stages one attachment per kind (or pasted text).
2. `analyzeContent()` in `src/detection/analyze.ts` runs the bundled
   models and scam rules; the media file is copied into
   `documentDirectory/scans/`, image findings get region crops,
   and the result is inserted into `scans`.
3. The result screen `src/app/scans/[id].tsx` shows the report; History
   lists it alongside detections. Safe results are kept too.

Monitor detections are persisted by the headless task
(`src/detection/task.ts`) — only frames flagged with ≥60 confidence
become rows, and the screenshot is moved into
`documentDirectory/detections/` (unflagged frames are deleted).

Scans and detections are browsed from the
**History** tab — the timeline shows the ten most recent items and
expands to a complete day-grouped view via "See complete history".

### Changing the package name

Edit `android.package` in `app.json` (currently
`com.maalam.app`), then run `npx expo prebuild --clean` or
`npx expo run:android` again to regenerate the native project. The
`android/` directory is generated — do not edit it by hand.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Live scan shows "Accessibility setup needed" | Enable Maalam in Android Settings > Accessibility (the app offers a shortcut). |
| Bubble/overlay missing over a protected app | Check the app is in the allow list and monitoring isn't paused on the Protected apps screen; toggle Maalam off/on in Accessibility settings to reconnect. |
| Screen share won't start | Use the Android prompt to pick a window or display; a foreground notification with a Stop action means it's already sharing. |
| `npm install` fails on litert-lm postinstall | It tries to fetch iOS frameworks; run `SKIP_IOS_FRAMEWORK_DOWNLOAD=1 npm install`. |
| App asks to unlock every time | App lock is on; change the relock delay in Settings > Security or turn it off. |

## Verify (for maintainers)

```bash
npx tsc --noEmit
npx expo lint
npx expo-doctor
node --test tests/*.test.cjs        # unit tests for pure helpers
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleDebug
./gradlew assembleRelease          # signed, installable release APK
```
