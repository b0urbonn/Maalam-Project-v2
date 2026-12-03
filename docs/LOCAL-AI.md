# On-Device AI (ScrollShield)

Maalam uses **ScrollShield**, a built-in **2-Stage Cascaded FP16 `.tflite` pipeline** (~5.74 MB total, bundled directly inside the APK via `react-native-fast-tflite`), as the **sole detection model** across the entire app:

- **Zero model download**: both FP16 `.tflite` models ship inside `src/assets/models/` and warm up automatically on launch.
- **100% offline detection**: Live Screen Share (`MediaProjection`), Protected-App Monitoring (`AccessibilityService`), and manual **Video**, **Image**, **Audio**, and **Text** scans all run on-device without a network connection or API key.
- **Gemini Cloud is Chatbot-only**: Google Gemini is used exclusively for conversational replies in **Maalam Assistant Chat**.

## Two-Stage Pipeline Architecture

### Stage 1: `scrollshield_stage1_detector_fp16.tflite` (3.21 MB)
- **Input**: `frames` — `float32 [1, 4, 192, 192, 3]` normalized to `[0.0, 1.0]` (`NHWC` RGB).
- **Architecture**: `MobileNetV3-Small` spatial stream + Steganalysis Rich Model (SRM) high-pass residual kernels + 1st/2nd-order temporal flicker head.
- **Output**: `float32 [1, 3]` → `[Real, AI_Generated_Video, Face_Deepfake]`.
- **Delegate**: Android GPU (`OpenCL`) by default with automatic XNNPACK CPU fallback (selectable in **Detector & AI settings**).

### Stage 2: `scrollshield_stage2_harm_fp16.tflite` (2.53 MB)
- **Inputs**:
  - Slot `0`: `utf8_bytes` — `int32 [1, 320]` raw UTF-8 byte IDs (`0` = pad, `1..255` = UTF-8 bytes, zero external tokenizer file, natively supporting **English + Tagalog/Taglish**).
  - Slot `1`: `video_frame` — `float32 [1, 192, 192, 3]` normalized keyframe (`0.5` neutral frame for standalone text/audio checks).
- **Output**: `float32 [1, 5]` →
  1. `Harmless_AI_Entertainment`
  2. `Scam_Financial_Fraud`
  3. `Phishing_Malicious_Link`
  4. `Impersonation_FakeNews`
  5. `Unsafe_Harmful_Content`

## Native Signal Extraction (`ScrollShieldMediaExtractor.kt`)

- **Live Monitor & Screen Share**: `192×192` RGB frames push into `ScrollShieldEngine`'s rolling 4-frame ring buffer with L1 scene-cut reset and EMA temporal smoothing. Stage 2 wakes conditionally when Stage 1 detects synthetic/deepfake media (`1 - P(Real) >= 0.55`) or when visible URLs appear on screen.
- **Video Scans**: `MediaMetadataRetriever` samples 4-frame `192×192` RGB windows across the clip, runs bundled **Google ML Kit Text Recognition v2** on keyframes, and decodes the audio track to 16 kHz mono PCM for speech-to-text (`SpeechRecognizer` on Android 13+) and voice-synthesis acoustic analysis.
- **Image Scans**: Decodes photos with EXIF rotation, extracts `192×192` RGB + tall-screenshot scroll windows (`h > 0.72w`), and runs bundled ML Kit OCR + URL extraction.
- **Audio & Text Scans**: Runs 16 kHz PCM acoustic prosody/jitter analysis + speech-to-text + Stage 2 multilingual Byte-CNN threat classification.
