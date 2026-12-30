# Project documentation

Use this page to find setup steps and technical references for **Maalam** —
an Android-first, offline-first detector for deepfakes, AI-generated media
and harmful content (image/video/audio/text scans, verdict reports,
protected-app and screen-share monitoring, a quick-check overlay,
offline lessons and history).

## Start here

- [Student guide](GUIDE.md): requirements, computer setup, Android builds
  (dev client and release APK), first launch, renaming, extension checklist,
  useful commands and troubleshooting.
- [Full project overview](PROJECT-OVERVIEW.md): features (scan, live scan,
  verdicts, monitor, learn, history), navigation, onboarding, settings,
  offline flow and extension examples.

## Technical references

- [Architecture and data flow](ARCHITECTURE.md): screen routing,
  persistence, backup, scan/detection pipeline and the
  protected-app monitor.
- [On-device detector](LOCAL-AI.md): the two bundled models, scam rules, live
  monitor behaviour and metrics.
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
- Add SQLite schema changes as new ordered migrations in `src/db/client.ts`;
  don't edit an already released migration.
- Check code changes with `npx tsc --noEmit`, `npx expo lint`, and
  `npx expo-doctor`. Native Android builds are listed in the [guide](GUIDE.md).
