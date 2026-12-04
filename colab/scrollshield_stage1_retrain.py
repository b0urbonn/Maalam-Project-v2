# -*- coding: utf-8 -*-
"""
ScrollShield Stage-1 retrain — paste cell-by-cell into Google Colab.

Goal: fix missed detections on viral social-media AI content
(AI influencers, AI music/dance clips, screen-recorded TikTok/Reels/Shorts
with UI). Architecture matches the shipped model:
  MobileNetV3-Small + SRM 5x5 high-pass residual stream + temporal head
  input [1,4,192,192,3] float32 -> output [1,4] softmax
  classes: Real, AI_Generated_Video, Face_Deepfake, NonVideo_UI_Scroll

HOW TO RUN
  1. Upload this file to Colab (Runtime > GPU, T4 is enough).
  2. Put training videos in Google Drive under:
       MyDrive/scrollshield_stage1/{Real,AI_Generated_Video,Face_Deepfake,NonVideo_UI_Scroll}/*.mp4
     (any video container ffmpeg reads; ~50-200 clips per class is a good start)
  3. Run cells top to bottom. Outputs land in /content/out/ — download the
     bundle and drop the .tflite files into src/assets/models/ of the app.
"""

# %% [markdown]
# ## 0. Setup

# %%
!pip -q install "torch==2.5.*" torchvision "tensorflow==2.18.*" opencv-python-headless pandas scikit-learn
import torch, torch.nn as nn, torch.nn.functional as F
assert torch.cuda.is_available(), "Runtime > Change runtime type > GPU"
print("GPU:", torch.cuda.get_device_name(0))

# %%
import os, json, math, random, glob, subprocess, zipfile, time
import numpy as np
import cv2
from pathlib import Path
from torch.utils.data import Dataset, DataLoader

SEED = 1337
random.seed(SEED); np.random.seed(SEED); torch.manual_seed(SEED)
CLASSES = ["Real", "AI_Generated_Video", "Face_Deepfake", "NonVideo_UI_Scroll"]
CLS2IDX = {c: i for i, c in enumerate(CLASSES)}
T, SIZE = 4, 192          # rolling buffer: 4 frames @ ~8fps sampling
BATCH = 16

# %% [markdown]
# ## 1. Data
#
# Put clips in Drive folders per class. Suggested sources:
#   AI_Generated_Video: screen-recorded viral AI TikToks/Reels, Veo/Sora/
#     Kling/Runway/Pika outputs, AI influencer clips, AI music/dance videos
#   Face_Deepfake: face-swap/lip-sync/re-enactment clips (DFDC, FaceForensics++)
#   Real: real TikTok/Reels/Shorts screen recordings WITH compression,
#     beauty/AR-filter footage, video calls, vlogs — NOT AI
#   NonVideo_UI_Scroll: static screenshots, app UIs, text-heavy scrolls
#
# Aim: >=80 clips/class for a meaningful delta. More Real variety = fewer FPs.

# %%
from google.colab import drive
drive.mount('/content/drive')
DATA = Path('/content/drive/MyDrive/scrollshield_stage1')
for c in CLASSES:
    (DATA / c).mkdir(parents=True, exist_ok=True)

def list_clips(cls):
    exts = ('*.mp4', '*.mov', '*.mkv', '*.webm', '*.avi')
    out = []
    for e in exts:
        out += glob.glob(str(DATA / cls / e))
    return sorted(out)

for c in CLASSES:
    print(f"{c:22} {len(list_clips(c))} clips")

# %% [markdown]
# ## 2. Clip extraction -> [N, T, SIZE, SIZE, 3] uint8
#
# Each video yields up to `clips_per_video` 4-frame windows sampled across
# the clip (first/middle/last windows like the live buffer).

# %%
CLIPS_PER_VIDEO = 3
_cache = Path('/content/clip_cache.npz')

def extract_clip_frames(path, n_windows=CLIPS_PER_VIDEO):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        return []
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    if total < T * 2:
        cap.release(); return []
    # windows: start, 40%, 75% of the video
    starts = [0.0, 0.4, 0.75][:n_windows]
    out = []
    for s in starts:
        frames = []
        # sample T frames evenly inside a ~1.2s window (matches ~8fps feel)
        win = max(T, int(fps * 1.2))
        f0 = int(total * s)
        f1 = min(total - 1, f0 + win)
        if f1 <= f0: f1 = min(total - 1, f0 + T)
        idxs = np.linspace(f0, f1, T).astype(int)
        for fi in idxs:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
            ok, fr = cap.read()
            if not ok: break
            fr = cv2.cvtColor(fr, cv2.COLOR_BGR2RGB)
            fr = cv2.resize(fr, (SIZE, SIZE), interpolation=cv2.INTER_AREA)
            frames.append(fr)
        if len(frames) == T:
            out.append(np.stack(frames))  # [T,H,W,3]
    cap.release()
    return out

