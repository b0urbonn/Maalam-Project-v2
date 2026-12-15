# ScrollShield Training & Evaluation

Training, export, and evaluation material for Maalam's ScrollShield
detector, the bundled 2-stage TFLite pipeline used for all on-device
detection in this app.

## Layout

- `scripts/` — Standalone Python training/export scripts and the synced
  Colab notebook (`ScrollShield_Mobile_Pipeline_v2.2.ipynb`):
  - `cell_s1_v3_expand.py`, `cell_s1_v3_patch_avatars.py` — Stage 1 v3
    dataset expansion
  - `cell_s1_v3_train.py`, `cell_s1_v3_export_and_bundle.py` — Stage 1 v3
    (MobileNetV3-Small) training, calibration, and TFLite export
  - `cell_s1_v4_effv2_train.py`, `cell_s1_v4_effv2_export.py` — Stage 1 v4
    (EfficientNetV2-B0) training and TFLite FP16/INT8 export
- `evaluation/v2/`, `evaluation/v3/`, `evaluation/v4/`, `evaluation/stage2/`
  — Version details, per-source held-out test results (CSV), and full
  training/evaluation logs.

## Versions

| Version | Stage 1 backbone | Test clips | Overall accuracy |
|---|---|---:|---:|
| v2 | MobileNetV3-Small | 1,299 | 90.38% |
| v3 (in `main`) | MobileNetV3-Small | 1,914 | 87.25% |
| v4 | EfficientNetV2-B0 (INT8) | 1,914 | 86.05% |

Stage 2 (shared across versions) is a text-only English/Tagalog byte-CNN
for scam/phishing classification: 88.78% noisy/partial-text accuracy.
See the per-version `VERSION_DETAILS.md` and logs for full metrics.

The production models bundled in the app live in `src/assets/models/`.
Training datasets are not included in this repository.
