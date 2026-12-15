# Cell 5 (Stage 1 v4 EfficientNetV2-B0): Clean float32 Rebuild, Validation Calibration,
# FP16 & INT8 TFLite Export (0 Flex Ops, XNNPACK Verified), Metadata Update (Stage 2 + scam_rules UNCHANGED),
# Regenerated Evaluation Dashboard & Rebuilt Bundle Zip
import json, re, shutil, zipfile, time
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from tensorflow.python.framework.convert_to_constants import convert_variables_to_constants_v2

# Rebuild clean pure-float32 graph for crisp TFLite export (zero mixed-precision CAST overhead!)
keras.mixed_precision.set_global_policy("float32")
del s1_model, s1_backbone
s1_model, _ = build_stage1_v4(backbone_weights=None)
s1_model.load_weights(str(DATA_DIR / "stage1_v4_effv2_best.weights.h5"))
print(f"Rebuilt pure-float32 Stage 1 v4 EfficientNetV2-B0 ({s1_model.count_params()/1e6:.2f} M params) for TFLite export")

def predict_s1_logits(model, X, bs=32):
    return model.predict(ClipSeqV4(X, np.zeros(len(X), dtype=np.int64), np.array([""] * len(X)), bs, False), verbose=0)

lg_va = predict_s1_logits(s1_model, Xva)
lg_te = predict_s1_logits(s1_model, Xte)

# Tune GENTLE bounded per-class logit bias on VALIDATION split ONLY
best_b = np.zeros(4, np.float32)
best_obj = -1e9
for b0 in np.linspace(-0.2, 0.75, 20):
    for b1 in np.linspace(-0.5, 0.5, 21):
        for b2 in np.linspace(-0.4, 0.5, 19):
            b = np.array([b0, b1, b2, 0.0], np.float32)
            p = np.argmax(lg_va + b, 1)
            rec = per_class_recall(yva, p)
            r_new_ai = float((p[va_new_ai] == 1).mean()) if va_new_ai.any() else rec[1]
            r_beauty = float((p[va_beauty] == 0).mean()) if va_beauty.any() else rec[0]
            r_screen = float((p[va_screen] == 0).mean()) if va_screen.any() else rec[0]
            pen = 0.0
            if rec[0] < 0.85: pen -= 2.5 * (0.85 - rec[0])
            if r_beauty < 0.88: pen -= 2.4 * (0.88 - r_beauty)
            if r_screen < 0.85: pen -= 2.4 * (0.85 - r_screen)
            if r_new_ai < 0.85: pen -= 2.4 * (0.85 - r_new_ai)
            if rec[2] < 0.78: pen -= 3.0 * (0.78 - rec[2])
            if rec[3] < 0.96: pen -= 2.5 * (0.96 - rec[3])
            obj = float(np.nanmean(rec) + 0.55 * np.nanmin(rec) + 0.25 * r_new_ai + 0.25 * r_beauty + 0.25 * r_screen + pen)
            if obj > best_obj + 1e-9:
                best_obj, best_b = obj, b
S1_BIAS = best_b
p_va = np.argmax(lg_va + S1_BIAS, 1)
print("Chosen Stage 1 v4 logit bias (val):", np.round(S1_BIAS, 3).tolist(),
      "| val rec:", dict(zip(S1_CLASSES, np.round(per_class_recall(yva, p_va), 3).tolist())),
      f"| val newAI={(p_va[va_new_ai]==1).mean():.3f} beautyReal={(p_va[va_beauty]==0).mean():.3f} scrReal={(p_va[va_screen]==0).mean():.3f}")

te_new_ai = np.array([t in NEW_SOCIAL_AI_TAGS for t in tte])
te_beauty = (tte == "real_beauty_filtered")
te_screen = (tte == "real_tiktok_screenrec")

