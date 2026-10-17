# Project documentation

Use this page to find setup steps and technical references for **Maalam** —
an Android-first, offline-first detector for deepfakes, AI-generated media
and harmful content (image/video/audio/text scans, verdict reports,
protected-app and screen-share monitoring, a quick-check assistant overlay,
offline lessons, history, and an assistant chat).

## Start here

- [Student guide](GUIDE.md): requirements, computer setup, Android builds
  (dev client and release APK), first launch, renaming, extension checklist,
  useful commands and troubleshooting.
- [Full project overview](PROJECT-OVERVIEW.md): features (scan, live scan,
  verdicts, monitor, learn, history, chat), navigation, onboarding, settings,
  offline flow and extension examples.

## Technical references

- [Architecture and data flow](ARCHITECTURE.md): screen routing, providers,
  persistence, backup, chat streaming, scan/detection pipeline and the
  protected-app monitor.
- [Local AI](LOCAL-AI.md): Gemma 4 E2B setup, model lifecycle, hardware choices,
  local image and voice input, RAM and troubleshooting.
- [Cloud AI](CLOUD-AI.md): Gemini REST/SSE integration, model selection,
  attachment routing (image/video/audio), adaptive quota fallback and API-key
  storage.
- [Android local-device module](LOCAL-DEVICE.md): RAM/storage probes, NNAPI and
  OpenCL detection, native audio conversion and module build notes.
- The `modules/app-monitor/` native module powers protected-app monitoring:
  `MaalamMonitorService` (accessibility capture + floating overlay),
  `MaalamProjectionService` (MediaProjection screen share) and
  `MaalamScanTaskService` (headless analysis). Its JS bridge lives in
  `src/monitor/` and the analysis pipeline in `src/detection/`.
- `demo-video/` is a standalone Remotion project that renders the promo
  video (`npm run render:all` for the 81s landscape+portrait pair,
  `npm run render:60` for the 60s pair).

## Project conventions

- App routes are in `src/app/` and use Expo Router.
- Android native configuration comes from `app.json` and the local Expo module;
  the generated `android/` folder is ignored.
- Keep API keys out of source control. Gemini keys are saved with Android
  SecureStore and are excluded from backups.
- Add SQLite schema changes as new ordered migrations in `src/db/client.ts`;
  don't edit an already released migration.
- Check code changes with `npx tsc --noEmit`, `npx expo lint`, and
  `npx expo-doctor`. Native Android builds are listed in the [guide](GUIDE.md).
