# Changelog

All notable changes to Maalam are documented here. Each release APK is
attached to the matching GitHub Release.

## [Unreleased]

### Added
- **Audio capture test** (Detector & AI settings): measures, per protected
  app, whether Android lets Maalam capture its playback audio. Saves sound
  levels only, never audio. Needs Android 10 or later.

### Changed
- **Live scan input**: screen sharing now scans bursts of 4 frames about
  120 ms apart instead of single frames, and live frames are cropped to the
  video area before Stage 1, matching how the model was trained. Text
  recognition still reads the full frame. Not yet measured on a device.
- Region crops and highlight boxes now use Android's own graphics classes.
  Highlight boxes are cyan as intended; they were drawn almost black before.

### Removed
- **Monitor overlay preview**: it saved simulated detections into the real
  detection history.
- OpenCV (about 23 MB in the APK) and unused source files.

---

## [1.1.0] — 2026-12-04

### Added
- **Flagged-region visualization**: ML Kit OCR bounding boxes now localize
  the exact text that triggered scam/platform-label findings. The alert
  popup shows a full frame with OpenCV-drawn highlight boxes plus a zoomed
  crop per finding; detection/scan detail screens show the annotated frame.
- **C2PA Content Credentials detection**: native scanner reads embedded
  provenance manifests (JUMBF/c2pa chunks) and flags files declaring
  AI/synthetic generation (OpenAI, Firefly, Midjourney, Sora, Veo, Kling,
  etc.). Works on original media files (manual scans); screenshots strip
  provenance so live captures rarely carry it.
- **Platform AI-label detection**: recognizes "Made with AI", "AI info",
  "Altered or synthetic content" (YouTube), "Created by AI", "AI creator",
  "Virtual influencer", "Labeled as AI", and Tagalog variants — reported as
  an `ai_generated` warning, never a scam alert.
- **Detection feedback**: "Was this accurate?" (Accurate / False positive)
  on detection and scan detail screens, persisted in SQLite for retraining.
- **Stage 1 score breakdown**: findings now show per-class model scores
  (AI / Deepfake / Real / UI %) so verdicts are explainable.
- **Worldwide scam corpus**: scam rules expanded to 83 patterns covering
  tech-support, government/tax, romance, job, crypto, bank impersonation,
  lottery, customs, pet, and friend-in-trouble scams (EN + Tagalog/Taglish).

### Changed
- **Verdict tiers**: `ai_generated` renders as an amber content warning;
  only `deepfake`/`harmful` produce red alerts.
- **Scanning no longer pauses** when an alert/report popup is open; overlays
  are hidden during capture and restored after.
- **Alert lifecycle**: live alert popups and the red bubble badge auto-clear
  after ~6s; manual scan results stay persistent.
- **UI-boilerplate filter**: platform chrome text ("What's on your mind?",
  "Go to profile", like/comment/share labels) is stripped before Stage 2 and
  scam scoring — fixes false "harmful" flags on normal social feeds.
- **Physical sanity veto**: frames the model itself scores as dominant
  `NonVideo_UI_Scroll` can no longer be flagged as AI-generated video.
- **Stage 2 thresholds raised** (live 0.52→0.70, scans 0.50→0.62–0.65) to cut
  borderline false positives on social comments/captions.
- **Honest labeling**: "AI-Generated Video" renamed to "AI-Generated Content"
  since analysis covers captured frames, not full video.

### Models
- **Stage 1 → `v3_social_ai_and_filters`**: retrained with social-media AI
  content (AI influencers, AI music/dance, screen-recorded TikToks/Reels with
  UI). Test acc 87.3% on a larger, harder set (528 AI samples vs 236);
  Face_Deepfake recall up to 79.5%. Previous model kept as `.bak` locally.
- Stage 2 and scam rules unchanged.

### Fixed
- Scanning previously stalled while a report popup was open.
- Regex bugs in scam rules (e.g. "Microsoft tech support call now").

---

## [1.0.3] — earlier
- Redesigned monitor tools overlay; monitored-app scanning baseline.
