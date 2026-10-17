# Architecture and data flow

## App entry and navigation

`src/app/_layout.tsx` loads settings (`SettingsProvider`), opens and migrates
SQLite (with a 12 s timeout and a retry screen), refreshes the local model's
on-disk status, preloads the mascot animation, and starts `useMonitorSync`
(which keeps the native monitor's config in step with settings). Two
`Stack.Protected` guards show onboarding until it is completed, then the main
app. When app lock is enabled the layout overlays `AppLockScreen` — on cold
start and again when the app returns from the background after the configured
delay (immediately, 1 min, or 5 min).

`src/app/(tabs)/_layout.tsx` renders a custom `FloatingTabBar`: four visible
tabs (Home, Scan, History, Learn) with a sliding selection pill, plus a large
center **protection button** that opens `/apps` and reflects the monitor
state (green Protected, grey Paused, amber setup states — Enable / Reconnect /
Choose apps / Set up). The Chat route is hidden (`href: null`) and is opened
by the draggable `FloatingChatButton` overlay or Home's quick actions; the
whole bar slides away while Chat is open. `PopupProvider` (blur-backed
dialogs) and `DownloadStatusIndicator` (model-download progress chip) wrap
everything.

Detector settings live in `src/app/chat-settings.tsx` (provider, API key,
Gemini model, local model download/load, inference backend, detection
prompt, clear scans). Appearance, app lock, backup/restore, about and reset
live in `src/app/settings.tsx`; the avatar/nickname live in
`src/app/profile.tsx`.

## Message and provider flow

1. `src/app/(tabs)/chat.tsx` ensures the `main` conversation exists.
2. It stores the new user message and a pending assistant message in SQLite.
3. `src/ai/index.ts` selects `createGeminiProvider` or `createLocalProvider`
   from the current settings.
4. The provider emits answer chunks through `GenerateOptions.onToken`.
   Chat updates the visible message in batches and writes progress to SQLite.
5. Chat marks the answer done, or stores the error so it can be retried.

`src/ai/types.ts` defines the shared `ChatProvider`, `ChatMessage`, and
`GenerateOptions` contracts. When a new app launch finds a pending assistant
message, it marks generation interrupted. The app has one chat thread, with id
`main`. The same `getProvider(settings)` providers are reused by the Scan tab,
the background monitor and the overlay quick-chat — only the prompt and
attachment fields differ.

## Scan and detection pipeline

`src/detection/analyze.ts` holds the two detection prompts and the strict
verdict parser:

- **Manual scans** (`analyzeContent`): the Scan tab stages an image, video,
  audio clip or pasted text; the provider is asked for a JSON-only verdict —
  `{flagged, verdict, confidence, summary, findings[]}` where verdict is
  `deepfake | ai_generated | harmful | safe` and each finding may carry a
  normalized `region` (0–1 coordinates). Safe results are returned and
  persisted too. The media file is copied into `documentDirectory/scans/`,
  image findings get OpenCV-cropped region images
  (`src/attachments/regionCrops.ts` → native `cropDetectedRegions`), and the
  row lands in the `scans` table (`src/db/scans.ts`) before the app navigates
  to `src/app/scans/[id].tsx`.
- **Monitor frames** (`analyzeFrame`): captured screenshot + visible text are
  sent with a conservative monitor prompt. Only `flagged` results with
  confidence ≥ 60 become detections; everything else returns null and the
  frame is discarded.

On Android the frames are captured by the monitor service and analysed in a
headless task (`index.js` registers `MaalamScan` → `src/detection/task.ts`).
The task re-checks onboarding/monitoring settings, reloads the local model
status, analyses the frame, crops finding regions, moves flagged screenshots
into `documentDirectory/detections/`, inserts the `detections` row and calls
`AppMonitor.reportResult`. It has a 110 s JS-side abort inside the service's
120 s headless-task timeout.

The same task also serves `mode: 'quickChat'` requests from the overlay's
manual-mode chat: a ≤5000-char prompt, up to six previous messages and one
validated attachment under `cacheDirectory/monitor-attachments/` go through
`src/detection/quickChat.ts`, which runs the provider with a concise
safety-assistant prompt and reports back via `AppMonitor.reportQuickReply`.

### Public links in quick chat

When a quick-chat prompt contains a public http(s) URL and no attachment,
`src/detection/publicLink.ts` fetches it directly — no cookies, no signed-in
session, 25 s timeout, ≤1 MB page, ≤12 000 chars of extracted text
(`src/detection/publicUrl.ts` strips scripts/styles and rejects credentials,
localhost, private IPs and non-web schemes). OpenGraph/Twitter preview media
is downloaded to `cacheDirectory/linked-media/` (≤12 MB) and attached. A
`Scope:` line tells the model exactly what was retrieved (full media, preview
image only, or text only); login walls and near-empty pages are rejected with
an "attach a screenshot instead" message. Local AI cannot take video, so a
linked video under the local provider fails with a pointer to Cloud AI.

## Local persistence

- `src/db/client.ts` owns the SQLite database (`chat.db`) and ordered schema
  migrations: `conversations` + `messages`, then `image_uri`/`audio_uri`
  columns, `detections`, `scans`, and the per-app detection index.
- `src/db/messages.ts` and `src/db/conversations.ts` hold chat queries.
  `clearAllConversations` deletes messages, conversations and chat
  attachments.
- `src/db/scans.ts` / `src/db/detections.ts` store manual scans and monitor
  detections plus helpers for unread counts, per-day stats and per-app
  listings; deletes also remove the associated media and finding crops.
- `src/settings/storage.ts` stores regular settings in Expo SQLite KV Store
  (provider, models, backend, prompt, nickname, avatar, theme, monitored
  apps, monitoring switch, alertsSeenAt, app-lock flags). The Gemini API key
  uses Expo SecureStore on Android and session storage in the browser.
- `src/attachments/files.ts` copies chat images and recordings into
  `documentDirectory/attachments/` and scan media into
  `documentDirectory/scans/` (so "Clear scans"/"Clear chat" cannot wipe scan
  history). Detection screenshots live in `documentDirectory/detections/`,
  finding crops in `detection-crops/`, the model in `models/`, and transient
  files (linked media, monitor attachments, app icons) in `cacheDirectory/`.
- `src/backup/` exports one JSON file containing the conversations, messages
  and portable settings (provider, Gemini model, local backend, system
  prompt, nickname, theme). It never contains the API key, the downloaded
  model, attachments, or scan/detection records; restore wipes current chat
  first and drops restored `pending` messages to `error`.

## Downloaded model lifecycle

`src/ai/local.ts` owns model download, resume, pause, cancel, load and unload
state. Downloads first go to a partial file and move into the model location
only after they finish. Pause keeps the partial file plus resume data in the
KV store; cancel removes both. The settings screen shows progress, transfer
speed and an ETA, mirrored app-wide by `DownloadStatusIndicator`.

The LiteRT-LM engine is loaded on request and kept in a module singleton while
the app runs. Text chat loads the text configuration. An image or audio
message loads the multimodal configuration on demand (vision encoder on GPU
when available, audio encoder on CPU). If the input configuration or selected
backend changes, the engine is unloaded and reloaded. A new local
conversation after a restart gets a compact transcript (≤3000 chars) of the
persisted chat prepended to the first message, because LiteRT-LM
conversations cannot be seeded with history. Per-conversation handles used
by scans, monitor frames and quick chat are released after each call.

Reply quality is guarded: a degenerate-repetition check and an
unexpected-language check discard bad answers (`src/ai/outputQuality.ts`),
and accelerator memory failures retry on CPU. The engine library exposes no
immediate cancellation API for a running native generation; Stop prevents
more tokens from being shown while native generation finishes.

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
`src/typography.ts`; `SmoothPressable`, `AnimatedNumber`, `PulseRing` and
`AccessibilityPreferences.useReduceMotion` respect the reduced-motion
setting. The Home screen draws an animated day/night pixel scene and the
MascotImage fox (an animated WebP decoded by Fresco via the
`plugins/withFrescoAnimatedWebp` config plugin; the first-pose poster is
bundled in `src/generated/mascotPoster.ts`). The message input keeps
attachment, text, voice and send controls in one row, and the chat screen
uses `KeyboardAvoidingView`.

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
- **`MaalamProjectionService`** (foreground service with MediaProjection)
  handles the Live-tab screen-share flow: it captures only the app window or
  display the user picks in Android's consent prompt, at most one frame per
  15 s, shows a persistent notification with a Stop action, and also serves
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

Manual mode offers a chat thread: user bubbles (with attached-image
previews), assistant replies, status messages, and inline verdict cards. A
"+" button in the composer reveals the tools — Attach (one-shot screenshot
or image picker through `OverlayAttachmentActivity`), Detect link (reads a
URL off the monitored screen via accessibility and cycles multiple links),
and Paste link (clipboard). Submissions run the `quickChat` headless path;
verdicts appear as in-thread cards with **View result** (full report popup)
and **Open app** (`maalam://detections/<id>`).

Settings and status flow through the bridge both ways: `useMonitorSync`
pushes config changes instantly via `SharedPreferences`, and
`useMonitorService` polls `{enabled, connected, sharing}` once a second
while the app is foregrounded. Usage stats for the Home weekly chart and the
History coverage rings come from Android's Usage access permission —
`hasUsageAccess`, `openUsageAccessSettings`, `getDailyUsage` — never from
accessibility capture.

`src/app/monitor-preview.tsx` is an in-app simulation of this overlay used
for design iteration and as the web stand-in; keep it visually in sync with
`MaalamMonitorService`. `src/app/protected-apps.tsx` edits the monitored
list, and `src/app/apps/index.tsx` is the protection dashboard (status,
launcher grid, per-app alert stats).
