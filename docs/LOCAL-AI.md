# On-Device AI (ScrollShield)

Maalam uses **ScrollShield**, a built-in **2-Stage Cascaded FP16 `.tflite` pipeline** (~5.15 MB total, bundled directly inside the APK via `react-native-fast-tflite`), as the **sole detection model** across the entire app, plus a deterministic **scam rules engine** (`src/detection/scamRules.ts` + `src/assets/models/scam_rules.json`, 53 weighted EN/TL patterns, ~0 ms):

- **Zero model download**: both FP16 `.tflite` models and the rule dictionary ship inside `src/assets/models/` and warm up automatically on launch.
- **100% offline detection**: Live Screen Share (`MediaProjection`), Protected-App Monitoring (`AccessibilityService`), and manual **Video**, **Image**, **Audio**, and **Text** scans all run on-device without a network connection or API key.
- **Gemini Cloud is Chatbot-only**: Google Gemini is used exclusively for conversational replies in **Maalam Assistant Chat**.

## Two-Stage Pipeline Architecture

### Stage 1: `scrollshield_stage1_detector_fp16.tflite` (3.07 MB)
- **Input**: `clip_frames` — `float32 [1, 4, 192, 192, 3]` normalized to `[0.0, 1.0]` (`NHWC` RGB).
- **Architecture**: `MobileNetV3-Small` spatial stream + Steganalysis Rich Model (SRM) high-pass residual kernels + 1st/2nd-order temporal flicker head.
- **Output**: `float32 [1, 4]` → `[Real, AI_Generated_Video, Face_Deepfake, NonVideo_UI_Scroll]`.
  - `fakeConfidence = P(AI_Generated_Video) + P(Face_Deepfake)` — UI/scroll frames are **not** counted as fake.
- **Delegate**: Android GPU (`OpenCL`) by default with automatic XNNPACK CPU fallback (selectable in **Detector & AI settings**).

### Stage 2: `scrollshield_stage2_harm_fp16.tflite` (2.09 MB) — TEXT-ONLY
- **Input**: `utf8_bytes` — `int32 [1, 512]` raw UTF-8 byte IDs (`0` = pad, `1..255` = UTF-8 bytes, zero external tokenizer file, natively supporting **English + Tagalog/Taglish**). No image input — it classifies the *text content* of the detected media (OCR text + speech transcript + visible URLs).
- **Output**: `float32 [1, 4]` →
  1. `Harmless`
  2. `Scam_Financial_Fraud`
  3. `Phishing_Malicious_Link`
  4. `Social_Engineering_Manipulation`

## Live Monitor Behaviour

- **Scan cadence**: `minIntervalMs = 6000` (configurable via `useMonitorSync`), plus a 1s native debounce. Each scan captures one screenshot → 192×192 RGB frame of the video area. Screen share instead captures bursts of 4 frames ~120 ms apart, with a pause of at least 1.8 s between bursts.
- **Scene-cut settle**: `analyzeFrame` skips evaluation on transition frames (package change or mean pixel diff > 0.28) so the 4-frame ring buffer can settle.
- **Stage-2 ungating**: Stage 2 (text-only, ~3 ms) runs whenever any accessibility/OCR text or URLs are visible — even when Stage 1 says `Real`/`NonVideo_UI_Scroll` — so scam text on real footage is still caught.
- **2-vote confirmation**: a frame must be flagged on **2 consecutive evaluations** before an alert is persisted/shown; scene cuts and app switches reset the counter.
- **Alert dedup**: an identical screen (mean diff < 0.06 vs the last alerted frame) does not re-alert.
- **Scam rules**: `scoreScamRules` runs on the merged OCR + transcript + URL text; a score ≥ 0.55 flags `harmful` even if both model stages are clean, and rule hits are appended as supporting findings.

## Native Signal Extraction (`ScrollShieldMediaExtractor.kt`)

- **Live Monitor & Screen Share**: `192×192` RGB frames push into `ScrollShieldEngine`'s rolling 4-frame ring buffer with L1 scene-cut reset and EMA temporal smoothing.
- **Video Scans**: `MediaMetadataRetriever` samples 4-frame `192×192` RGB windows across the clip, runs bundled **Google ML Kit Text Recognition v2** on keyframes, and decodes the audio track to 16 kHz mono PCM for speech-to-text (`SpeechRecognizer` on Android 13+) and voice-synthesis acoustic analysis.
- **Image Scans**: Decodes photos with EXIF rotation, extracts `192×192` RGB + tall-screenshot scroll windows (`h > 0.72w`), and runs bundled ML Kit OCR + URL extraction.
- **Audio & Text Scans**: Runs 16 kHz PCM acoustic prosody/jitter analysis + speech-to-text + Stage 2 multilingual Byte-CNN threat classification + scam rules.

## Model Metrics (held-out test, from `scrollshield_metadata.json`)

- Stage 1: **90.4%** accuracy, macro-F1 0.899 (`NonVideo_UI_Scroll` F1 0.994).
- Stage 2 (noisy/partial text): **88.8%** accuracy, macro-F1 0.844; benign PH/TL text false-positive rate ~6.6%.
