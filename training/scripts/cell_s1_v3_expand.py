# Cell 3b: Stage 1 v3 Expansion — Viral Social AI (Shorts, Kling, Runway Gen-4, Hailuo-02, Luma, I2V, AI Avatars),
# Lip-Sync/Reenactment Deepfakes (Wav2Lip, LivePortrait, InSwapper/Roop), Beauty/AR-Filtered Real & TikTok/Reels HUDs
import re, io, os, zlib, glob, time, random, zipfile, subprocess, threading
from pathlib import Path
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np
from huggingface_hub import HfApi, hf_hub_download

os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
T, IMG, STRIDE_SEC = 4, 192, 0.12
RAW3 = DATA_DIR / "raw_v3"
REENC3 = RAW3 / "reenc"
RAW3.mkdir(parents=True, exist_ok=True)
REENC3.mkdir(parents=True, exist_ok=True)
rng_v3 = random.Random(SEED + 303)
_api_v3 = HfApi()
_tls3 = threading.local()

def get_haar3():
    if not hasattr(_tls3, "haar"):
        _tls3.haar = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    return _tls3.haar

def split_of(group):
    b = zlib.crc32(group.encode()) % 10
    return "test" if b == 0 else ("val" if b == 1 else "train")

def center_square3(fr):
    h, w = fr.shape[:2]; s = min(h, w); y, x = (h - s) // 2, (w - s) // 2
    return cv2.resize(fr[y:y + s, x:x + s], (IMG, IMG), interpolation=cv2.INTER_AREA)