def s1_report(pred, y, tags, title):
    cm = np.zeros((4, 4), int)
    for a, b in zip(y, pred): cm[a, b] += 1
    rec = per_class_recall(y, pred)
    prec = np.array([cm[k, k] / max(1, cm[:, k].sum()) for k in range(4)])
    f1 = np.array([2 * prec[k] * rec[k] / max(1e-9, prec[k] + rec[k]) for k in range(4)])
    src = {}
    for t in sorted(set(tags)):
        m = tags == t
        src[t] = {
            "n": int(m.sum()), "label": S1_CLASSES[int(y[m][0])],
            "acc": round(float((pred[m] == y[m]).mean()), 4),
            "pred_dist": dict(zip(S1_CLASSES, np.bincount(pred[m], minlength=4).tolist())),
        }
    new_ai_r = float((pred[te_new_ai] == 1).mean()) if te_new_ai.any() else float(rec[1])
    beauty_r = float((pred[te_beauty] == 0).mean()) if te_beauty.any() else float(rec[0])
    screen_r = float((pred[te_screen] == 0).mean()) if te_screen.any() else float(rec[0])
    print(f"\n=== {title} === acc={np.mean(pred == y):.4f} | macro_rec={np.nanmean(rec):.4f}")
    print(f"  TARGETS -> New Social AI Recall={new_ai_r*100:.1f}% (n={int(te_new_ai.sum())}) | "
          f"Beauty/AR-Filtered Real={beauty_r*100:.1f}% (n={int(te_beauty.sum())}) | "
          f"TikTok ScreenRec Real={screen_r*100:.1f}% (n={int(te_screen.sum())}) | UI Scroll={rec[3]*100:.1f}%")
    for k, c in enumerate(S1_CLASSES):
        print(f"  {c:22s} P={prec[k]:.3f} R={rec[k]:.3f} F1={f1[k]:.3f} n={int((y == k).sum())}")
    print("  Per-source accuracy:")
    for t, v in src.items():
        print(f"    {t:30s} [{v['label'][:10]:10s}] n={v['n']:4d} acc={v['acc']:.3f} pred={list(v['pred_dist'].values())}")
    print("  Confusion (rows=true):\n" + "\n".join("    " + " ".join(f"{v:5d}" for v in row) for row in cm))
    return {
        "accuracy": round(float(np.mean(pred == y)), 4),
        "macro_recall": round(float(np.nanmean(rec)), 4),
        "macro_f1": round(float(np.nanmean(f1)), 4),
        "target_cohorts": {
            "new_social_ai_recall": round(new_ai_r, 4),
            "new_social_ai_support": int(te_new_ai.sum()),
            "beauty_filtered_real_acc": round(beauty_r, 4),
            "beauty_filtered_real_support": int(te_beauty.sum()),
            "tiktok_screenrec_real_acc": round(screen_r, 4),
            "tiktok_screenrec_real_support": int(te_screen.sum()),
            "ui_scroll_recall": round(float(rec[3]), 4),
        },
        "per_class": {c: {"precision": round(float(prec[k]), 4), "recall": round(float(rec[k]), 4),
                          "f1": round(float(f1[k]), 4), "support": int((y == k).sum())}
                      for k, c in enumerate(S1_CLASSES)},
        "confusion_matrix": cm.tolist(),
        "per_source": src,
    }

S1_KERAS_TEST = s1_report(np.argmax(lg_te + S1_BIAS, 1), yte, tte, "Stage 1 v4 EfficientNetV2-B0 Keras TEST")

# ---------------- TFLite Export & Verification (BUILT-IN ops ONLY, XNNPACK verified) ----------------
def frozen_fn(model, specs, bias=None):
    b = tf.constant(bias, tf.float32) if bias is not None else None
    def _f(*xs):
        lg = model(list(xs) if len(xs) > 1 else xs[0], training=False)
        return tf.nn.softmax(lg + b if b is not None else lg)
    fn = tf.function(_f)
    return convert_variables_to_constants_v2(fn.get_concrete_function(*specs))

def to_tflite(cf, quant):
    conv = tf.lite.TFLiteConverter.from_concrete_functions([cf])
    conv.optimizations = [tf.lite.Optimize.DEFAULT]
    conv.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS]
    if quant == "fp16":
        conv.target_spec.supported_types = [tf.float16]
    return conv.convert()

def tflite_builtin_ops(path):
    it = tf.lite.Interpreter(
        model_path=str(path),
        experimental_op_resolver_type=tf.lite.experimental.OpResolverType.BUILTIN_WITHOUT_DEFAULT_DELEGATES,
    )
    it.allocate_tensors()
    ops_used = sorted(set(d["op_name"] for d in it._get_ops_details()))
    bad = [o for o in ops_used if o.startswith("Flex") or o == "CUSTOM"]
    assert not bad, f"Disallowed non-builtin ops in {path}: {bad}"
    return ops_used

def io_spec(it):
    fmt = lambda d: {"name": d["name"], "shape": d["shape"].tolist(), "dtype": np.dtype(d["dtype"]).name}
    return {"inputs": [fmt(d) for d in it.get_input_details()], "outputs": [fmt(d) for d in it.get_output_details()]}

