# Stage 1 v2 — MobileNetV3-Small Baseline (13,022 Clips)

## Summary
First production-ready milestone establishing the 4-class visual detector + TEXT-ONLY Stage 2 Byte-CNN + 53-rule `scam_rules.json` pipeline. Solved legacy Real-class false positives (`25-40%` → `88.6%`) and wide-crop deepfake dilution (`39.8%` → `72.3%`).

## Key Specifications
- **Architecture**: `MobileNetV3-Small` + frozen 5x5 SRM (`Avg+Max`) + 1st/2nd-order Temporal Flicker (`Avg+Max`), `1.56M` params.
- **Input / Output**: `[1, 4, 192, 192, 3]` float32 `[0, 1]` → `[1, 4]` softmax (`Real`, `AI_Generated_Video`, `Face_Deepfake`, `NonVideo_UI_Scroll`).
- **TFLite Footprint & Latency**: `3.07 MB` FP16 (`15.05 ms` CPU 2t) | `1.70 MB` INT8 (`15.67 ms` CPU 2t) | `0` Flex ops.
- **Dataset Size**: `13,022` clips (`10,609` train / `1,114` val / `1,299` test) covering 12 T2V AI generators (`Sora, Veo 2/3/3.1, Wan 2.1, Hunyuan, Pika/2.2, Ray2, Mochi, Seedance, Alpha`), Celeb-DF v2, Google DFD, FaceForensics++ C23, Asian/Selfie/Webcam video calls, PH social, moto-vlog, H.264 re-encodes, and iOS-1K/web UI buffers.

## Held-Out Test Results (`n = 1,299`, FP16)
- **Overall Accuracy**: **90.38%** (INT8: `89.61%`)
- **`Real` (`n = 413`)**: Precision `82.62%` | Recall **88.62%** | F1 `85.51%` (Video calls `100%`, PH Social `90%`, YouTube `97.1%`)
- **`AI_Generated_Video` (`n = 236`)**: Precision `96.28%` | Recall **98.73%** | F1 `97.49%`
- **`Face_Deepfake` (`n = 256`)**: Precision `82.96%` | Recall **72.27%** | F1 `77.24%`
- **`NonVideo_UI_Scroll` (`n = 394`)**: Precision `99.74%` | Recall **98.98%** | F1 `99.36%`

## Why v3 & v4 Were Built Next
v2 was not trained on modern viral social AI formats (AI influencers, AI avatars, AI music/dance shorts, I2V photo-animate, Kling/Luma/Runway Gen-4/Hailuo-02), TikTok/Reels HUD overlays on videos, or beauty/AR-filtered real videos — all addressed in `02_v3_*` and `03_v4_*`.
