# Shared Stage 2 (TEXT-ONLY Harm Classifier) & Deterministic `scam_rules.json`

Preserved **byte-for-byte unchanged** across ScrollShield v2, v3, and v4.

## SHA-256 Integrity Manifest
- `scrollshield_stage2_harm_fp16.tflite` (`2.09 MB`): `0404a4e50e53d780b186ea9f2b39b25aa4bf628e39fc922fe041f9231ea06060`
- `scrollshield_stage2_harm_int8.tflite` (`1.15 MB`): `0243cfacd434c13fc1e1b0b9c29f58cffff1a7e43d9353cc5fcd03965ee1faee`
- `scam_rules.json` (`22 KB`, 53 rules): `f457e1ad54282b7da60d67a5b39ccb0fd466e1ce0198496027905fd63b0fd000`

## Stage 2 Architecture & Specs
- **Type**: Tokenizer-free TEXT-ONLY Length-Masked LayerNorm Dilated Byte-CNN (`1.06M` params)
- **Input**: `utf8_bytes`, `int32`, shape `[1, 512]` (zero-padded UTF-8 bytes of concatenated `OCR + STT transcript + visible URLs`)
- **Output**: `[1, 4]` float32 softmax → `["Harmless", "Scam_Financial_Fraud", "Phishing_Malicious_Link", "Social_Engineering_Manipulation"]`
- **Latency & Ops**: `2.69 ms` FP16 / `2.67 ms` INT8 on 2-thread CPU (XNNPACK), `25` built-in ops (`0` Flex)
- **Held-Out Test (`n = 5,669`)**: Clean Acc `91.20%` (`Macro-F1 87.54%`) | Noisy+Partial Acc **88.78%** FP16 / **88.80%** INT8 (`Harmless F1 93.5%`, `Phishing F1 85.1%`, `Soc. Eng. F1 85.0%`, `Scam F1 74.3%`; Unseen PH Phishing `98.5%`, Unseen PH Scams `95.2%`)

## `scam_rules.json` Specs
- **53** weighted JS/TS regex rules (`27` EN, `22` Taglish, `4` TL) across 6 categories (`financial_scam`, `phishing_link`, `tagalog_scam_marker`, `credential_request`, `impersonation_authority`, `urgency_pressure`), verified `0/53` errors in Node.js `v22.23.4`.
- **Benign Stress Test (`n=20`)**: Mean `0.0000`, Max `0.0000`, FP `0.0%`
- **Held-Out `Harmless` (`n=3,298`)**: FP `0.09%` (`3/3,298`) | **Unseen PH Harmful (`n=709`)**: Recall `86.74%`