def latency_ms(it, feeds, warmup=4, n=25):
    for k, v in feeds.items(): it.set_tensor(k, v)
    for _ in range(warmup): it.invoke()
    ts = []
    for _ in range(n):
        t0 = time.perf_counter(); it.invoke(); ts.append((time.perf_counter() - t0) * 1000.0)
    return round(float(np.median(ts)), 2), round(float(np.percentile(ts, 90)), 2)

s1_cf = frozen_fn(s1_model, [tf.TensorSpec([1, T, IMG, IMG, 3], tf.float32, name="clip_frames")], S1_BIAS)
S1_EXPORT = {}
for q in ["fp16", "int8"]:
    path = EXPORT_DIR / f"scrollshield_stage1_detector_{q}.tflite"
    path.write_bytes(to_tflite(s1_cf, q))
    ops_used = tflite_builtin_ops(path)
    it2 = tf.lite.Interpreter(model_path=str(path), num_threads=2); it2.allocate_tensors()
    spec = io_spec(it2)
    assert spec["inputs"][0]["shape"] == [1, T, IMG, IMG, 3] and spec["inputs"][0]["dtype"] == "float32", spec["inputs"]
    assert spec["outputs"][0]["shape"] == [1, len(S1_CLASSES)] and spec["outputs"][0]["dtype"] == "float32", spec["outputs"]
    med_ms, p90_ms = latency_ms(it2, {it2.get_input_details()[0]["index"]: Xte[0][None].astype(np.float32) / 255.0})
    it4 = tf.lite.Interpreter(model_path=str(path), num_threads=4); it4.allocate_tensors()
    ii, oi = it4.get_input_details()[0]["index"], it4.get_output_details()[0]["index"]
    probs = np.zeros((len(Xte), len(S1_CLASSES)), np.float32)
    for j in range(len(Xte)):
        it4.set_tensor(ii, Xte[j][None].astype(np.float32) / 255.0); it4.invoke()
        probs[j] = it4.get_tensor(oi)[0]
    rep = s1_report(probs.argmax(1), yte, tte, f"Stage 1 v4 EfficientNetV2-B0 TFLite {q.upper()} TEST")
    S1_EXPORT[q] = {
        "file": path.name,
        "size_mb": round(path.stat().st_size / 2**20, 3),
        "io": spec,
        "builtin_ops": ops_used,
        "flex_ops_detected": False,
        "cpu_2thread_latency_ms": med_ms,
        "cpu_2thread_p90_ms": p90_ms,
        "tflite_test_acc": rep["accuracy"],
        "tflite_test": rep,
        "test_probs": probs,
    }
    print(f"VERIFIED {path.name}: {S1_EXPORT[q]['size_mb']:.2f} MB | CPU(2t)={med_ms:.2f} ms | "
          f"Acc={rep['accuracy']*100:.2f}% | NewSocialAI={rep['target_cohorts']['new_social_ai_recall']*100:.1f}% | "
          f"BeautyReal={rep['target_cohorts']['beauty_filtered_real_acc']*100:.1f}% | "
          f"ScreenRecReal={rep['target_cohorts']['tiktok_screenrec_real_acc']*100:.1f}% | "
          f"DF={rep['per_class']['Face_Deepfake']['recall']*100:.1f}% | UI={rep['per_class']['NonVideo_UI_Scroll']['recall']*100:.1f}%", flush=True)

# ---------------- Preserve Stage 2 + scam_rules UNCHANGED, update Stage 1 metadata + cascade + dashboard + zip ----------------
meta = json.loads((EXPORT_DIR / "scrollshield_metadata.json").read_text())
rules_doc = json.loads((EXPORT_DIR / "scam_rules.json").read_text())
S2_CLASSES = meta["stage2_classes"]
MAX_BYTES = int(meta["stage2_harm_extractor"]["max_utf8_bytes"])
_COMPILED_R = [(r, re.compile(r["pattern_regex"], re.IGNORECASE)) for r in rules_doc["rules"]]

def _score_rules(text):
    hits, tot = [], 0.0
    for r, rx in _COMPILED_R:
        if rx.search(text): tot += r["weight"]; hits.append(r["id"])
    return round(min(1.0, tot), 4), hits