def build_dataset():
    xs, ys, srcs = [], [], []
    for cls in CLASSES:
        for p in list_clips(cls):
            for clip in extract_clip_frames(p):
                xs.append(clip); ys.append(CLS2IDX[cls]); srcs.append(Path(p).name)
    X = np.stack(xs) if xs else np.zeros((0, T, SIZE, SIZE, 3), np.uint8)
    return X, np.array(ys), srcs

if _cache.exists():
    d = np.load(_cache, allow_pickle=True)
    X, Y, SRC = d['X'], d['y'], list(d['src'])
else:
    X, Y, SRC = build_dataset()
    np.savez_compressed(_cache, X=X, y=Y, src=np.array(SRC))
print("clips:", X.shape, "label dist:", np.bincount(Y, minlength=4))

# train/val split by SOURCE FILE (no clip leakage across split)
uniq = sorted(set(SRC))
random.shuffle(uniq)
val_src = set(uniq[: max(1, int(0.15 * len(uniq)))])
val_mask = np.array([s in val_src for s in SRC])
tr_idx = np.where(~val_mask)[0]; va_idx = np.where(val_mask)[0]
print(f"train {len(tr_idx)} / val {len(va_idx)}")

# %% [markdown]
# ## 3. Model — MobileNetV3-Small + SRM residual + temporal head
#
# SRM: fixed 5x5 high-pass filters (3 per RGB channel -> 15 maps), passed
# through a learned 1x1 bottleneck and concatenated with RGB -> 18ch input
# to MobileNetV3-Small. Temporal head sees per-frame embeddings plus
# first/second-order differences (flicker artifacts live there).

# %%
class SRMStem(nn.Module):
    """Fixed 5x5 high-pass residual filters (stealth-analysis SRM set):
    3 kernels x RGB = 9 maps -> learned 1x1 projection to `out_ch`."""
    def __init__(self, out_ch=15):
        super().__init__()
        base = torch.tensor([
            [0,0,0,0,0, 0,-1,2,-1,0, 0,2,-4,2,0, 0,-1,2,-1,0, 0,0,0,0,0],
            [0,0,0,0,0, 0,0,0,0,0, 0,-1,2,-1,0, 0,2,-4,2,0, 0,-1,2,-1,0],
            [0,0,0,0,0, 0,-1,2,-1,0, 0,2,-4,2,0, 0,-1,2,-1,0, 0,0,0,0,0],
        ], dtype=torch.float32).view(1,1,5,5).repeat(3,3,1,1)  # [3,3,5,5]
        w = torch.zeros(9,3,5,5)
        for i in range(9):
            w[i] = base[i % 3] * (1.0 if i < 3 else 0.5)
        self.conv = nn.Conv2d(3, 9, 5, padding=2, bias=False)
        with torch.no_grad():
            self.conv.weight.copy_(w)
        self.proj = nn.Conv2d(9, out_ch, 1)

    def forward(self, x):  # x: [B,T,3,H,W]
        B,Tt,C,H,W = x.shape
        xf = x.reshape(B*Tt,C,H,W)
        r = self.proj(F.relu(self.conv(xf)))
        return r.reshape(B,Tt,-1,H,W)

