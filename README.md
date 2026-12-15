# Maalam

An Android-first Expo app that detects deepfakes, AI-generated media and
harmful content. The Scan tab checks images, video clips, voice recordings
and pasted text, and a Live mode watches an installed app you choose or an
app window/display you share through Android's screen-share prompt. A native
accessibility monitor can also watch protected apps in the background: a
floating bubble auto-scans the screen in Live mode, or lets you check links
and screenshots yourself in Manual mode. Flagged results land in Alerts and
History with a verdict, confidence score and localized findings. Offline
Learn lessons teach you to spot fakes, and a built-in assistant answers
questions in chat.

Detection runs entirely on-device with **ScrollShield**, a bundled 2-stage
FP16 TFLite pipeline (~5.15 MB): Stage 1 (MobileNetV3-Small + SRM residual
kernels + temporal flicker head) classifies video/deepfake content, and
Stage 2 (English/Tagalog byte-CNN) classifies scam, phishing and social-
engineering text, backed by a deterministic scam-rules engine. No model
download and no API key are needed for detection, and scanned content stays
on the device. Google Gemini is used only for the optional assistant chat,
with an API key you provide. Everything is stored in local SQLite; no
account is needed. The Android app uses native modules, so run it in a
development build; Expo Go is not supported.

## Documentation

See **[docs/README.md](docs/README.md)** for the documentation index.

- [Student setup and project guide](docs/GUIDE.md)
- [Architecture and data flow](docs/ARCHITECTURE.md)
- [Local AI, attachments, and device requirements](docs/LOCAL-AI.md)
- [Cloud Gemini provider and fallback](docs/CLOUD-AI.md)
- [Android hardware detector module](docs/LOCAL-DEVICE.md)
- [Full project overview](docs/PROJECT-OVERVIEW.md)

## Download

Grab the installable APK from
[Releases](https://github.com/b0urbonn/Maalam-Project-v2/releases)
(debug-signed, ARM devices).

## Quick start

Install packages, then run the Android development build on an ARM phone:

```bash
SKIP_IOS_FRAMEWORK_DOWNLOAD=1 npm install
npx expo run:android
```

For the Expo tunnel, install a development APK first, then run:

```bash
npx expo start --dev-client --tunnel
```

A release APK can be built locally with
`cd android && ./gradlew assembleRelease` — see [the guide](docs/GUIDE.md).
The ScrollShield models ship inside the app, so detection works offline
out of the box. Setup, cloud build and device requirements are in the
[student guide](docs/GUIDE.md).

## Promo video

`demo-video/` is a standalone Remotion project that renders the product demo
(neural voiceover, captions, music):

```bash
cd demo-video && npm install
npm run render:all   # 81s landscape + portrait
npm run render:60    # 60s landscape + portrait
```

## License

MIT — see [LICENSE](LICENSE).