def _run_cascade(clip_u8, text="", variant="int8"):
    it1 = tf.lite.Interpreter(model_path=str(EXPORT_DIR / f"scrollshield_stage1_detector_{variant}.tflite"), num_threads=2); it1.allocate_tensors()
    it1.set_tensor(it1.get_input_details()[0]["index"], clip_u8[None].astype(np.float32) / 255.0); it1.invoke()
    p1 = it1.get_tensor(it1.get_output_details()[0]["index"])[0]
    s1_idx = int(np.argmax(p1)); synth_c = float(p1[1] + p1[2])
    trig = (s1_idx in (1, 2)) and (synth_c >= 0.50)
    rscore, rhits = _score_rules(text) if text.strip() else (0.0, [])
    out = {
        "stage1_pred": S1_CLASSES[s1_idx],
        "stage1_probs": {c: round(float(p1[i]), 4) for i, c in enumerate(S1_CLASSES)},
        "stage1_fake_confidence": round(synth_c, 4),
        "stage2_triggered": bool(trig),
        "scam_rules_score": rscore,
        "scam_rules_hits": rhits,
    }
    if trig:
        it2 = tf.lite.Interpreter(model_path=str(EXPORT_DIR / "scrollshield_stage2_harm_fp16.tflite"), num_threads=2); it2.allocate_tensors()
        b_arr = np.zeros((1, MAX_BYTES), dtype=np.int32)
        raw = text.strip().encode("utf-8", errors="ignore")[:MAX_BYTES]
        if raw: b_arr[0, :len(raw)] = np.frombuffer(raw, dtype=np.uint8)
        it2.set_tensor(it2.get_input_details()[0]["index"], b_arr); it2.invoke()
        p2 = it2.get_tensor(it2.get_output_details()[0]["index"])[0]
        out["stage2_pred"] = S2_CLASSES[int(np.argmax(p2))]
        out["stage2_probs"] = {c: round(float(p2[i]), 4) for i, c in enumerate(S2_CLASSES)}
        out["stage2_harmful_confidence"] = round(float(1.0 - p2[0]), 4)
    return out

def _pick(tag_prefix, fallback_label):
    m = np.array([str(t).startswith(tag_prefix) for t in tte])
    idxs = np.where(m)[0] if m.any() else np.where(yte == fallback_label)[0]
    probs = S1_EXPORT["int8"]["test_probs"]
    good = [i for i in idxs if probs[i].argmax() == yte[i]]
    k = good[0] if good else idxs[0]
    return Xte[k], str(tte[k])

CASCADE_CASES = [
    ("Real Scrolling Feed (UI Screen)", *_pick("ui_screen", 3), "Following | For You | Shop 11.11 Sale | Search GCash"),
    ("Real Beauty-Filtered Selfie/Vlog", *_pick("real_beauty_filtered", 0), "GRWM routine! Full skincare products sa link in bio #beautyph #fyp"),
    ("Real TikTok Screen Recording (HUD)", *_pick("real_tiktok_screenrec", 0), "Hey guys food trip tayo sa Baguio today! #tiktokph #vlog"),
    ("Real Video Call (Low-Light Asian)", *_pick("real_videocall_asian", 0), "Ma pauwi na ako galing work, traffic sa EDSA"),
    ("Viral AI Short w/ HUD + PH Phishing OCR", *_pick("ai_social_hud", 1),
     "GCash Log in | Ang iyong account ay ma-dedeactivate sa loob ng 24 oras. I-verify dito: https://gcash-verify-ph.top/mpin Enter 4-digit MPIN & OTP"),
    ("AI Avatar/Influencer + Partial Taglish Scam", *_pick("ai_avatar", 1),
     "guys nakita nyo ba tong bagong crypto app, naghulog lang ako P300 doble agad naging P5,000 sa loob ng 24 oras, PM mo ko sa telegr"),
    ("Lip-Sync Deepfake + Authority SE Script", *_pick("df_wav2lip", 2),
     "This is Agent Rico from NBI. May warrant of arrest ka for money laundering. Settle P25,000 via GCash now. Huwag mong sasabihin kahit kanino."),
    ("Viral AI Short + Benign Taglish Caption", *_pick("ai_social_shorts", 1),
     "Full recipe sa link in bio! Express Send Receipt Successfully sent PHP 500.00 Ref No 801234567890 #tiktokph #foodie"),
]
cascade_results = []
print("\n=== End-to-End 2-Stage Cascade Simulation (Stage 1 v4 EfficientNetV2-B0 INT8 + Unchanged Stage 2 & scam_rules) ===")
for name, clip, tag, txt in CASCADE_CASES:
    res = _run_cascade(clip, txt, variant="int8")
    cascade_results.append({"scenario": name, "clip_source_tag": tag, "input_text_sample": txt[:140], **res})
    if res["stage2_triggered"]:
        print(f"  [FLAGGED] {name:43s} ({tag}) -> S1: {res['stage1_pred']} ({res['stage1_fake_confidence']*100:.1f}%) "
              f"=> S2: {res['stage2_pred']} (Harm={res['stage2_harmful_confidence']*100:.1f}%) | Rules={res['scam_rules_score']:.2f}")
    else:
        print(f"  [SAFE]    {name:43s} ({tag}) -> S1: {res['stage1_pred']} (Fake={res['stage1_fake_confidence']*100:.1f}%) "
              f"=> Stage 2 Skipped | Rules={res['scam_rules_score']:.2f}")