class Stage1(nn.Module):
    def __init__(self, num_classes=4):
        super().__init__()
        self.srm = SRMStem(15)
        # MobileNetV3-Small features, first conv widened 18ch (RGB+SRM)
        from torchvision.models import mobilenet_v3_small, MobileNet_V3_Small_Weights
        bb = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1)
        # widen first conv 3 -> 18ch (RGB + 15 SRM maps); tile RGB weights,
        # zero-pad the SRM channels so pretrained features stay intact
        old = bb.features[0][0]
        new = nn.Conv2d(18, old.out_channels, old.kernel_size, old.stride, old.padding, bias=False)
        with torch.no_grad():
            w = torch.zeros_like(new.weight)
            w[:, :3] = old.weight
            new.weight.copy_(w)
        bb.features[0][0] = new
        self.backbone = bb.features          # -> [B*T, 576, 6, 6]
        self.pool = nn.AdaptiveAvgPool2d(1)
        # temporal head on [mean, diff1, diff2] of frame embeddings
        self.head = nn.Sequential(
            nn.Linear(576*3, 256), nn.Hardswish(), nn.Dropout(0.2),
            nn.Linear(256, num_classes),
        )

    def forward(self, x):  # [B,T,3,H,W] float 0..1
        B,Tt = x.shape[:2]
        srm = self.srm(x)                     # [B,T,15,H,W]
        xin = torch.cat([x, srm], dim=2)      # [B,T,18,H,W]
        xf = xin.reshape(B*Tt, 18, SIZE, SIZE)
        f = self.backbone(xf)                 # [B*T,576,6,6]
        emb = self.pool(f).flatten(1)         # [B*T,576]
        emb = emb.reshape(B,Tt,576)
        mean = emb.mean(1)
        d1 = (emb[:, 1:, :] - emb[:, :-1, :]).mean(1) if Tt > 1 else torch.zeros_like(mean)
        d2 = ((emb[:, 2:, :] - emb[:, 1:-1, :]) - (emb[:, 1:-1, :] - emb[:, :-2, :])).mean(1) if Tt > 3 else torch.zeros_like(mean)
        z = torch.cat([mean, d1, d2], dim=1)
        return self.head(z)

# sanity: TFLite-friendly ops only (conv/linear/sub/mean — all BUILTINS)
model = Stage1().cuda()
with torch.no_grad():
    out = model(torch.rand(2,T,3,SIZE,SIZE).cuda())
print("forward ok:", out.shape)

# %% [markdown]
# ## 4. Train

# %%
class ClipDS(Dataset):
    def __init__(self, idxs): self.idxs = idxs
    def __len__(self): return len(self.idxs)
    def __getitem__(self, i):
        c = X[self.idxs[i]].astype(np.float32) / 255.0
        # light aug: horizontal flip + brightness jitter (compression-ish)
        if random.random() < 0.5: c = c[:, :, ::-1, :]
        c = np.clip(c * random.uniform(0.85, 1.15) + random.uniform(-0.05, 0.05), 0, 1)
        return torch.from_numpy(c).permute(0,3,1,2), int(Y[self.idxs[i]])

def to_model_input(c):  # [T,3,H,W] -> [1,T,3,H,W]
    return c.unsqueeze(0)

tr_loader = DataLoader(ClipDS(tr_idx), batch_size=BATCH, shuffle=True, num_workers=2)
va_loader = DataLoader(ClipDS(va_idx), batch_size=BATCH, num_workers=2)

opt = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=1e-4)
steps_per_epoch = math.ceil(len(tr_idx)/BATCH)
EPOCHS = 12
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=3e-4,
        total_steps=EPOCHS*steps_per_epoch, pct_start=0.15)
lossf = nn.CrossEntropyLoss(label_smoothing=0.05)

for ep in range(EPOCHS):
    model.train(); tl = 0; nb = 0
    for c, y in tr_loader:
        c = c.cuda(non_blocking=True); y = y.cuda()  # c: [B,T,3,H,W]
        logits = model(c)
        loss = lossf(logits, y)
        opt.zero_grad(); loss.backward(); opt.step(); sched.step()
        tl += loss.item(); nb += 1
    model.eval(); correct = tot = 0
    with torch.no_grad():
        for c, y in va_loader:
            c = c.cuda(); y = y.cuda()
            pred = model(c).argmax(1)
            correct += (pred == y).sum().item(); tot += y.numel()
    print(f"ep{ep:02d} loss {tl/nb:.4f} val_acc {correct/max(tot,1):.4f}")

# %% [markdown]
# ## 5. Per-class eval + TFLite export
#
# IMPORTANT: verify per-class recall on your NEW social AI clips before
# shipping — that's the metric that was failing.

# %%
from sklearn.metrics import classification_report, confusion_matrix
model.eval(); preds, gts = [], []
with torch.no_grad():
    for c, y in va_loader:
        preds += model(c.cuda()).argmax(1).cpu().tolist()
        gts += y.tolist()
print(classification_report(gts, preds, target_names=CLASSES, digits=4))
print("confusion (rows=true):\n", confusion_matrix(gts, preds))

# %% [markdown]
# ## 5b. Explainability — what is the model actually keying on?
#
# Temporal flicker is THE artifact AI video leaves behind. Measure the
# mean abs frame-to-frame difference per clip and correlate with the
# model's AI probability — if real clips show similar flicker to AI
# clips, the temporal head has nothing to grab and you need more
# diverse AI training data (or the model is latching onto content, not
# artifacts).