def detect_face_box3(fr_rgb, expand=1.55):
    h, w = fr_rgb.shape[:2]
    gray = cv2.cvtColor(fr_rgb, cv2.COLOR_RGB2GRAY)
    faces = get_haar3().detectMultiScale(gray, 1.13, 3, minSize=(max(24, min(h, w) // 11), max(24, min(h, w) // 11)))
    if len(faces) == 0: return None
    x, y, fw, fh = max(faces, key=lambda b: b[2] * b[3])
    cx, cy = x + fw / 2.0, y + fh / 2.0
    s = int(min(h, w, max(fw, fh) * expand))
    x0 = int(np.clip(round(cx - s / 2.0), 0, max(0, w - s)))
    y0 = int(np.clip(round(cy - s / 2.0), 0, max(0, h - s)))
    return (x0, y0, s)

def extract_clips3(path, n_clips, prefer_face=False):
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS); fps = fps if 1 < fps < 121 else 25.0
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    stride = max(1, int(round(fps * STRIDE_SEC)))
    span = stride * (T - 1) + 1
    clips = []
    if n <= 0 or n < span:
        frames = []
        while len(frames) < 300:
            ok, fr = cap.read()
            if not ok: break
            frames.append(cv2.cvtColor(fr, cv2.COLOR_BGR2RGB))
        cap.release()
        if len(frames) >= T:
            st = max(1, min(stride, (len(frames) - 1) // (T - 1)))
            sp = st * (T - 1) + 1
            for s in np.linspace(0, len(frames) - sp, n_clips + 2)[1:-1].astype(int):
                seq = [frames[s + i * st] for i in range(T)]
                box = detect_face_box3(seq[1]) if prefer_face else None
                if box is not None:
                    x0, y0, sz = box
                    clips.append(np.stack([cv2.resize(f[y0:y0 + sz, x0:x0 + sz], (IMG, IMG), interpolation=cv2.INTER_AREA) for f in seq]))
                else:
                    clips.append(np.stack([center_square3(f) for f in seq]))
        return clips
    for s in np.linspace(0, n - span, n_clips + 2)[1:-1].astype(int):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(s))
        seq, ok = [], True
        for i in range(span):
            r, fr = cap.read()
            if not r: ok = False; break
            if i % stride == 0: seq.append(cv2.cvtColor(fr, cv2.COLOR_BGR2RGB))
        if ok and len(seq) == T:
            box = (detect_face_box3(seq[1]) or detect_face_box3(seq[0])) if prefer_face else None
            if box is not None:
                x0, y0, sz = box
                clips.append(np.stack([cv2.resize(f[y0:y0 + sz, x0:x0 + sz], (IMG, IMG), interpolation=cv2.INTER_AREA) for f in seq]))
            else:
                clips.append(np.stack([center_square3(f) for f in seq]))
    cap.release()
    return clips

def reencode_h264_3(src_path, crf):
    h = zlib.crc32(f"{src_path}:{crf}".encode()) & 0xFFFFFFFF
    dst = REENC3 / f"v3_{h:08x}.mp4"
    if not dst.exists() or dst.stat().st_size < 1024:
        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src_path),
               "-t", "6", "-vf", "scale='trunc(min(480,iw)/2)*2':-2", "-c:v", "libx264",
               "-preset", "ultrafast", "-crf", str(crf), "-pix_fmt", "yuv420p", "-an", str(dst)]
        res = subprocess.run(cmd, timeout=25)
        if res.returncode != 0 or not dst.exists() or dst.stat().st_size < 1024:
            return None
    return str(dst)

# ---------------- Realistic TikTok / Instagram Reels / YouTube Shorts HUD Overlay Simulator ----------------
HUD_HANDLES = ["@aitana.vibes", "@juanvlogs_ph", "@pinoy.trends", "@maya.dance", "@dailyreels.ph",
               "@liza.ootd", "@technews_sea", "@viralclipz", "@manilafoodie", "@miko.covers"]
HUD_CAPTIONS = ["wait till the end #fyp #viral", "grabe ang ganda #tiktokph #reels",
                "new dance challenge! #trending", "pov: friday night #shorts #pinoy",
                "AI version or real? #foryou", "part 2 sa comments! #vlog #manila"]

def _jpeg3(fr, q):
    ok, b = cv2.imencode(".jpg", fr[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, int(q)])
    return cv2.imdecode(b, cv2.IMREAD_COLOR)[..., ::-1]

def apply_social_hud(clip, r, heavy_compress=True):
    """Composite realistic TikTok/Reels/Shorts HUD icons, captions & status bars onto a 4-frame video clip."""
    style = int(r.integers(0, 3))    # 0=TikTok, 1=Reels, 2=Shorts
    handle = HUD_HANDLES[int(r.integers(len(HUD_HANDLES)))]
    cap_txt = HUD_CAPTIONS[int(r.integers(len(HUD_CAPTIONS)))]
    likes = f"{r.integers(1, 999)}.{r.integers(0, 9)}K"
    comms = str(r.integers(12, 9999))
    prog = float(r.uniform(0.15, 0.85))
    has_letterbox = r.random() < 0.25
    q = int(r.integers(34, 68)) if heavy_compress else int(r.integers(58, 90))
    down = float(r.uniform(0.55, 0.85)) if heavy_compress else 1.0
    out = []
    for t_i, fr in enumerate(clip):
        im = fr.copy()
        if down < 0.99:
            s = max(64, int(IMG * down))
            im = cv2.resize(cv2.resize(im, (s, s), interpolation=cv2.INTER_AREA), (IMG, IMG), interpolation=cv2.INTER_LINEAR)
        if has_letterbox:
            bh = int(r.integers(8, 18))
            im[:bh, :] = 0; im[-bh:, :] = 0
        ov = im.copy()
        # Subtle dark bottom & top gradients for text legibility (just like TikTok/Reels/Shorts!)
        cv2.rectangle(ov, (0, IMG - 44), (IMG, IMG), (0, 0, 0), -1)
        cv2.rectangle(ov, (0, 0), (IMG, 18), (0, 0, 0), -1)
        im = cv2.addWeighted(ov, 0.35, im, 0.65, 0)
        # Top navigation bar
        top_txt = "Following | For You" if style == 0 else ("Reels" if style == 1 else "Shorts")
        cv2.putText(im, top_txt, (52 if style == 0 else 8, 13), cv2.FONT_HERSHEY_SIMPLEX, 0.33, (245, 245, 245), 1, cv2.LINE_AA)
        # Right-side action rail (avatar, like, comment, share, music disc)
        rx = IMG - 15
        cv2.circle(im, (rx, 86), 8, (235, 235, 235), -1)
        cv2.circle(im, (rx, 86), 8, (255, 50, 90), 1)
        for cy, col, lbl in [(108, (255, 70, 95), likes), (130, (245, 245, 245), comms), (150, (245, 245, 245), "Share")]:
            cv2.circle(im, (rx, cy), 6, col, -1)
            cv2.putText(im, lbl[:5], (rx - 12, cy + 12), cv2.FONT_HERSHEY_SIMPLEX, 0.23, (250, 250, 250), 1, cv2.LINE_AA)
        cv2.circle(im, (rx, 174), 7, (40, 40, 40), -1)
        cv2.circle(im, (rx, 174), 3, (220, 220, 220), -1)
        # Bottom-left username + caption + sound bar
        cv2.putText(im, handle, (6, IMG - 27), cv2.FONT_HERSHEY_SIMPLEX, 0.33, (255, 255, 255), 1, cv2.LINE_AA)
        cv2.putText(im, cap_txt[:28], (6, IMG - 15), cv2.FONT_HERSHEY_SIMPLEX, 0.27, (230, 230, 230), 1, cv2.LINE_AA)
        cv2.putText(im, "Original Sound - Trending", (6, IMG - 5), cv2.FONT_HERSHEY_SIMPLEX, 0.23, (205, 205, 205), 1, cv2.LINE_AA)
        # Thin progress bar advancing across the 4 frames
        px = int(IMG * min(0.98, prog + t_i * 0.015))
        cv2.line(im, (0, IMG - 1), (IMG, IMG - 1), (110, 110, 110), 2)
        cv2.line(im, (0, IMG - 1), (px, IMG - 1), (255, 255, 255) if style != 2 else (255, 30, 30), 2)
        out.append(_jpeg3(im, q))
    return np.stack(out).astype(np.uint8)

# ---------------- Realistic Mobile Beauty Filter / AR Filter / Camera LUT Simulator (Real Videos!) ----------------
def apply_beauty_ar_filter(clip, r):
    """Apply consistent TikTok/IG/Snow beauty smoothing, portrait glow, LUT color grading & optional AR stickers."""
    mode = int(r.integers(0, 5))   # 0=Beauty Smooth+Glow, 1=Warm/Rosy Paris, 2=Cool Vivid Clarendon, 3=AR Sparkle/Frame, 4=B&W/Film+Vignette
    bil_d = int(r.choice([7, 9, 11]))
    bil_sig = float(r.uniform(35, 78))
    glow_w = float(r.uniform(0.15, 0.35))
    bright = float(r.uniform(6, 22))
    r_gain = float(r.uniform(1.02, 1.15)) if mode in (0, 1) else float(r.uniform(0.90, 1.05))
    g_gain = float(r.uniform(0.98, 1.06))
    b_gain = float(r.uniform(1.04, 1.18)) if mode == 2 else float(r.uniform(0.92, 1.04))
    sat = float(r.uniform(1.10, 1.38)) if mode in (1, 2) else (0.05 if mode == 4 and r.random() < 0.5 else float(r.uniform(0.88, 1.18)))
    add_vignette = (mode in (1, 4)) or (r.random() < 0.35)
    add_ar = (mode == 3) or (r.random() < 0.35)
    # Precompute vignette mask & AR sticker coordinates (consistent across all 4 frames!)
    yy, xx = np.mgrid[0:IMG, 0:IMG]
    vig = np.clip(1.0 - 0.45 * (((xx - IMG / 2) / (IMG * 0.68)) ** 2 + ((yy - IMG / 2) / (IMG * 0.68)) ** 2), 0.55, 1.0)[..., None].astype(np.float32)
    pts = [(int(r.integers(14, IMG - 14)), int(r.integers(14, IMG - 14)), int(r.integers(4, 10))) for _ in range(int(r.integers(4, 9)))]
    ar_txt = r.choice(["REC 00:12", "FILTER: PARIS", "GLOW+", "2026.12", "CUTE", "VIBE"])
    q = int(r.integers(45, 88))
    out = []
    for fr in clip:
        # Bilateral skin smoothing + soft portrait glow (exact signature of mobile beauty cams!)
        sm = cv2.bilateralFilter(fr, bil_d, bil_sig, bil_sig)
        blur = cv2.GaussianBlur(sm, (0, 0), 3.0)
        f = cv2.addWeighted(sm, 1.0 - glow_w, blur, glow_w, 0).astype(np.float32)
        # LUT / channel tint / saturation
        m = f.mean(-1, keepdims=True)
        f = m + (f - m) * sat
        f[..., 0] *= r_gain; f[..., 1] *= g_gain; f[..., 2] *= b_gain
        f = f + bright
        if add_vignette: f *= vig
        im = np.clip(f, 0, 255).astype(np.uint8)
        if add_ar:
            # AR sparkles / hearts / vintage camera frame border
            for px, py, sz in pts:
                cv2.line(im, (px - sz, py), (px + sz, py), (255, 250, 210), 1, cv2.LINE_AA)
                cv2.line(im, (px, py - sz), (px, py + sz), (255, 250, 210), 1, cv2.LINE_AA)
                cv2.circle(im, (px, py), max(1, sz // 3), (255, 220, 240), -1)
            if r.random() < 0.5:
                cv2.rectangle(im, (5, 5), (IMG - 6, IMG - 6), (255, 255, 255), 1)
                cv2.putText(im, ar_txt, (10, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.34, (255, 240, 180), 1, cv2.LINE_AA)
        out.append(_jpeg3(im, q))
    return np.stack(out).astype(np.uint8)

# ---------------- Helper for non-recursive HF folder listing (1 API call per folder -> zero 429!) ----------------
def list_folder_mp4(repo, sub):
    return sorted(x.path for x in _api_v3.list_repo_tree(repo, path_in_repo=sub, repo_type="dataset") if x.path.endswith(".mp4"))

SOCIAL_KW = re.compile(r"(person|woman|man|girl|boy|dance|danc|sing|music|face|portrait|model|fashion|anime|cartoon|actor|stage|concert|selfie|vlog|chef|smile|talk|speak|cat|dog|party|city|car|street)", re.I)

jobs3 = []   # (tag, label, repo, f, n_clips, grp, prefer_face, crf, add_hud)

# 1) Viral AI Shorts (vertical TikTok/Reels/Shorts memes, animations, AI characters, dance/lifestyle)
ai_shorts = list_folder_mp4("ymo2017/ai-shorts-videos", "videos")
rng_v3.shuffle(ai_shorts)
for idx, f in enumerate(ai_shorts[:180]):
    g = "aishort:" + Path(f).stem
    jobs3.append(("ai_social_shorts", 1, "ymo2017/ai-shorts-videos", f, 2, g, False, None, False))
    if idx < 65:
        jobs3.append(("ai_social_hud", 1, "ymo2017/ai-shorts-videos", f, 1, g, False, rng_v3.randint(29, 35), True))
print(f"Queued ai_social_shorts: {min(180, len(ai_shorts))} videos")

# 2) Image-to-Video: Hailuo-02 (Minimax), Marey, Seedance I2V
for sub, tag, cap_n in [("Videos/hailuo-02", "ai_i2v_hailuo02", 75), ("Videos/marey", "ai_i2v_marey", 50), ("Videos/seedance-1-pro", "ai_i2v_seedance", 50)]:
    fs = list_folder_mp4("Rapidata/image-to-video-human-preference-seedance-1-pro", sub)
    rng_v3.shuffle(fs)
    for idx, f in enumerate(fs[:cap_n]):
        g = "ri2v:" + (re.findall(r"_(\d{3,5})", Path(f).stem) or [Path(f).stem])[0]
        jobs3.append((tag, 1, "Rapidata/image-to-video-human-preference-seedance-1-pro", f, 2, g, False, None, False))
        if idx < 18:
            jobs3.append(("ai_social_hud", 1, "Rapidata/image-to-video-human-preference-seedance-1-pro", f, 1, g, False, rng_v3.randint(29, 35), True))

# 3) VBench-I2V (Runway Gen-4, Wan 2.2 I2V, Hunyuan-I2V, LTX-2 I2V, DynamiCrafter, Animate-Anything, ToMoviee-2.0)
# Prioritize human/dancer/influencer/music/anime prompts!
VB_REPO = "Vchitect/VBench-I2V_sampled_video"
for sub, tag, cap_n in [
    ("gen-4", "ai_i2v_runway_gen4", 45),
    ("Wan2.2-I2V-A14B (Qwen prompt optimized)", "ai_i2v_wan22", 40),
    ("HunyuanVideo-I2V", "ai_i2v_hunyuan", 35),
    ("LTX-2-I2V (wo prompt aug)", "ai_i2v_ltx2", 35),
    ("dynamicrafter-1024", "ai_i2v_dynamicrafter", 35),
    ("Animate-Anything", "ai_i2v_animate", 35),
    ("ToMoviee-2.0", "ai_i2v_tomoviee", 35),
]:
    fs = list_folder_mp4(VB_REPO, sub)
    # Deduplicate by prompt stem (strip trailing -0/-1/-2/-3/-4)
    by_prompt = {}
    for f in fs:
        ps = re.sub(r"-\d+$", "", Path(f).stem)
        if ps not in by_prompt: by_prompt[ps] = f
    social_p = [f for ps, f in by_prompt.items() if SOCIAL_KW.search(ps)]
    other_p = [f for ps, f in by_prompt.items() if not SOCIAL_KW.search(ps)]
    rng_v3.shuffle(social_p); rng_v3.shuffle(other_p)
    picked = (social_p[:int(cap_n * 0.75)] + other_p)[:cap_n]
    for idx, f in enumerate(picked):
        ps = re.sub(r"-\d+$", "", Path(f).stem)
        g = "vbi2v:" + ps[:48]
        jobs3.append((tag, 1, VB_REPO, f, 2, g, False, None, False))
        if idx < 10:
            jobs3.append(("ai_social_hud", 1, VB_REPO, f, 1, g, False, rng_v3.randint(29, 35), True))
print(f"Queued Rapidata-I2V + VBench-I2V | jobs so far: {len(jobs3)}")

# 4) DeepAction v1 (RunwayML, AnimateDiff AI animation/memes, CogVideoX-5B, VideoPoet, StableDiffusion + Real Pexels)
DA_REPO = "faridlab/deepaction_v1"
da_files = _api_v3.list_repo_files(DA_REPO, repo_type="dataset")
for sub, tag, lab, cap_n in [
    ("RunwayML/", "ai_runway_deepact", 1, 45),
    ("BDAnimateDiffLightning/", "ai_animatediff", 1, 45),
    ("CogVideoX5B/", "ai_cogvideox", 1, 40),
    ("VideoPoet/", "ai_videopoet", 1, 35),
    ("StableDiffusion/", "ai_sdvideo", 1, 35),
    ("Pexels/", "real_deepaction_pexels", 0, 80),
]:
    fs = sorted(f for f in da_files if f.startswith(sub) and f.endswith(".mp4"))
    rng_v3.shuffle(fs)
    for idx, f in enumerate(fs[:cap_n]):
        g = "da:" + Path(f).parts[-2] + "_" + Path(f).stem
        jobs3.append((tag, lab, DA_REPO, f, 2, g, False, None, False))
        if lab == 1 and idx < 10:
            jobs3.append(("ai_social_hud", 1, DA_REPO, f, 1, g, False, rng_v3.randint(29, 35), True))

# 5) MAVOS-DD: AI Talking-Head Avatars (HeyGen/Synthesia/D-ID style: echomimic, memo, sonic -> AI_Generated_Video),
#    Face Reenactment & FaceFusion/Roop (liveportrait, inswapper, roop, hififace -> Face_Deepfake),
#    and Matched Multilingual Real Talking Heads (english/mandarin/hindi/real -> Real)!
MV_REPO = "unibuc-cs/MAVOS-DD"
mavos_grp = lambda f: "mavos:" + Path(f).stem.split("_")[0] + "_" + Path(f).stem.split("_")[1] if "_" in Path(f).stem else "mavos:" + Path(f).stem
for method, tag, lab, per_lang, pface in [
    ("echomimic",    "ai_avatar_echomimic", 1, 20, False),
    ("memo",         "ai_avatar_memo",      1, 20, False),
    ("sonic",        "ai_avatar_sonic",     1, 20, False),
    ("liveportrait", "df_liveportrait",     2, 20, True),
    ("inswapper",    "df_inswapper_roop",   2, 16, True),
    ("roop",         "df_inswapper_roop",   2, 14, True),
    ("hififace",     "df_hififace",         2, 14, True),
    ("real",         "real_mavos_talking",  0, 42, True),
]:
    for lang in ["english", "mandarin", "hindi"]:
        try:
            fs = list_folder_mp4(MV_REPO, f"{lang}/{method}")
            rng_v3.shuffle(fs)
            for idx, f in enumerate(fs[:per_lang]):
                g = mavos_grp(f)
                jobs3.append((tag, lab, MV_REPO, f, 2, g, pface, None, False))
                if lab == 1 and idx < 5:
                    jobs3.append(("ai_social_hud", 1, MV_REPO, f, 1, g, False, rng_v3.randint(29, 35), True))
        except Exception as e:
            print(f"  skip {lang}/{method}: {e}")
print(f"Queued DeepAction + MAVOS-DD | jobs so far: {len(jobs3)}")

# 6) Kling T2V (34data/gen-videos-kling) + Wav2Lip Lip-Sync Deepfakes (34data/wav2lip data_002.zip)
t0 = time.time()
for repo, zname, dest, tag, lab, cap_n, pface, add_hud_n in [
    ("34data/wav2lip", "data_002.zip", "wav2lip", "df_wav2lip", 2, 100, True, 0),
    ("34data/gen-videos-kling", "data_001.zip", "kling", "ai_kling", 1, 110, False, 28),
]:
    try:
        zp = hf_hub_download(repo, zname, repo_type="dataset", local_dir=RAW3 / dest)
        outd = RAW3 / dest / "ext"; outd.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zp) as zf:
            mp4s = [m for m in zf.namelist() if m.lower().endswith(".mp4") and not m.startswith("__MACOSX")]
            rng_v3.shuffle(mp4s)
            for idx, m in enumerate(mp4s[:cap_n]):
                dst = outd / f"{idx:04d}_{Path(m).name}"
                if not dst.exists():
                    dst.write_bytes(zf.read(m))
                g = f"{dest}:" + Path(m).stem
                jobs3.append((tag, lab, None, str(dst), 2, g, pface, None, False))
                if idx < add_hud_n:
                    jobs3.append(("ai_social_hud", lab, None, str(dst), 1, g, False, rng_v3.randint(29, 35), True))
        print(f"Extracted {dest} archive ({min(cap_n, len(mp4s))} mp4s) in {time.time()-t0:.0f}s")
    except Exception as e:
        print(f"Archive {repo} warning: {e}")

print(f"\nTotal Stage 1 v3 download/extract jobs: {len(jobs3)}")

def run_job3(job):
    tag, lab, repo, f, n_clips, grp, pface, crf, add_hud = job
    try:
        path = hf_hub_download(repo, f, repo_type="dataset", local_dir=RAW3) if repo else f
        if crf is not None:
            path = reencode_h264_3(path, crf)
            if path is None: return []
        clips = extract_clips3(path, n_clips, prefer_face=pface)
        if add_hud and clips:
            rr = np.random.default_rng(zlib.crc32(f"{grp}:{tag}".encode()) & 0xFFFFFFFF)
            clips = [apply_social_hud(c, rr, heavy_compress=True) for c in clips]
        return [(c, lab, tag, grp) for c in clips]
    except Exception:
        return []

t0 = time.time()
recs3 = []
with ThreadPoolExecutor(max_workers=10) as ex:
    for i, res in enumerate(ex.map(run_job3, jobs3)):
        recs3.extend(res)
        if (i + 1) % 250 == 0:
            print(f"  {i+1}/{len(jobs3)} jobs -> {len(recs3)} clips ({time.time()-t0:.0f}s)", flush=True)
print(f"New Stage 1 v3 clips extracted: {len(recs3)} in {time.time()-t0:.0f}s")

# ---------------- 7) Merge with stage1_video_clips_v2.npz + Add Beauty/AR-Filtered Real & TikTok Real ScreenRecs! ----------------
base_v2 = np.load(DATA_DIR / "stage1_video_clips_v2.npz")
merged = {n: {"X": list(base_v2[f"X_{n}"]), "y": base_v2[f"y_{n}"].tolist(), "tag": base_v2[f"tags_{n}"].tolist()}
          for n in ["train", "val", "test"]}
for c, lab, tag, grp in recs3:
    sp = split_of(grp)
    merged[sp]["X"].append(c); merged[sp]["y"].append(lab); merged[sp]["tag"].append(tag)

# Create dedicated leak-free Beauty/AR-Filtered Real & Real TikTok ScreenRec cohorts INSIDE each existing split!
BEAUTY_ELIG = {"real_videocall_asian", "real_videocall_selfie", "real_videocall_webcam", "real_ph_social",
               "real_talking_head", "real_youtube", "real_celeb", "real_mavos_talking", "real_ff_orig", "real_dfd"}
SCREENREC_ELIG = BEAUTY_ELIG | {"real_motovlog", "real_ucf101", "real_pexels", "real_deepaction_pexels"}

for si, sp in enumerate(["train", "val", "test"]):
    rr = np.random.default_rng(SEED + 500 + si)
    Xs, ys, ts = merged[sp]["X"], merged[sp]["y"], merged[sp]["tag"]
    n_orig = len(ys)
    elig_b = [i for i in range(n_orig) if ys[i] == 0 and ts[i] in BEAUTY_ELIG]
    elig_s = [i for i in range(n_orig) if ys[i] == 0 and ts[i] in SCREENREC_ELIG]
    n_b = min(len(elig_b), 480 if sp == "train" else (75 if sp == "val" else 90))
    n_s = min(len(elig_s), 440 if sp == "train" else (70 if sp == "val" else 85))
    for i in rr.choice(elig_b, n_b, replace=False):
        Xs.append(apply_beauty_ar_filter(Xs[int(i)], rr)); ys.append(0); ts.append("real_beauty_filtered")
    for i in rr.choice(elig_s, n_s, replace=False):
        clip_in = apply_beauty_ar_filter(Xs[int(i)], rr) if rr.random() < 0.35 else Xs[int(i)]
        Xs.append(apply_social_hud(clip_in, rr, heavy_compress=True)); ys.append(0); ts.append("real_tiktok_screenrec")
    print(f"Added {sp}: +{n_b} real_beauty_filtered, +{n_s} real_tiktok_screenrec")

save_v3 = {}
for n in ["train", "val", "test"]:
    save_v3[f"X_{n}"] = np.stack(merged[n]["X"]).astype(np.uint8)
    save_v3[f"y_{n}"] = np.array(merged[n]["y"], dtype=np.int64)
    save_v3[f"tags_{n}"] = np.array(merged[n]["tag"])
np.savez(DATA_DIR / "stage1_video_clips_v3.npz", **save_v3)
del merged, recs3

print("\n=== Stage 1 v3 Expanded Dataset (stage1_video_clips_v3.npz) ===")
for n in ["train", "val", "test"]:
    print(f"  {n:5s}: {len(save_v3[f'y_{n}']):5d} | [Real, AI, DF] = {np.bincount(save_v3[f'y_{n}'], minlength=3).tolist()}")
all_tags = sorted(set(np.concatenate([save_v3[f"tags_{n}"] for n in ["train", "val", "test"]]).tolist()))
for t in all_tags:
    c = [int((save_v3[f"tags_{n}"] == t).sum()) for n in ["train", "val", "test"]]
    print(f"  {t:32s}: tot={sum(c):4d}  tr={c[0]:4d}  va={c[1]:3d}  te={c[2]:3d}")