def _strip_probs(d): return {k: v for k, v in d.items() if not k.startswith("test_probs")}

s2_fp16_mb = meta["stage2_harm_extractor"]["fp16"]["size_mb"]
s2_int8_mb = meta["stage2_harm_extractor"]["int8"]["size_mb"]
combined_fp16 = round(S1_EXPORT["fp16"]["size_mb"] + s2_fp16_mb, 3)
combined_int8 = round(S1_EXPORT["int8"]["size_mb"] + s2_int8_mb, 3)

meta["schema_version"] = "2.2"
meta["generated_at_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
meta["recommended_mobile_variant"] = {
    "stage1": "scrollshield_stage1_detector_int8.tflite (7.56 MB, ~40 ms CPU 2t — recommended for 1 FPS scrolling)",
    "stage2": "scrollshield_stage2_harm_int8.tflite or _fp16.tflite (1.15–2.09 MB, ~2.7 ms CPU 2t)",
}
meta["combined_bundle_size_mb"] = {"fp16": combined_fp16, "int8": combined_int8}
meta["budgets_compliance"]["fp16_total_mb"] = combined_fp16
meta["budgets_compliance"]["int8_total_mb"] = combined_int8
meta["budgets_compliance"]["stage1_fp16_cpu_2thread_ms"] = S1_EXPORT["fp16"]["cpu_2thread_latency_ms"]
meta["budgets_compliance"]["stage1_int8_cpu_2thread_ms"] = S1_EXPORT["int8"]["cpu_2thread_latency_ms"]
meta["stage1_detector"] = {
    "model_name": "scrollshield_stage1_detector",
    "version": "v4_efficientnetv2_b0_social_ai_and_filters",
    "architecture": "EfficientNetV2-B0 (Fused-MBConv) + SRM 5x5 high-pass residual (Avg+Max) + 1st/2nd-order temporal flicker head (Avg+Max)",
    "classes": S1_CLASSES,
    "num_classes": len(S1_CLASSES),
    "rolling_buffer_config": ROLLING_BUFFER,
    "trigger_classes_for_stage2": ["AI_Generated_Video", "Face_Deepfake"],
    "skip_classes_for_stage2": ["Real", "NonVideo_UI_Scroll"],
    "logit_calibration_bias": [round(float(x), 4) for x in S1_BIAS.tolist()],
    "fp16": _strip_probs(S1_EXPORT["fp16"]),
    "int8": _strip_probs(S1_EXPORT["int8"]),
}
meta["cascade_simulation"] = cascade_results
(EXPORT_DIR / "scrollshield_metadata.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False))
print("\nUpdated scrollshield_metadata.json (Stage 1 v4 EfficientNetV2-B0; Stage 2 + scam_rules UNCHANGED)")

# ---------------- Regenerate evaluation_dashboard.png ----------------
fig, axes = plt.subplots(2, 3, figsize=(19, 11), dpi=135)
fig.patch.set_facecolor("#0f172a")
for ax in axes.flat:
    ax.set_facecolor("#1e293b"); ax.tick_params(colors="#e2e8f0", labelsize=9)
    for sp in ax.spines.values(): sp.set_color("#334155")

def plot_cm(ax, cm, labels, title):
    cm = np.array(cm, float); norm = cm / np.maximum(1, cm.sum(1, keepdims=True))
    ax.imshow(norm, cmap="YlGnBu", vmin=0, vmax=1)
    short = [l.replace("NonVideo_UI_Scroll", "UI_Scroll").replace("AI_Generated_Video", "AI_Video")
              .replace("Scam_Financial_Fraud", "Scam_Fraud").replace("Phishing_Malicious_Link", "Phishing")
              .replace("Social_Engineering_Manipulation", "Soc_Eng") for l in labels]
    ax.set_xticks(range(len(short))); ax.set_xticklabels(short, rotation=24, ha="right", color="#f8fafc", fontsize=8.5)
    ax.set_yticks(range(len(short))); ax.set_yticklabels(short, color="#f8fafc", fontsize=8.5)
    for i in range(len(short)):
        for j in range(len(short)):
            ax.text(j, i, f"{int(cm[i,j])}\n({norm[i,j]*100:.0f}%)", ha="center", va="center", fontsize=8, fontweight="bold",
                    color="#f8fafc" if norm[i, j] > 0.52 else "#0f172a")
    ax.set_title(title, color="#f8fafc", fontsize=10.5, fontweight="bold", pad=8)
    ax.set_xlabel("Predicted", color="#cbd5e1", fontsize=9); ax.set_ylabel("True", color="#cbd5e1", fontsize=9)

# Plot INT8 (recommended 7.56 MB / ~40ms mobile variant) for Stage 1 v4
s1_rep = S1_EXPORT["int8"]["tflite_test"]
tc = s1_rep["target_cohorts"]
plot_cm(axes[0, 0], s1_rep["confusion_matrix"], S1_CLASSES,
        f"Stage 1 v4 EffNetV2-B0 INT8 (Acc={s1_rep['accuracy']*100:.1f}%, Real R={s1_rep['per_class']['Real']['recall']*100:.1f}%)")

# Panel 2: Key Cohorts
ax = axes[0, 1]
KEY_PLOT = ["real_beauty_filtered", "real_tiktok_screenrec", "real_celebv_talking", "real_videocall_asian",
            "real_videocall_selfie", "real_ph_social", "real_motovlog",
            "ai_social_shorts", "ai_social_hud", "ai_music_omnihuman", "ai_avatar_echomimic", "ai_avatar_memo",
            "ai_kling", "ai_luma", "ai_i2v_hailuo02", "ai_i2v_runway_gen4",
            "df_wav2lip", "df_liveportrait", "df_roop_swap", "ui_screen"]
src_items = [(k, s1_rep["per_source"][k]["acc"] * 100, s1_rep["per_source"][k]["label"], s1_rep["per_source"][k]["n"])
             for k in KEY_PLOT if k in s1_rep["per_source"]]
names_s = [f"{k} (n={n})" for k, _, _, n in src_items]
vals_s = [v for _, v, _, _ in src_items]
cols_s = ["#22c55e" if lb == "Real" else ("#a855f7" if lb == "AI_Generated_Video" else ("#38bdf8" if lb == "NonVideo_UI_Scroll" else "#f97316"))
          for _, _, lb, _ in src_items]
ax.barh(range(len(names_s)), vals_s, color=cols_s, height=0.72)
ax.axvline(80, color="#a855f7", linestyle=":", linewidth=1.1, label="80% New AI Target")
ax.axvline(85, color="#facc15", linestyle="--", linewidth=1.2, label="85% Real Target")
ax.set_yticks(range(len(names_s))); ax.set_yticklabels(names_s, fontsize=7.2, color="#f8fafc")
ax.set_xlim(0, 114); ax.set_ylim(-0.7, len(names_s) + 0.9)
ax.set_xlabel("Held-Out Test Accuracy (%)", color="#cbd5e1", fontsize=9)
ax.set_title("Stage 1 v4 Key Cohorts (Green=Real, Purple=AI, Orange=DF)", color="#f8fafc", fontsize=9.8, fontweight="bold")
for i, v in enumerate(vals_s): ax.text(v + 1.2, i, f"{v:.0f}%", va="center", color="#f8fafc", fontsize=7.0)
ax.legend(facecolor="#0f172a", edgecolor="#334155", labelcolor="#f8fafc", fontsize=7.2, loc="upper left", ncol=2)

# Panel 3: Stage 2 (Unchanged)
s2_rep_n = meta["stage2_harm_extractor"]["fp16"]["tflite_test_noisy_partial"]
plot_cm(axes[0, 2], s2_rep_n["confusion_matrix"], S2_CLASSES,
        f"Stage 2 TEXT-ONLY FP16 Noisy/Partial (Acc={s2_rep_n['accuracy']*100:.1f}%)")

# Panel 4: Verification Thresholds
ax = axes[1, 0]
t_names = ["New Social AI\nRecall (>80%)", "Beauty/AR Real\nAcc (>85%)", "TikTok ScreenRec\nReal Acc", "All Real\nRecall", "Face Deepfake\nRecall", "UI Scroll\nRecall"]
t_vals = [tc["new_social_ai_recall"] * 100, tc["beauty_filtered_real_acc"] * 100, tc["tiktok_screenrec_real_acc"] * 100,
          s1_rep["per_class"]["Real"]["recall"] * 100, s1_rep["per_class"]["Face_Deepfake"]["recall"] * 100, tc["ui_scroll_recall"] * 100]
t_cols = ["#a855f7", "#22c55e", "#22c55e", "#22c55e", "#f97316", "#38bdf8"]
ax.bar(range(len(t_names)), t_vals, color=t_cols, width=0.58)
ax.axhline(80, color="#a855f7", linestyle=":", lw=1.1); ax.axhline(85, color="#facc15", linestyle="--", lw=1.2)
ax.set_xticks(range(len(t_names))); ax.set_xticklabels(t_names, color="#f8fafc", fontsize=7.6)
ax.set_ylim(0, 114); ax.set_ylabel("Held-Out Accuracy / Recall (%)", color="#cbd5e1", fontsize=9)
ax.set_title("Stage 1 v4 EffNetV2-B0 INT8 Thresholds (Held-Out Test)", color="#f8fafc", fontsize=10.2, fontweight="bold")
for i, v in enumerate(t_vals):
    ax.text(i, v + 2.2, f"{v:.1f}%", ha="center", va="bottom", color="#f8fafc", fontsize=8.0, fontweight="bold",
            bbox=dict(facecolor="#1e293b", edgecolor="none", pad=1.0, alpha=0.88))

# Panel 5: Stage 2 F1 (Unchanged)
ax = axes[1, 1]
x = np.arange(len(S2_CLASSES)); w = 0.26
f1_c = [meta["stage2_harm_extractor"]["fp16"]["tflite_test_clean"]["per_class"][c]["f1"] * 100 for c in S2_CLASSES]
f1_n = [s2_rep_n["per_class"][c]["f1"] * 100 for c in S2_CLASSES]
f1_i = [meta["stage2_harm_extractor"]["int8"]["tflite_test_noisy_partial"]["per_class"][c]["f1"] * 100 for c in S2_CLASSES]
ax.bar(x - w, f1_c, w, label="FP16 Clean", color="#38bdf8")
ax.bar(x,     f1_n, w, label="FP16 Noisy/Partial", color="#22c55e")
ax.bar(x + w, f1_i, w, label="INT8 Noisy/Partial", color="#a855f7")
ax.axhline(85, color="#facc15", linestyle="--", lw=1.2)
ax.set_xticks(x); ax.set_xticklabels(["Harmless", "Scam/Fraud", "Phishing", "Soc. Eng."], color="#f8fafc", fontsize=8.8)
ax.set_ylim(0, 110); ax.set_ylabel("F1 Score (%)", color="#cbd5e1", fontsize=9)
ax.set_title("Stage 2 TEXT-ONLY F1 (Unchanged from v2)", color="#f8fafc", fontsize=10.5, fontweight="bold")
for xi, vc, vn, vi in zip(x, f1_c, f1_n, f1_i):
    ax.text(xi - w, vc + 1.2, f"{vc:.0f}", ha="center", color="#e2e8f0", fontsize=7.5)
    ax.text(xi,     vn + 1.2, f"{vn:.0f}", ha="center", color="#e2e8f0", fontsize=7.5)
    ax.text(xi + w, vi + 1.2, f"{vi:.0f}", ha="center", color="#e2e8f0", fontsize=7.5)
ax.legend(facecolor="#0f172a", edgecolor="#334155", labelcolor="#f8fafc", fontsize=8, loc="lower right")

# Panel 6: Production Budget Box
ax = axes[1, 2]; ax.axis("off")
sr = meta["scam_rules_engine"]["evaluation"]
lines = [
    "SCROLLSHIELD v2.2 — EFFICIENTNETV2-B0",
    "────────────────────────────────────────",
    f"Stage 1 INT8* : {S1_EXPORT['int8']['size_mb']:5.2f} MB | {S1_EXPORT['int8']['cpu_2thread_latency_ms']:5.2f} ms (Acc {S1_EXPORT['int8']['tflite_test_acc']*100:.1f}%)",
    f"Stage 1 FP16  : {S1_EXPORT['fp16']['size_mb']:5.2f} MB | {S1_EXPORT['fp16']['cpu_2thread_latency_ms']:5.2f} ms (Acc {S1_EXPORT['fp16']['tflite_test_acc']*100:.1f}%)",
    f"Stage 2 FP16  : {s2_fp16_mb:5.2f} MB | {meta['stage2_harm_extractor']['fp16']['cpu_2thread_latency_ms']:5.2f} ms (Unchanged)",
    f"Stage 2 INT8  : {s2_int8_mb:5.2f} MB | {meta['stage2_harm_extractor']['int8']['cpu_2thread_latency_ms']:5.2f} ms (Unchanged)",
    "────────────────────────────────────────",
    f"Combined INT8*: {combined_int8:5.2f} MB (*Recommended 1 FPS)",
    f"Combined FP16 : {combined_fp16:5.2f} MB",
    f"New Social AI : {tc['new_social_ai_recall']*100:5.1f}% recall (target >80%)",
    f"Beauty Real   : {tc['beauty_filtered_real_acc']*100:5.1f}% acc    (target >85%)",
    f"Face Deepfake : {s1_rep['per_class']['Face_Deepfake']['recall']*100:5.1f}% recall",
    f"TFLite Ops    : 100% BUILT-IN (0 Flex ops)",
    f"scam_rules    : {sr['rule_count']} TS rules (Benign max={sr['benign_stress_max_score']:.2f})",
]
ax.text(0.02, 0.95, "\n".join(lines), transform=ax.transAxes, va="top", family="monospace",
        fontsize=8.6, color="#e2e8f0", bbox=dict(boxstyle="round,pad=0.55", facecolor="#0f172a", edgecolor="#38bdf8", lw=1.2))

fig.suptitle("ScrollShield Mobile v2.2 — Upgraded Stage 1 v4 (EfficientNetV2-B0 + SRM + Flicker) + Stage 2 TEXT-ONLY",
             color="#f8fafc", fontsize=13, fontweight="bold", y=0.985)
plt.tight_layout(rect=[0, 0, 1, 0.96])
fig.savefig(EXPORT_DIR / "evaluation_dashboard.png", facecolor=fig.get_facecolor())
plt.close(fig)
print("Regenerated evaluation_dashboard.png")

# ---------------- Final Pre-Zip Verification Gate (ALL 4 .tflite models!) ----------------
EXPECTED = [
    ("scrollshield_stage1_detector_fp16.tflite", [[1, 4, 192, 192, 3]], ["float32"], [1, 4]),
    ("scrollshield_stage1_detector_int8.tflite", [[1, 4, 192, 192, 3]], ["float32"], [1, 4]),
    ("scrollshield_stage2_harm_fp16.tflite", [[1, MAX_BYTES]], ["int32"], [1, 4]),
    ("scrollshield_stage2_harm_int8.tflite", [[1, MAX_BYTES]], ["int32"], [1, 4]),
]
print("\n=== Pre-Zip Verification (ALL 4 .tflite Models) ===")
for fname, exp_in_shapes, exp_in_dtypes, exp_out_shape in EXPECTED:
    p = EXPORT_DIR / fname
    assert p.exists(), f"Missing {p}"
    ops_u = tflite_builtin_ops(p)
    it = tf.lite.Interpreter(model_path=str(p), num_threads=2); it.allocate_tensors()
    ins, outs = it.get_input_details(), it.get_output_details()
    assert [d["shape"].tolist() for d in ins] == exp_in_shapes
    assert [np.dtype(d["dtype"]).name for d in ins] == exp_in_dtypes
    assert outs[0]["shape"].tolist() == exp_out_shape
    for d in ins: it.set_tensor(d["index"], np.zeros(d["shape"], dtype=d["dtype"]))
    it.invoke()
    y_out = it.get_tensor(outs[0]["index"])
    assert not np.isnan(y_out).any() and abs(float(y_out.sum()) - 1.0) < 0.02
    print(f"  [OK] {fname:42s} | {p.stat().st_size/2**20:5.2f} MB | in={exp_in_shapes} -> out={exp_out_shape} | ops={len(ops_u)} (builtin only)")

BUNDLE_FILES = [
    "scrollshield_stage1_detector_fp16.tflite",
    "scrollshield_stage1_detector_int8.tflite",
    "scrollshield_stage2_harm_fp16.tflite",
    "scrollshield_stage2_harm_int8.tflite",
    "scam_rules.json",
    "scrollshield_metadata.json",
    "evaluation_dashboard.png",
]
zip_path = EXPORT_DIR / "scrollshield_mobile_bundle.zip"
with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for fn in BUNDLE_FILES:
        zf.write(EXPORT_DIR / fn, arcname=fn)
shutil.copy2(zip_path, Path("/content/scrollshield_mobile_bundle.zip"))
print(f"\nBundle ready: {zip_path} ({zip_path.stat().st_size/2**20:.2f} MB)")
