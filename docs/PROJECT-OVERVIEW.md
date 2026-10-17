# Maalam

An Android-first detector app for deepfakes and harmful content. It is
**offline-first**: scans, detections, chats and settings all live in a local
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
  AI-localized image regions are cropped natively (OpenCV) and shown inline.
  Results persist in SQLite and open at `src/app/scans/[id].tsx`.
- **Protection monitoring** — pick apps to watch
  (`src/app/protected-apps.tsx`); a native accessibility service
  (`modules/app-monitor/MaalamMonitorService`) shows a draggable floating
  bubble over them. Live mode auto-scans changed screens; Manual mode is an
  overlay chat with tools (screenshot/image attach, detect link, paste link,
  verdict cards). Flagged frames become detections
  (`src/db/detections.ts`) and surface in **Alerts** (`src/app/alerts.tsx`).
- **Screen share** — `MaalamProjectionService` captures only the window or
  display the user picks in Android's permission prompt, ~one frame per
  15 s, with a persistent notification and a Stop action.
- **Learn** — offline lessons on spotting manipulated media
  (`src/learn/lessons.ts`, `src/app/(tabs)/learn.tsx`).
- **Assistant chat** — the full chat screen is not a tab; a draggable
  floating button opens it from anywhere (`src/components/FloatingChatButton.tsx`).
  It streams replies, retries errors, and accepts one image and/or one voice
  clip per message.
- **History** (`src/app/(tabs)/history.tsx`) — merged scan + detection
  timeline with filters, a safety-streak badge, coverage rings (protected-app
  screen time via Usage access, alerts, scans) and a day-grouped full view.
- **Privacy** — no account, no uploads beyond the chosen AI provider's
  requests. Optional app lock uses Android biometrics/device credential
  (`src/security/`).

Two AI providers are included and can be switched in **Detector settings** (gear icon in the chat or the pill on the Scan tab):

- **Cloud** — Google Gemini, streamed over plain HTTPS (no SDK). Needs a
  free API key.
- **Local** — Gemma 4 E2B running entirely on-device with
  [LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM) via
  `react-native-litert-lm`. Works with zero connectivity once the ~2.6 GB
  model is downloaded.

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

## Using the app

### Cloud provider (Gemini)

1. Get a free API key: <https://aistudio.google.com/apikey>
2. In the app: **Detector settings > AI provider** dropdown, choose **Cloud AI
   (Gemini)** and paste the key. The model
   list loads automatically. **Auto** chooses a suitable available model for
   the request and can fall back when a model is unavailable or rate limited.
   You can also select a specific model from the **Model** dropdown.
3. Chat normally. Free-tier rate limits apply — a 429 shows a friendly
   "wait a minute" error; tap the errored message to retry.

### Local provider (Gemma 4 E2B)

1. **Detector settings > AI provider** dropdown: choose **Local AI**.
   Only the local options are shown.
2. Tap **Download model**. ~2.6 GB, use Wi-Fi — the live status shows
   progress, speed and an ETA. **Pause** keeps a partial download for
   resuming; **Cancel** deletes it. The file only counts as ready once fully
   downloaded (it is renamed from a temp file).
3. Tap **Load model** to load it into memory (takes a while). Chat and scans
   stay disabled until the model is loaded. **Unload** frees the memory
   again; **Delete** removes the file.
4. The app detects available CPU, GPU, and physical NPU hardware. The
   **Inference backend** dropdown lists Auto plus the detected options;
   changing it unloads the model, so load it again to apply. Detection
   reports device hardware and does not guarantee every model operation will
   run on an accelerator — the runtime can fall back to CPU.
5. Local inference handles text, images and audio (voice clips are decoded
   to 16 kHz WAV on-device first). Video requires Cloud AI — the Scan tab
   shows a notice instead of running it locally.

### Context window indicator

