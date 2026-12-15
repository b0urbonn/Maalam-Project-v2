# Cell 4 (Stage 1 v3): Retrain ONLY Stage 1 on Broadened Viral Social AI, I2V, AI Avatars,
# Lip-Sync/Reenactment Deepfakes, Beauty/AR-Filtered Real & TikTok/Reels Screen Recordings
import pickle, math, time
from collections import Counter
from keras import layers, ops

npz_v = np.load(DATA_DIR / "stage1_video_clips_v3.npz")
with open(DATA_DIR / "ui_screens.pkl", "rb") as f:
    ui_split = pickle.load(f)
S1_CLASSES = ["Real", "AI_Generated_Video", "Face_Deepfake", "NonVideo_UI_Scroll"]
T, IMG = 4, 192

# ---------------- Phone rolling-buffer emulation for NonVideo_UI_Scroll ----------------
ROLLING_BUFFER = {
    "T": T, "sample_fps": 8,
    "scene_cut_mad_thumb48_gray": 28.0,
    "reset_policy": "refill_with_new_frame",
}

def _thumb(fr):
    return cv2.resize(cv2.cvtColor(fr, cv2.COLOR_RGB2GRAY), (48, 48), interpolation=cv2.INTER_AREA).astype(np.float32)

def _jpeg(fr, q):
    ok, b = cv2.imencode(".jpg", fr[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, int(q)])
    return cv2.imdecode(b, cv2.IMREAD_COLOR)[..., ::-1]

def _view(tall, y, scale, dx, dy):
    H, W = tall.shape[:2]
    s = max(32, int(round(min(W, H) * scale)))
    x0 = (W - s) // 2; y0 = int(np.clip(y, 0, max(0, H - s)))
    crop = tall[y0:y0 + s, x0:x0 + s]
    if crop.shape[0] < s:
        crop = cv2.copyMakeBorder(crop, 0, s - crop.shape[0], 0, 0, cv2.BORDER_REPLICATE)
    crop = cv2.warpAffine(crop, np.float32([[1, 0, dx], [0, 1, dy]]), (s, s), borderMode=cv2.BORDER_REPLICATE)
    return cv2.resize(crop, (IMG, IMG), interpolation=cv2.INTER_AREA)

def ui_session_clip(screens, r):
    mode = r.choice(["static", "slow_scroll", "fling", "cut"], p=[0.36, 0.30, 0.12, 0.22])
    tall = screens[r.integers(len(screens))][0]
    scale = r.uniform(0.80, 1.0); y = r.uniform(0, max(1, tall.shape[0] - IMG))
    v = {"static": 0.0, "slow_scroll": r.uniform(2, 14), "fling": r.uniform(24, 68)}.get(mode, r.uniform(0, 8)) * r.choice([-1, 1])
    q = int(r.integers(50, 96)); gain, bias = float(r.uniform(0.84, 1.14)), float(r.uniform(-14, 14))
    cut_at = int(r.integers(2, 6)) if mode == "cut" else -1
    miss = r.random() < 0.35
    buf, clips, prev = [], [], None
    for t in range(7):
        if t == cut_at:
            tall = screens[r.integers(len(screens))][0]
            y = r.uniform(0, max(1, tall.shape[0] - IMG)); scale = r.uniform(0.80, 1.0)
        y += v + r.normal(0, 0.5 if mode == "static" else 1.8)
        if y < 0 or y > tall.shape[0] - IMG: v = -v
        fr = _view(tall, y, scale, r.normal(0, 0.35), r.normal(0, 0.35)).astype(np.float32)
        fr = _jpeg(np.clip(fr * gain + bias, 0, 255).astype(np.uint8), q)
        th = _thumb(fr)
        if prev is not None and np.abs(th - prev).mean() > ROLLING_BUFFER["scene_cut_mad_thumb48_gray"] and not miss:
            buf = [fr] * T
        else:
            buf = (buf + [fr])[-T:]
        prev = th
        if len(buf) == T: clips.append(np.stack(buf))
    return clips[int(r.integers(len(clips)))]

def make_ui_clips(screens, n_per_screen, seed):
    r = np.random.default_rng(seed)
    return np.stack([ui_session_clip(screens, r) for _ in range(int(len(screens) * n_per_screen))]).astype(np.uint8)

t0 = time.time()
UI = {name: make_ui_clips(ui_split[name], 2.0, SEED + i) for i, name in enumerate(["train", "val", "test"])}
print(f"UI clips synthesised in {time.time()-t0:.1f}s:", {k: v.shape[0] for k, v in UI.items()})

def split_arrays(name):
    X = np.concatenate([npz_v[f"X_{name}"], UI[name]])
    y = np.concatenate([npz_v[f"y_{name}"], np.full(len(UI[name]), 3, dtype=np.int64)])
    tags = np.concatenate([npz_v[f"tags_{name}"], np.array(["ui_screen"] * len(UI[name]))])
    return X, y, tags