# %%
def flicker_score(clip):  # clip [T,H,W,3] uint8
    f = clip.astype(np.float32).mean(axis=(1, 2, 3))  # per-frame mean
    return float(np.abs(np.diff(f)).mean())

def ai_prob(clip):  # clip -> P(AI_Generated_Video) via torch model
    x = torch.from_numpy(clip).permute(0,3,1,2)[None].float().cuda()/255.
    with torch.no_grad():
        return torch.softmax(model(x), 1)[0, CLS2IDX['AI_Generated_Video']].item()

rows = []
for i in va_idx[:400]:
    rows.append({
        'label': CLASSES[Y[i]],
        'flicker': flicker_score(X[i]),
        'ai_prob': ai_prob(X[i]),
        'src': SRC[i],
    })
import pandas as pd
df = pd.DataFrame(rows)
print(df.groupby('label')[['flicker','ai_prob']].mean().round(3))
print("\nWorst misses (AI clips scored as Real):")
miss = df[(df.label=='AI_Generated_Video')].nsmallest(10, 'ai_prob')
print(miss.to_string(index=False))
# If flicker(AI) ~ flicker(Real), add MORE diverse AI generators to training.

# %%
# Export fp32 -> TFLite fp16 + int8 (BUILTINS only, input [1,4,192,192,3])
import tensorflow as tf
model.eval().cpu()
class Wrap(nn.Module):
    def forward(self, x):  # x [1,4,192,192,3] float32 (channels-last, matches app)
        xt = x.permute(0, 1, 4, 2, 3)  # -> [1,T,3,H,W]
        return torch.softmax(model(xt), dim=1)
wrap = Wrap().eval()
example = torch.rand(1,T,SIZE,SIZE,3)
traced = torch.jit.trace(wrap, example)
tf_mod = torch.onnx2tf.convert if False else None
# use onnx -> tf path (onnx2tf) or tf.lite via onnx2tf; simplest reliable:
# torch -> ONNX -> onnx2tf
!pip -q install onnx onnx2tf
import onnx
onnx_path = '/content/stage1.onnx'
torch.onnx.export(wrap, example, onnx_path,
    input_names=['clip_frames'], output_names=['Identity'],
    opset_version=17, dynamic_axes={'clip_frames': {0:'batch'}, 'Identity': {0:'batch'}})
import onnx2tf
onnx2tf.convert(onnx_path, output_folder_path='/content/tf_stage1')
converter = tf.lite.TFLiteConverter.from_saved_model('/content/tf_stage1/saved_model')
converter.optimizations = [tf.lite.Optimize.DEFAULT]
converter.target_spec.supported_types = [tf.float16]
open('/content/scrollshield_stage1_detector_fp16.tflite','wb').write(converter.convert())

converter = tf.lite.TFLiteConverter.from_saved_model('/content/tf_stage1/saved_model')
converter.optimizations = [tf.lite.Optimize.DEFAULT]
def representative_dataset():
    it = iter(va_loader)
    while True:
        c, _ = next(it)
        yield [c[:1].permute(0, 1, 3, 4, 2).numpy().astype(np.float32)]  # [1,T,H,W,C]
converter.representative_dataset = representative_dataset
converter.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS]
converter.inference_input_type = tf.float32
converter.inference_output_type = tf.float32
open('/content/scrollshield_stage1_detector_int8.tflite','wb').write(converter.convert())
print("exported fp16 + int8")

# %% [markdown]
# ## 6. Package + metadata
#
# Download `scrollshield_stage1_detector_fp16.tflite` (and _int8) from
# /content/, then in the app repo:
#   cp fp16 -> src/assets/models/scrollshield_stage1_detector_fp16.tflite
#   update scrollshield_metadata.json stage1 metrics (acc, per-class)
# Stage 2 + scam_rules.json stay untouched.

# %%
import shutil
os.makedirs('/content/out', exist_ok=True)
for f in ['scrollshield_stage1_detector_fp16.tflite','scrollshield_stage1_detector_int8.tflite']:
    shutil.copy(f'/content/{f}', f'/content/out/{f}')
with zipfile.ZipFile('/content/out/scrollshield_stage1_bundle.zip','w') as z:
    for f in os.listdir('/content/out'):
        if f.endswith('.tflite'): z.write(f'/content/out/{f}', f)
print("bundle: /content/out/scrollshield_stage1_bundle.zip")
!ls -la /content/out/
