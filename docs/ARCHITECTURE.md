# Architecture and data flow

## App entry and navigation

`src/app/_layout.tsx` loads settings (`SettingsProvider`), opens and migrates
SQLite (with a 12 s timeout and a retry screen), warms up the detector, preloads the mascot animation, and starts `useMonitorSync`
(which keeps the native monitor's config in step with settings). Two
`Stack.Protected` guards show onboarding until it is completed, then the main
app.

`src/app/(tabs)/_layout.tsx` renders a custom `FloatingTabBar` with four tabs:
Home, Scan, History and Protection. `useProtection` gives every screen the same
protection state, text and next action. `PopupProvider`
(blur-backed dialogs) wraps everything.

Detector settings live in `src/app/detector-settings.tsx` (detector status,
hardware delegate, speech model, audio capture test). Appearance, about and
reset live in `src/app/settings.tsx`.

## Scan and detection pipeline

`src/detection/analyze.ts` runs everything through the bundled ScrollShield
models and scam rules (see [LOCAL-AI.md](LOCAL-AI.md)):

- **Manual scans** (`analyzeContent`): an image, video, audio clip or pasted
  text gives a verdict (`deepfake | ai_generated | harmful | safe`), a
  confidence and findings, some with a normalized `region`. Safe results are
  kept too. Media is copied into `documentDirectory/scans/` and the row lands
  in the `scans` table; `src/app/scans/[id].tsx` shows the full result.
- **Monitor frames** (`analyzeFrame`): only flagged results with confidence
  of at least 60 become detections; everything else is discarded.

### Visible steps

`src/detection/process.ts` records each check as ordered steps (frames, AI
scores, text, speech, scam signs, result). `ProcessTimeline` draws them while a
manual scan runs and again on the result page, from the `process` column. For
live checks the headless task sends the steps through `reportProcess`; the
bubble panel and the Scan tab show the newest one. Frame previews are the exact
192x192 images given to Stage 1.

### Speech to text

`src/speech/model.ts` downloads Omnilingual ASR 300M CTC (int8, Apache-2.0) once
and the native module checks its SHA-256. `CtcSpeechModel.kt` runs it with ONNX
Runtime. Files are transcribed for up to 60 s in chunks of up to 8 s. During
screen sharing, `LiveSpeech.kt` captures the playing sound in chunks of up to
6 s and keeps the last 30 s of text; if the phone is too slow it skips old sound
and says so. Without the model, files use the phone's offline recognizer if it
has one (Android 13+). Audio is never sent anywhere.

On Android the frames are captured by the monitor service and analysed in a
headless task (`index.js` registers `MaalamScan` → `src/detection/task.ts`).
The task re-checks onboarding/monitoring settings, analyses the frame, crops finding regions, moves flagged screenshots
into `documentDirectory/detections/`, inserts the `detections` row and calls
`AppMonitor.reportResult`. It has a JS-side abort inside the service's
120 s headless-task timeout.

The same task also serves `mode: 'manualCheck'` requests from the overlay's
Manual mode: up to 5000 characters of text and one validated attachment under
`cacheDirectory/monitor-attachments/` go through
`src/detection/manualCheck.ts`, which runs `analyzeContent` on each part,
keeps the strongest verdict and reports it via `AppMonitor.reportQuickReply`.

### Public links in Manual mode

When the text contains a public link and nothing is attached,
`src/detection/publicLink.ts` fetches the page directly: no cookies, 25 s
timeout, at most 1 MB of page and 12 000 characters of text.
`src/detection/publicUrl.ts` rejects credentials, localhost, private IPs and
non-web schemes. Preview media (at most 12 MB) is downloaded to
`cacheDirectory/linked-media/`, checked on the phone, then deleted. The result
states what was checked. If the page cannot be opened, only the text and the
link address are checked.

## Local persistence

- `src/db/client.ts` owns the SQLite database (`chat.db`) and ordered schema
  migrations: `conversations` + `messages`, then `image_uri`/`audio_uri`
  columns, `detections`, `scans`, and the per-app detection index.
- `src/db/legacyChat.ts` deletes messages saved by versions that had an
  assistant chat. The `conversations` and `messages` tables are no longer used.
- `src/db/scans.ts` / `src/db/detections.ts` store manual scans and monitor
  detections plus helpers for unread counts, per-day stats and per-app
  listings; deletes also remove the associated media and finding crops.
- `src/settings/storage.ts` stores regular settings in Expo SQLite KV Store
  (backend, theme, monitored apps, monitoring switch, alertsSeenAt).
- `src/attachments/files.ts` copies picked images and recordings into
  `documentDirectory/attachments/` and scan media into
  `documentDirectory/scans/`. Detection screenshots live in `documentDirectory/detections/`,
  finding crops in `detection-crops/`, and transient
  files (linked media, monitor attachments, app icons) in `cacheDirectory/`.

## RAM and device detection

`src/ai/deviceCapabilities.ts` combines the native hardware probe with model
memory estimates. Total physical RAM is used for the compatibility estimate.
Current available RAM is sampled independently and shown as live status; it is
not the model-loading gate. Native engine allocations can still fail at
runtime. The recommended backend prefers NPU when the accelerator memory
estimate fits and hardware is detected, then GPU, then CPU.

The Android probe in `modules/local-ai-device/` reads device and ABI details,
physical and available memory, storage, NNAPI accelerator devices and an
available OpenCL GPU. A cheaper `getResources()` refreshes only the live
values without re-opening drivers. Physical NPU presence and successful
LiteRT model execution on that backend are distinct facts. LiteRT can fall
back to CPU.

`src/settings/SettingsContext.tsx` performs the full hardware scan when local
AI is selected, then refreshes RAM and storage periodically while the app is
in the foreground. Refreshing the display keeps the previous configuration
visible while the resource sample updates.

## UI, motion, and dialogs

Reusable buttons and icon buttons are in `src/components/Button.tsx`. The
theme lives in `src/theme.ts`; light/dark preference is saved with the other
settings. Shared motion presets are in `src/motion.ts` and text styles in
`src/typography.ts`; `SmoothPressable` and
`AccessibilityPreferences.useReduceMotion` respect the reduced-motion
setting. The Home screen draws an animated day/night pixel scene and the
MascotImage fox (an animated WebP decoded by Fresco via the
`plugins/withFrescoAnimatedWebp` config plugin; the first-pose poster is
bundled in `src/generated/mascotPoster.ts`).

App confirmation dialogs use `src/components/Popup.tsx` and
`src/utils/confirm.ts`. They blur the app surface behind the dialog. System
permission sheets, the Android image picker and the MediaProjection consent
prompt are owned by Android and are outside the app's popup layer.

## Protected-app monitoring and screen share

`modules/app-monitor/` is a local Expo module surfaced to JS through
`src/monitor/native.ts`. Three Android components do the work:

- **`MaalamMonitorService`** (accessibility service) tracks the foreground
  app; while a protected app is open it shows a draggable floating bubble
  and, in Live mode, captures the screen when it changes — debounced,
  rate-limited by `minIntervalMs`, and deduplicated with a difference hash
  plus the visible-text snapshot (secure windows are skipped).
  While protection is on it also runs as a foreground service. Without that,
  swiping Maalam out of recents kills the process, and Android then treats the
  service as crashed and does not bind it again until the user turns it off and
  on. A phone maker's own force-stop can still turn it off.
- **`MaalamProjectionService`** (foreground service with MediaProjection)
  handles the Live-tab screen-share flow: it captures only the app window or
  display the user picks in Android's consent prompt, in bursts of four
  frames at least 1.8 s apart, shows a persistent notification with a Stop action, and also serves
  one-off `captureScreenOnce` screenshots (4 s countdown, then stops) used by
  the overlay's Attach tool.
- **`MaalamScanTaskService`** is a React Native HeadlessJsTaskService with a
  120 s timeout that starts the `MaalamScan` JS task for each captured frame
  and each manual-mode request (see "Scan and detection pipeline").

Each flagged frame is persisted as a detection (`src/db/detections.ts`); the
Alerts screen shows detections newer than `alertsSeenAt` and marks them seen.
Detection detail screens are reachable in-app and via
`maalam://detections/<id>` deep links from the overlay.

The floating bubble's ring color reflects monitor state: green while live
monitoring is idle, purple while a capture/scan is in flight, red when a
frame is flagged, and orange in Manual mode. Tapping it opens the monitor
tools popup — a themed card that follows the app's light/dark setting
(`darkTheme` in `MonitorConfig`, synced through `useMonitorSync` alongside
`enabled`, the package allow list, labels, and `minIntervalMs` — 8 s for the
cloud provider, 15 s for local). The header is an icon chain — monitored app
icon, an animated link connector, the Maalam icon with a state dot — flanked
by an "open Maalam" shortcut and a close button. Below it, a single oblong
toggle animates between **Live Mode** (auto screen scans) and **Manual
Mode** (on-demand inspection).

Manual mode shows what was submitted, the check results and inline verdict
cards. A "+" button reveals the tools: Attach (image picker through
`OverlayAttachmentActivity`), Detect link (reads a URL off the monitored screen
and cycles multiple links) and Paste link (clipboard). Submissions run the
`manualCheck` headless path.

Settings and status flow through the bridge both ways: `useMonitorSync`
pushes config changes instantly via `SharedPreferences`, and
`useMonitorService` polls `{enabled, connected, sharing}` once a second
while the app is foregrounded.

`src/app/protected-apps.tsx` edits the monitored
list, and `src/app/(tabs)/apps.tsx` is the Protection tab (status,
launcher grid, per-app alert stats).