Xtr, ytr, ttr = split_arrays("train")
Xva, yva, tva = split_arrays("val")
Xte, yte, tte = split_arrays("test")
for n, y_ in [("train", ytr), ("val", yva), ("test", yte)]:
    print(f"  {n:5s}: {len(y_):5d} clips | {dict(zip(S1_CLASSES, np.bincount(y_, minlength=4).tolist()))}")

# ---------------- Online Augmentations (Beauty/AR filters on Real + TikTok/Reels HUD on ALL video classes!) ----------------
NEW_SOCIAL_AI_TAGS = {
    "ai_social_shorts", "ai_social_hud", "ai_kling", "ai_luma", "ai_music_omnihuman",
    "ai_i2v_hailuo02", "ai_i2v_marey", "ai_i2v_seedance",
    "ai_i2v_runway_gen4", "ai_i2v_wan22", "ai_i2v_hunyuan", "ai_i2v_ltx2",
    "ai_i2v_dynamicrafter", "ai_i2v_animate", "ai_i2v_tomoviee",
    "ai_runway_deepact", "ai_animatediff", "ai_cogvideox", "ai_videopoet", "ai_sdvideo",
    "ai_avatar_echomimic", "ai_avatar_memo", "ai_avatar_sonic",
}

def augment_clip_v3(clip, label, tag, r):
    c = clip
    if label != 3 and r.random() < 0.05:                    # app scene-cut reset on video
        c = np.repeat(c[r.integers(T)][None], T, 0)
    if label != 3 and r.random() < 0.50:
        c = c[:, :, ::-1]
    if r.random() < 0.55:                                   # clip-consistent zoom/pan crop
        s = int(IMG * r.uniform(0.78, 1.0)); y0 = r.integers(0, IMG - s + 1); x0 = r.integers(0, IMG - s + 1)
        c = np.stack([cv2.resize(f[y0:y0 + s, x0:x0 + s], (IMG, IMG), interpolation=cv2.INTER_LINEAR) for f in c])
    # Beauty/AR/camera filter augmentation on Real videos (prevents false positives on beauty-filtered real clips!)
    if label == 0 and tag != "real_beauty_filtered" and r.random() < 0.22:
        c = apply_beauty_ar_filter(c, r)
    # Social-media TikTok/Reels/Shorts HUD overlay on video clips (prevents HUD icons confusing AI/Real/UI!)
    if label in (0, 1, 2) and tag not in ("ai_social_hud", "real_tiktok_screenrec") and r.random() < 0.16:
        c = apply_social_hud(c, r, heavy_compress=(r.random() < 0.6))
    if r.random() < 0.16:                                   # screen-capture resolution down/up-scale
        s = int(IMG * r.uniform(0.62, 0.90))
        c = np.stack([cv2.resize(cv2.resize(f, (s, s), interpolation=cv2.INTER_AREA), (IMG, IMG)) for f in c])
    c = c.astype(np.float32)
    if r.random() < 0.72:                                   # exposure / low-light / saturation shift
        g = r.uniform(0.74, 1.24); b = r.uniform(-20, 18); sat = r.uniform(0.70, 1.28)
        m = c.mean(-1, keepdims=True); c = (m + (c - m) * sat) * g + b
    c = np.clip(c, 0, 255).astype(np.uint8)
    if r.random() < 0.48:                                   # mobile H.264/JPEG screenshot compression
        q = int(r.integers(44, 96)); c = np.stack([_jpeg(f, q) for f in c])
    return c

class ClipSeqV3(keras.utils.PyDataset):
    def __init__(self, X, y, tags, bs, train, sample_w=None, **kw):
        super().__init__(**kw)
        self.X, self.y, self.tags, self.bs, self.train, self.sw = X, y, tags, bs, train, sample_w
        self.idx = np.arange(len(y)); self.ep = 0
        if train: np.random.default_rng(SEED).shuffle(self.idx)
    def __len__(self): return math.ceil(len(self.idx) / self.bs)
    def on_epoch_end(self):
        self.ep += 1
        if self.train: np.random.default_rng(SEED + 700 + self.ep).shuffle(self.idx)
    def __getitem__(self, i):
        b = self.idx[i * self.bs:(i + 1) * self.bs]
        r = np.random.default_rng((SEED, self.ep, i))
        X = np.stack([augment_clip_v3(self.X[j], self.y[j], self.tags[j], r) for j in b]) if self.train else self.X[b]
        X = X.astype(np.float32) / 255.0
        y = np.eye(len(S1_CLASSES), dtype=np.float32)[self.y[b]]
        if self.sw is not None: return X, y, self.sw[b]
        return X, y

