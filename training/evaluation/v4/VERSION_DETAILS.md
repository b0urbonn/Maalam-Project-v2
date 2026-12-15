# Stage 1 v4 — EfficientNetV2-B0 (RECOMMENDED PRODUCTION BUILD)

## Summary
Upgraded Stage 1 backbone from `MobileNetV3-Small` (`1.56M`) to **`EfficientNetV2-B0`** (`7.23M` params with Fused-MBConv early 3x3 RGB layers) + SRM 5x5 (`Avg+Max`) + 1st/2nd-order Temporal Flicker (`Avg+Max`), trained end-to-end on the **18,275-clip** broadened dataset (`Phase A` 3 epochs frozen warm-up + `Phase B` 14 epochs cosine fine-tune with `mixed_float16` & `label_smoothing=0.04`), then rebuilt in pure `float32` for clean TFLite export.

## Recommended Mobile Variant (Drop-In `[1, 4, 192, 192, 3]` -> `[1, 4]`)
- **Stage 1 INT8 (`mobile_bundle/scrollshield_stage1_detector_int8.tflite`)**: **`7.58 MB`** | **`39.26 ms`** CPU (2t) | `17` built-in ops (`0` Flex) — **RECOMMENDED** for 1 FPS scrolling!
- **Stage 1 FP16 (`mobile_bundle/scrollshield_stage1_detector_fp16.tflite`)**: `13.80 MB` | `47.65 ms` CPU (2t) | `18` built-in ops (`0` Flex)
- **Combined Bundle Size (with unchanged Stage 2)**: **`8.73 MB` INT8** | `15.88 MB` FP16

## Held-Out Test Metrics (`n = 1,914` Group-Disjoint Clips)
| Metric | INT8 (Recommended) | FP16 | Gain vs v3 `MobileNetV3-Small` |
|---|---:|---:|---|
| **Overall Accuracy** | **86.05%** | 86.21% | — |
| **TikTok ScreenRec Real (HUD)** (`n=105`) | **91.4%** | **91.4%** | **+13.3 pts!** (`78.1%` → `91.4%`) |
| **Beauty / AR-Filtered Real** (`n=104`) | **97.1%** | **97.1%** | **+1.9 pts** (`>85%` PASS) |
| **New Social AI Recall** (`n=292`) | **85.3%** | **85.6%** | `>80%` PASS |
| **EchoMimic AI Avatars** (`n=20`) | **90.0%** | **95.0%** | **+15 to +20 pts!** (`75%` → `90-95%`) |
| **MEMO Avatars / OmniHuman-2 / Hailuo-02** | **100.0%** | **100.0%** | `100%` across all 3 |
| **Kling / Luma / Runway Gen-4** | **87.5% / 82.1% / 83.3%** | **87.5% / 85.7% / 83.3%** | Kling `+6.3 pts` |
| **Wav2Lip / Roop Deepfakes** | **90.0% / 75.0%** | **90.0% / 75.0%** | `+6.7 pts` / `+8.3 pts` |
| **`Real` Recall** (`n=666`) | **82.0%** | **82.4%** | `+1.2–1.6 pts` |
| **`AI_Generated_Video` Recall** (`n=528`) | **91.3%** | **91.5%** | Consistent >91% |
| **`Face_Deepfake` Recall** (`n=326`) | 70.2% | 70.2% | Trade-off: higher Wav2Lip/Roop, lower Celeb-DF vs v3 |
| **`NonVideo_UI_Scroll` Recall** (`n=394`) | **99.0%** (`99.0%` P) | **98.7%** | `0` Real misclassified as UI |

## Mandatory App-Side Preprocessing in Maalam (React Native / Android)
1. **Do NOT stretch full `1080x2400` screenshots directly into `192x192`!**
2. Strip top status/app bar (`~10–12%`) and bottom nav/caption bar (`~15–18%`), then take a **1:1 aspect-preserving crop** of the active media viewport before resizing to `192x192`.
3. Run offline **Google ML Kit Face Detection** (`<8 ms`): when a face is present, also extract a **`1.55x` square face crop** (exact match to Stage 1 deepfake training geometry) and take `max(synthetic_confidence)`.
4. Run independent **platform AI disclosure badge OCR** (`"Made with AI"`, `"AI-generated"`, `"Creator labeled as AI-generated"`).
5. *(Optional Online Tier 2)*: When online and Stage 1 triage flags `synthetic_confidence >= 0.35`, send ONLY the single cropped keyframe + OCR text to a Cloud VLM for unseen-generator / physical-impossibility checks and natural Taglish explanation.

## Included Files
- `mobile_bundle/` — Complete ready-to-drop 7-file React Native bundle (Stage 1 v4 + Stage 2 + `scam_rules.json` + metadata + dashboard)
- `evaluation_dashboard.png` — 6-panel visual report
- `per_source_test_results_v4_int8.csv` & `_fp16.csv` — Exact held-out accuracy & confusion counts for all 64 dataset source tags
- `training_and_eval_log_v4_effv2.txt` — Complete Phase A + Phase B training + TFLite INT8/FP16 verification output