A ring in the chat's top bar (next to the gear) fills up as the chat uses
the model's context window, i.e. how much past conversation the AI can still
remember. Tap it for details: tokens used, room left, and roughly how many
of the latest messages still fit. Gemini reports real counts after
each reply (`usageMetadata`, against the model's `inputTokenLimit`); the
local model reports its KV-cache tokens (4096-token window, set by
`LOCAL_CONTEXT_TOKENS` in `src/ai/local.ts`). Before the first reply the
number is an estimate (about 4 characters per token). Over 80% the ring
turns red; clear the chat to start fresh.

Local inference and chat history work offline after the model is downloaded.
Internet access is needed for Gemini responses and the initial model download.

## Architecture

```
index.js                       Registers the MaalamScan headless task (Android),
                               then hands off to expo-router/entry
src/app/_layout.tsx            Settings + DB init w/ retry, onboarding gate
                               (Stack.Protected), app lock, FloatingChatButton,
                               download indicator, monitor sync
src/app/onboarding.tsx         Intro slides + nickname/avatar + choose apps +
                               accessibility step (first launch only)
src/app/(tabs)/_layout.tsx     Floating tab bar: Home, Scan, History, Learn +
                               center protection button → /apps; Chat hidden
src/app/(tabs)/index.tsx       Home: greeting, mascot scene, streak, alerts bell,
                               weekly activity chart, coverage stats, quick
                               actions, safety tip, monitor preview link
src/app/(tabs)/scan.tsx        Scan: Live (app monitor or screen share), Image,
                               Video, Audio (record/pick), Text
src/app/(tabs)/chat.tsx        Assistant chat (streaming, retry, stop, clear)
src/app/(tabs)/history.tsx     Scan + detection timeline, streak, coverage rings
src/app/(tabs)/learn.tsx       Lesson list
src/app/learn/[id].tsx         Lesson detail
src/app/scans/[id].tsx         Manual-scan result: verdict report, delete
src/app/detections/[id].tsx    Monitor detection detail (maalam://detections/<id>)
src/app/apps/index.tsx         Protected-apps dashboard: status, launcher, per-app stats
src/app/apps/[packageName].tsx Per-app detection log + launcher
src/app/alerts.tsx             Unread detections inbox (marks alertsSeenAt)
src/app/protected-apps.tsx     Choose apps (searchable AppPicker allow list)
src/app/profile.tsx            Avatar, nickname, join date, protection summary
src/app/monitor-preview.tsx    In-app simulation of the monitor tools overlay
src/app/settings.tsx           System settings: theme, app lock, backup/restore,
                               about, privacy/terms links, reset all data
src/app/chat-settings.tsx      Detector settings: provider, API key, model,
                               local model download/load, backend, detection
                               prompt, clear scans
src/app/privacy.tsx, terms.tsx Legal documents (src/legal/content.ts)
src/detection/analyze.ts       Scan + frame prompts, strict JSON verdict parsing
src/detection/task.ts          Headless MaalamScan task: frame analysis +
                               quick-chat replies
src/detection/quickChat.ts     Overlay assistant: prompt + link handling
src/detection/publicLink.ts    Public URL fetch (page text, preview media)
src/detection/publicUrl.ts     URL allow-listing + HTML→text extraction
src/monitor/native.ts          AppMonitor Expo-module bridge
src/monitor/useMonitorSync.ts  Pushes monitor config to the native service
src/monitor/useMonitorService.ts  Live enabled/connected/sharing status
src/attachments/               Pickers, storage, size limits, region crops,
                               temp linked media, screen capture, clipboard
src/db/client.ts               SQLite open + PRAGMA user_version migrations
src/db/conversations.ts        Conversation row + clear-all
src/db/messages.ts             Message repository (status: done|pending|error)
src/db/scans.ts                Manual-scan rows + scan media cleanup
src/db/detections.ts           Monitor detection rows + per-day/app stats
src/history/data.ts            Timeline merge, streak calculation, day grouping
src/history/sampleData.ts      Sample data for design previews
src/learn/lessons.ts           Offline lesson content
src/security/                  Device authentication (app lock)
src/legal/content.ts           Privacy policy + terms text
src/settings/storage.ts        kv-store settings + SecureStore API key
src/settings/SettingsContext.tsx  Settings provider + local-device report
src/ai/types.ts                ChatProvider interface
src/ai/index.ts                getProvider(settings): provider switch
src/ai/gemini.ts               Gemini REST + SSE streaming, model catalog/fallback
src/ai/local.ts                LiteRT-LM engine, model download/load manager
src/ai/deviceCapabilities.ts   Hardware probe + RAM/storage compatibility
src/ai/outputQuality.ts        Degenerate-output checks for local replies
src/ai/modelInfo.ts            Model filename + expected size
src/backup/                    Backup/restore to a JSON file (chat + subset of
                               settings; never the API key or the model)
modules/local-ai-device/       Android hardware probes + native audio conversion
modules/app-monitor/           Android native module: MaalamMonitorService
                               (accessibility capture + overlay),
                               MaalamProjectionService (screen share),
                               MaalamScanTaskService (headless task),
                               OverlayAttachmentActivity, ScreenRegionCropper
src/hooks/                     useNetwork, useAiStatus, useVoiceRecorder,
                               useWeeklyActivity, useHistoryStreak
src/components/                Button/IconButton, ChatInput, MessageBubble,
                               Section, Dropdown, ContextRing, VerdictReport,
                               DetectionRow, AppPicker, AppLockScreen,
                               ActivityChart, FloatingTabBar, FloatingChatButton,
                               LiveScanPickerModal, StreakDetailsModal,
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
to the main tabs. The nickname is shown on Home and added to the AI system
prompt (`buildSystemPrompt()` in `src/settings/storage.ts`). The avatar
and nickname can be changed on the **Profile** screen (avatar icon on
Home). **Settings > Reset all data** deletes the chat, scans, detections,
all settings, the API key and the downloaded local model, then starts
again from onboarding.

**Settings > Appearance** switches between Light (default) and Dark.
**Settings > Security** enables app lock (device biometrics or screen lock;
immediate / 1 min / 5 min relock). **Settings > Data** backs up the chat
and portable settings (provider, model choices, system prompt, nickname,
theme) to a JSON file — share sheet on Android, download in the browser —
and restores it later. The backup never contains the Gemini API key, the
downloaded model, attachments, or scan/detection records.

### Home actions

The Home tab (`src/app/(tabs)/index.tsx`) shows a greeting and date, an
animated day/night scene with the Maalam fox mascot, a safety-streak pill
(opens a per-day breakdown modal), an alerts bell with an unread badge, a
profile avatar shortcut, a weekly activity chart (protected-app screen time
vs alerts; needs Usage access), coverage stats, two quick actions
(**Check content** → Scan, **Ask Maalam** → Chat), a safety-tip lesson
card, and a link to the monitor-overlay preview. To add a feature: create
a screen under `src/app/` and link it with `router.push('/route')`.

The floating tab bar shows Home, Scan, History and Learn plus a center
protection button that opens `/apps` and reflects the monitor state
(Protected / Paused / Enable / Reconnect / Choose apps / Set up). Chat is
a hidden tab route opened by the draggable floating chat button.

### Offline-first data flow

Sending a chat message:

1. The user message is inserted into `messages` (status `done`).
2. An empty assistant message is inserted (status `pending`).
3. Tokens stream into the UI; SQLite is written at most every 500 ms and a
   final write happens when generation completes (`status = 'done'`).
4. On failure the message is marked `error` with the error text — tap it to
   retry. A `pending` message still present at app start is marked
   `error` ("Generation interrupted").

Running a manual scan:

1. The Scan tab stages one attachment per kind (or pasted text).
2. `analyzeContent()` in `src/detection/analyze.ts` asks the selected
   provider for a strict-JSON verdict; the media file is copied into
   `documentDirectory/scans/`, image findings get OpenCV region crops,
   and the result is inserted into `scans`.
3. The result screen `src/app/scans/[id].tsx` shows the report; History
   lists it alongside detections. Safe results are kept too.

Monitor detections are persisted by the headless task
(`src/detection/task.ts`) — only frames flagged with ≥60 confidence
become rows, and the screenshot is moved into
`documentDirectory/detections/` (unflagged frames are deleted).

The app has one assistant chat (conversation id `main`); "Clear scans" in
the chat top bar or Detector settings deletes its messages and chat
attachments (scan media and detection screenshots live in separate
folders and are untouched). Scans and detections are browsed from the
**History** tab — the timeline shows the ten most recent items and
expands to a complete day-grouped view via "See complete history".

### Adding a new AI provider

Implement `ChatProvider` (see `src/ai/types.ts`) in a new file under
`src/ai/`, then add one line in `getProvider()` in `src/ai/index.ts`.
`generate()` receives the full message history (new user message last) and
calls `opts.onToken` for each streamed chunk.

### Changing the package name

Edit `android.package` in `app.json` (currently
`com.maalam.app`), then run `npx expo prebuild --clean` or
`npx expo run:android` again to regenerate the native project. The
`android/` directory is generated — do not edit it by hand.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Free-tier rate limit reached" | Wait ~a minute; retry by tapping the errored message. |
| "Invalid API key or model" | Re-check the key in Detector settings, or choose "Auto (best available)" as the model. |
| "Video scan requires Cloud AI" | Local AI can't take video — switch to Gemini in Detector settings, or attach a screenshot instead. |
| Live scan shows "Accessibility setup needed" | Enable Maalam in Android Settings > Accessibility (the app offers a shortcut). |
| Bubble/overlay missing over a protected app | Check the app is in the allow list and monitoring isn't paused on the Protected apps screen; toggle Maalam off/on in Accessibility settings to reconnect. |
| Screen share won't start | Use the Android prompt to pick a window or display; a foreground notification with a Stop action means it's already sharing. |
| Local model load fails | Check the device's total-RAM compatibility estimate, close other apps, and try another detected backend. Runtime memory needs vary; total RAM is an estimate, not a guarantee. |
| Local AI won't run on emulator | LiteRT-LM is ARM-only — use a physical ARM device. |
| `npm install` fails on litert-lm postinstall | It tries to fetch iOS frameworks; run `SKIP_IOS_FRAMEWORK_DOWNLOAD=1 npm install`. |
| App stops responding on first local message | Model load takes time; watch for "Loading model...". |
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