# ---------------- Identical Production Architecture: MobileNetV3-Small + SRM (Avg+Max) + Flicker (Avg+Max) ----------------
SRM_K = np.array([
    [[0, 0, 0, 0, 0], [0, -1, 2, -1, 0], [0, 2, -4, 2, 0], [0, -1, 2, -1, 0], [0, 0, 0, 0, 0]],
    [[-1, 2, -2, 2, -1], [2, -6, 8, -6, 2], [-2, 8, -12, 8, -2], [2, -6, 8, -6, 2], [-1, 2, -2, 2, -1]],
    [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 1, -2, 1, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]],
], np.float32) / np.array([4, 12, 2], np.float32)[:, None, None]

def conv_bn(x, f, k=3, s=1):
    x = layers.Conv2D(f, k, strides=s, padding="same", use_bias=False)(x)
    x = layers.BatchNormalization()(x)
    return layers.ReLU()(x)

def build_stage1(backbone_weights="imagenet"):
    inp = keras.Input((T, IMG, IMG, 3), name="clip_frames")
    fr = ops.reshape(inp, (-1, IMG, IMG, 3))
    mnv3 = keras.applications.MobileNetV3Small(
        input_shape=(IMG, IMG, 3), include_top=False, weights=backbone_weights,
        pooling="avg", include_preprocessing=True,
    )
    f_rgb = mnv3(fr * 255.0)
    srm = layers.DepthwiseConv2D(5, padding="same", depth_multiplier=3, use_bias=False, trainable=False, name="srm_highpass")
    res = ops.clip(srm(fr * 255.0), -3.0, 3.0) / 3.0
    r_ = conv_bn(res, 24, 3, 2); r_ = conv_bn(r_, 48, 3, 2); r_ = conv_bn(r_, 64, 3, 2); r_ = conv_bn(r_, 80, 3, 2)
    f_srm = layers.Concatenate()([layers.GlobalAveragePooling2D()(r_), layers.GlobalMaxPooling2D()(r_)])
    feat = layers.Concatenate()([f_rgb, f_srm])
    seq = ops.reshape(feat, (-1, T, 576 + 160))
    d1 = seq[:, 1:] - seq[:, :-1]; d2 = d1[:, 1:] - d1[:, :-1]
    temporal = layers.Concatenate()([ops.mean(seq, 1), ops.mean(ops.abs(d1), 1), ops.mean(ops.abs(d2), 1)])
    small = layers.AveragePooling2D(2)(fr)
    flat = ops.reshape(small, (-1, T, 96 * 96 * 3))
    p1 = flat[:, 1:] - flat[:, :-1]; p2 = p1[:, 1:] - p1[:, :-1]
    maps = [ops.reshape(p1[:, i], (-1, 96, 96, 3)) for i in range(T - 1)] + [ops.reshape(p2[:, i], (-1, 96, 96, 3)) for i in range(T - 2)]
    fl = layers.Concatenate()(maps) * 8.0
    fl = conv_bn(fl, 32, 3, 2); fl = conv_bn(fl, 48, 3, 2); fl = conv_bn(fl, 64, 3, 2)
    f_flick = layers.Concatenate()([layers.GlobalAveragePooling2D()(fl), layers.GlobalMaxPooling2D()(fl)])
    h = layers.Concatenate()([temporal, f_flick])
    h = layers.Dropout(0.35)(h)
    h = layers.Dense(208, activation="relu")(h)
    h = layers.Dropout(0.25)(h)
    logits = layers.Dense(len(S1_CLASSES), name="logits")(h)
    model = keras.Model(inp, logits, name="scrollshield_stage1_detector")
    srm.set_weights([np.stack([np.stack([SRM_K[k] for k in range(3)], -1)] * 3, 2).reshape(5, 5, 3, 3)])
    return model, mnv3

s1_model, s1_backbone = build_stage1(backbone_weights="imagenet")
# Warm-start from converged Stage 1 v2 weights if available (same exact architecture -> faster & stronger!)
v2_w = DATA_DIR / "stage1_best.weights.h5"
if v2_w.exists():
    s1_model.load_weights(str(v2_w))
    print(f"Warm-started Stage 1 v3 from {v2_w} ({s1_model.count_params()/1e6:.2f} M params)")
else:
    print(f"Initialized Stage 1 v3 from ImageNet ({s1_model.count_params()/1e6:.2f} M params)")

