# Stage 1 v3 — MobileNetV3-Small Ultra-Light (3.06 MB FP16 / 1.70 MB INT8)

## Summary
Retrained Stage 1 ONLY on the broadened **18,275-clip** dataset (viral AI shorts, TikTok/Reels HUD overlays, Kling, Luma, Runway Gen-4, Hailuo-02, 10 I2V generators, EchoMimic & MEMO AI avatars, OmniHuman-2 AI music/influencers, Wav2Lip, LivePortrait, Roop, Beauty/AR-filtered Real, TikTok HUD ScreenRec Real, and CelebV-HQ matched real talking heads) while keeping the ultra-compact `MobileNetV3-Small` backbone (`1.56M` params, `<25 ms` CPU).

## When to Use This Version
Use `mobile_bundle/` from this folder on **ultra-low-RAM / budget Android devices** or when strict `<20 ms` / `~5 MB` combined bundle size is required. For higher accuracy on TikTok/Reels HUD real videos (`91.4%` vs `78.1%`) and AI avatars, use **`03_v4_EfficientNetV2B0_Recommended_7MB/`**.

## Model Specs (All 100% Built-In TFLite Ops, 0 Flex)
- **Stage 1 FP16 (`mobile_bundle/scrollshield_stage1_detector_fp16.tflite`)**: `3.06 MB` | `15.63 ms` CPU (2t) | `18` built-in ops
- **Stage 1 INT8 (`mobile_bundle/scrollshield_stage1_detector_int8.tflite`)**: `1.70 MB` | `16.18 ms` CPU (2t) | `17` built-in ops
- **Combined Bundle Size (with unchanged Stage 2)**: `5.15 MB` FP16 | `2.85 MB` INT8

## Held-Out Test Metrics (`n = 1,914` Group-Disjoint Clips)
| Metric | FP16 | INT8 | Target |
|---|---:|---:|---|
| **Overall Accuracy** | **87.25%** | 86.68% | — |
| **New Social AI Recall** (`n=292`) | **87.0%** | **90.4%** | `> 80%` (PASS) |
| **Beauty / AR-Filtered Real** (`n=104`) | **95.2%** | **96.2%** | `> 85%` (PASS) |
| **TikTok ScreenRec Real (HUD)** (`n=105`) | 78.1% | 75.2% | Improved to `91.4%` in v4 |
| **`Real` Recall** (`n=666`) | 80.8% | 79.6% | — |
| **`AI_Generated_Video` Recall** (`n=528`) | **91.7%** | **93.9%** | — |
| **`Face_Deepfake` Recall** (`n=326`) | **79.5%** | 74.5% | Strongest Celeb-DF/DFD recall |
| **`NonVideo_UI_Scroll` Recall** (`n=394`) | **98.7%** (`99.7%` P) | **99.0%** | PASS |

## Included Files
- `mobile_bundle/` — Complete ready-to-drop 7-file React Native bundle (Stage 1 v3 + Stage 2 + `scam_rules.json` + metadata + dashboard)
- `evaluation_dashboard.png` — 6-panel visual report
- `per_source_test_results_v3_fp16.csv` & `_int8.csv` — Exact held-out accuracy & confusion counts for all 64 dataset source tags
- `training_and_eval_log_v3_mnv3.txt` — Complete training epochs + TFLite FP16/INT8 verification output