# Balanced class weights + strong boost on newly added avatars/LivePortrait/Roop & Real protection cohorts
cnt = np.bincount(ytr, minlength=4).astype(np.float32)
cw = cnt.sum() / (4 * cnt); cw[0] *= 1.32; cw[1] *= 1.15; cw[2] *= 1.48; cw = cw / cw.mean()
sw_tr = cw[ytr].copy()
for tg in ["real_beauty_filtered", "real_tiktok_screenrec", "real_videocall_asian", "real_videocall_webcam",
           "real_videocall_selfie", "real_ph_social", "real_celebv_talking", "real_ff_orig"]:
    sw_tr[ttr == tg] *= 1.38
for tg in ["ai_social_shorts", "ai_social_hud", "ai_kling", "ai_luma", "ai_music_omnihuman",
           "ai_i2v_hailuo02", "ai_i2v_runway_gen4"]:
    sw_tr[ttr == tg] *= 1.30
for tg in ["ai_avatar_echomimic", "ai_avatar_memo", "df_liveportrait", "df_roop_swap"]:
    sw_tr[ttr == tg] *= 3.20
sw_tr[ttr == "df_wav2lip"] *= 2.00
sw_tr = sw_tr / sw_tr.mean()
print("Stage 1 v3 base class weights:", dict(zip(S1_CLASSES, np.round(cw, 3).tolist())))

def per_class_recall(y, p):
    return np.array([(p[y == k] == k).mean() if (y == k).any() else np.nan for k in range(4)])

va_new_ai = np.array([t in NEW_SOCIAL_AI_TAGS for t in tva])
va_beauty = (tva == "real_beauty_filtered")
va_screen = (tva == "real_tiktok_screenrec")
va_avatar = np.isin(tva, ["ai_avatar_echomimic", "ai_avatar_memo"])
va_new_df = np.isin(tva, ["df_liveportrait", "df_roop_swap", "df_wav2lip"])

class Stage1V3Ckpt(keras.callbacks.Callback):
    def __init__(self): super().__init__(); self.best = -1.0; self.best_w = None; self.hist = []
    def on_epoch_end(self, ep, logs=None):
        p = np.argmax(self.model.predict(ClipSeqV3(Xva, yva, tva, 48, False), verbose=0), 1)
        rec = per_class_recall(yva, p)
        r_new_ai = float((p[va_new_ai] == 1).mean()) if va_new_ai.any() else rec[1]
        r_beauty = float((p[va_beauty] == 0).mean()) if va_beauty.any() else rec[0]
        r_screen = float((p[va_screen] == 0).mean()) if va_screen.any() else rec[0]
        r_av     = float((p[va_avatar] == 1).mean()) if va_avatar.any() else r_new_ai
        r_ndf    = float((p[va_new_df] == 2).mean()) if va_new_df.any() else rec[2]
        score = float(np.nanmean(rec) + 0.45 * np.nanmin(rec) + 0.30 * r_new_ai + 0.25 * r_beauty + 0.20 * r_screen + 0.25 * r_av + 0.35 * r_ndf)
        self.hist.append({"epoch": ep + 1, "rec": rec.tolist(), "new_ai": r_new_ai, "beauty": r_beauty, "avatar": r_av, "new_df": r_ndf, "score": score})
        print(f"   val rec {dict(zip(S1_CLASSES, np.round(rec, 3).tolist()))} | newAI={r_new_ai:.3f} avAI={r_av:.3f} newDF={r_ndf:.3f} beauty={r_beauty:.3f} scr={r_screen:.3f} score={score:.3f}")
        if ep >= 1 and score > self.best:
            self.best, self.best_w = score, self.model.get_weights()

loss_fn = keras.losses.CategoricalCrossentropy(from_logits=True, label_smoothing=0.04)
BS = 20     # ~3.4 GiB VRAM peak (safe headroom on L4 GPU)
EPOCHS = 8  # Warm-start fine-tune with 3.2x boost on new avatars/LivePortrait/Roop + label smoothing
train_seq = ClipSeqV3(Xtr, ytr, ttr, BS, True, sample_w=sw_tr, workers=10, use_multiprocessing=False)
steps = len(train_seq) * EPOCHS
sched = keras.optimizers.schedules.CosineDecay(4e-5, steps, warmup_target=2.8e-4, warmup_steps=len(train_seq) // 2, alpha=0.02)
s1_backbone.trainable = True
s1_model.compile(optimizer=keras.optimizers.AdamW(sched, weight_decay=1e-4), loss=loss_fn, metrics=["accuracy"])
ckpt = Stage1V3Ckpt()
t0 = time.time()
s1_model.fit(train_seq, epochs=EPOCHS, callbacks=[ckpt], verbose=2)

s1_model.set_weights(ckpt.best_w)
s1_model.save_weights(str(DATA_DIR / "stage1_v3_best.weights.h5"))
s1_model.save_weights(str(DATA_DIR / "stage1_best.weights.h5"))
print(f"\nStage 1 v3 training done in {(time.time()-t0)/60:.1f} min | best val score={ckpt.best:.3f}")
