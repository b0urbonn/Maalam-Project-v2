# Cell 3c (Stage 1 v3.1 Delta): Add UN-GATED AI Avatars (EchoMimic, MEMO EN+Asian),
# AI Music Videos/Influencers (OmniHuman-2), Luma Dream Machine, LivePortrait (EN+Asian),
# Roop Face-Swap, and Matched Real Talking Heads (CelebV-HQ) + extra TikTok ScreenRecs
import os, re, zlib, time, random, shutil, zipfile, subprocess
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np
from huggingface_hub import HfApi, hf_hub_download

IMG, T = 192, 4
RAW3B = DATA_DIR / "raw_v3b"
RAW3B.mkdir(parents=True, exist_ok=True)
rng_3b = random.Random(SEED + 314)
_api_3b = HfApi()

# Load helper functions from cell_s1_v3_expand.py (apply_social_hud, apply_beauty_ar_filter, extract_clips3, reencode_h264_3, split_of)
# Define cleanly standalone so this script works both inline and standalone!
_FACE_CAS_3B = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")

def split_of(gid):
    r = (zlib.crc32(str(gid).encode()) & 0xFFFFFFFF) % 100
    return "train" if r < 80 else ("val" if r < 90 else "test")

def _jpeg3b(fr, q):
    ok, b = cv2.imencode(".jpg", fr[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, int(q)])
    return cv2.imdecode(b, cv2.IMREAD_COLOR)[..., ::-1]

def center_sq_3b(fr):
    h, w = fr.shape[:2]; s = min(h, w); y0, x0 = (h - s) // 2, (w - s) // 2
    return cv2.resize(fr[y0:y0 + s, x0:x0 + s], (IMG, IMG), interpolation=cv2.INTER_AREA)

def face_crop_3b(frames):
    h, w = frames[0].shape[:2]
    gray = cv2.cvtColor(frames[len(frames) // 2], cv2.COLOR_RGB2GRAY)
    faces = _FACE_CAS_3B.detectMultiScale(gray, 1.15, 4, minSize=(28, 28))
    if len(faces) == 0:
        return [center_sq_3b(f) for f in frames]
    x, y, fw, fh = max(faces, key=lambda b: b[2] * b[3])
    s = int(min(h, w, max(fw, fh) * 1.55))
    cx, cy = x + fw // 2, y + fh // 2
    x0 = int(np.clip(cx - s // 2, 0, max(0, w - s)))
    y0 = int(np.clip(cy - s // 2, 0, max(0, h - s)))
    return [cv2.resize(f[y0:y0 + s, x0:x0 + s], (IMG, IMG), interpolation=cv2.INTER_AREA) for f in frames]

def extract_clips3b(path, n_clips=2, prefer_face=False):
    cap = cv2.VideoCapture(str(path))
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    if not cap.isOpened() or n < T:
        cap.release(); return []
    step = max(1, int(round(fps / 8.0)))
    span = step * (T - 1) + 1
    if n < span:
        step = max(1, (n - 1) // (T - 1)); span = step * (T - 1) + 1
    max_s = max(0, n - span)
    starts = [int(max_s * (i + 0.5) / n_clips) for i in range(n_clips)] if max_s > 0 else [0]
    clips = []
    for s in starts:
        frs = []
        for k in range(T):
            cap.set(cv2.CAP_PROP_POS_FRAMES, min(n - 1, s + k * step))
            ok, bgr = cap.read()
            if not ok: break
            frs.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        if len(frs) == T:
            frs = face_crop_3b(frs) if prefer_face else [center_sq_3b(f) for f in frs]
            clips.append(np.stack(frs).astype(np.uint8))
    cap.release()
    return clips

def reencode_h264_3b(src, crf=32):
    dst = RAW3B / "reenc" / f"c{crf}_{zlib.crc32(str(src).encode()) & 0xFFFFFFFF:08x}.mp4"
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_size > 2048:
        return str(dst)
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-t", "5",
           "-vf", "scale='min(480,iw)':-2", "-c:v", "libx264", "-preset", "ultrafast",
           "-crf", str(crf), "-an", str(dst)]
    res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return str(dst) if (res.returncode == 0 and dst.exists() and dst.stat().st_size > 2048) else None

def apply_social_hud(clip, r, heavy_compress=True):
    style = int(r.integers(0, 3))
    likes = f"{r.integers(1, 999)}.{r.integers(0, 9)}K"
    comms = f"{r.integers(10, 999)}"
    handle = r.choice(["@pinoy.daily", "@aitana.style", "@manila.vibes", "@tiktokph_hits",
                       "@viral.clips26", "@trending.ph", "@dance.ai.ph", "@cebu.vlogs",
                       "@reels.daily", "@shorts.ph", "@beauty.glow", "@kpop.ai.edit"])
    cap_txt = r.choice(["wait til the end!! #fyp", "AI version grabe #viral",
                        "GRWM today #tiktokph", "look at this edit #reels",
                        "part 2 coming soon #shorts", "POV: traffic sa EDSA #ph",
                        "new dance challenge! #fyp", "link in bio guys!! #trending"])
    prog = float(r.uniform(0.15, 0.85))
    q = int(r.integers(32, 56)) if heavy_compress else int(r.integers(58, 86))
    ds = int(IMG * r.uniform(0.64, 0.86)) if heavy_compress else IMG
    out = []
    for t_i, fr in enumerate(clip):
        im = fr.copy()
        if ds < IMG:
            im = cv2.resize(cv2.resize(im, (ds, ds), interpolation=cv2.INTER_AREA), (IMG, IMG), interpolation=cv2.INTER_LINEAR)
        ov = im.copy()
        cv2.rectangle(ov, (0, 0), (IMG, 20), (0, 0, 0), -1)
        cv2.rectangle(ov, (0, IMG - 38), (IMG, IMG), (0, 0, 0), -1)
        im = cv2.addWeighted(ov, 0.40, im, 0.60, 0)
        top_txt = "Following | For You" if style == 0 else ("Reels" if style == 1 else "Shorts")
        cv2.putText(im, top_txt, (44 if style == 0 else 8, 13), cv2.FONT_HERSHEY_SIMPLEX, 0.34, (245, 245, 245), 1, cv2.LINE_AA)
        cv2.putText(im, "9:41", (5, 11), cv2.FONT_HERSHEY_SIMPLEX, 0.27, (220, 220, 220), 1, cv2.LINE_AA)
        rx = IMG - 15
        cv2.circle(im, (rx, 86), 8, (235, 235, 235), -1)
        cv2.circle(im, (rx, 86), 8, (255, 50, 90), 1)
        for cy, col, lbl in [(108, (255, 70, 95), likes), (130, (245, 245, 245), comms), (150, (245, 245, 245), "Share")]:
            cv2.circle(im, (rx, cy), 6, col, -1)
            cv2.putText(im, lbl[:5], (rx - 12, cy + 12), cv2.FONT_HERSHEY_SIMPLEX, 0.23, (250, 250, 250), 1, cv2.LINE_AA)
        cv2.circle(im, (rx, 174), 7, (40, 40, 40), -1)
        cv2.circle(im, (rx, 174), 3, (220, 220, 220), -1)
        cv2.putText(im, handle, (6, IMG - 27), cv2.FONT_HERSHEY_SIMPLEX, 0.33, (255, 255, 255), 1, cv2.LINE_AA)
        cv2.putText(im, cap_txt[:28], (6, IMG - 15), cv2.FONT_HERSHEY_SIMPLEX, 0.27, (230, 230, 230), 1, cv2.LINE_AA)
        cv2.putText(im, "Original Sound - Trending", (6, IMG - 5), cv2.FONT_HERSHEY_SIMPLEX, 0.23, (205, 205, 205), 1, cv2.LINE_AA)
        px = int(IMG * min(0.98, prog + t_i * 0.015))
        cv2.line(im, (0, IMG - 1), (IMG, IMG - 1), (110, 110, 110), 2)
        cv2.line(im, (0, IMG - 1), (px, IMG - 1), (255, 255, 255) if style != 2 else (255, 30, 30), 2)
        out.append(_jpeg3b(im, q))
    return np.stack(out).astype(np.uint8)

def apply_beauty_ar_filter(clip, r):
    mode = int(r.integers(0, 5))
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
    yy, xx = np.mgrid[0:IMG, 0:IMG]
    vig = np.clip(1.0 - 0.45 * (((xx - IMG / 2) / (IMG * 0.68)) ** 2 + ((yy - IMG / 2) / (IMG * 0.68)) ** 2), 0.55, 1.0)[..., None].astype(np.float32)
    pts = [(int(r.integers(14, IMG - 14)), int(r.integers(14, IMG - 14)), int(r.integers(4, 10))) for _ in range(int(r.integers(4, 9)))]
    ar_txt = r.choice(["REC 00:12", "FILTER: PARIS", "GLOW+", "2026.12", "CUTE", "VIBE"])
    q = int(r.integers(45, 88))
    out = []
    for fr in clip:
        sm = cv2.bilateralFilter(fr, bil_d, bil_sig, bil_sig)
        blur = cv2.GaussianBlur(sm, (0, 0), 3.0)
        f = cv2.addWeighted(sm, 1.0 - glow_w, blur, glow_w, 0).astype(np.float32)
        m = f.mean(-1, keepdims=True)
        f = m + (f - m) * sat
        f[..., 0] *= r_gain; f[..., 1] *= g_gain; f[..., 2] *= b_gain
        f = f + bright
        if add_vignette: f *= vig
        im = np.clip(f, 0, 255).astype(np.uint8)
        if add_ar:
            for px, py, sz in pts:
                cv2.line(im, (px - sz, py), (px + sz, py), (255, 250, 210), 1, cv2.LINE_AA)
                cv2.line(im, (px, py - sz), (px, py + sz), (255, 250, 210), 1, cv2.LINE_AA)
                cv2.circle(im, (px, py), max(1, sz // 3), (255, 220, 240), -1)
            if r.random() < 0.5:
                cv2.rectangle(im, (5, 5), (IMG - 6, IMG - 6), (255, 255, 255), 1)
                cv2.putText(im, ar_txt, (10, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.34, (255, 240, 180), 1, cv2.LINE_AA)
        out.append(_jpeg3b(im, q))
    return np.stack(out).astype(np.uint8)

# Load existing stage1_video_clips_v3.npz
cur_v3 = np.load(DATA_DIR / "stage1_video_clips_v3.npz")
existing_tags = set(np.concatenate([cur_v3[f"tags_{n}"] for n in ["train", "val", "test"]]).tolist())
if "ai_avatar_echomimic" in existing_tags and "df_liveportrait" in existing_tags:
    print("Stage 1 v3.1 avatar/LivePortrait/Luma patch already merged into stage1_video_clips_v3.npz!")
else:
    jobs3b = []   # (tag, lab, repo, f, n_clips, grp, pface, crf, add_hud)

    # A) UN-GATED 34data archives: AI Avatars (EchoMimic, MEMO EN+Asian), Luma T2V, LivePortrait (EN+Asian), Roop Face-Swap
    ZIP_SPECS = [
        ("34data/v15-human-vid-mavos-dd-english_echomimic", "data_001.zip", "echo_en", "ai_avatar_echomimic", 1, 90, False, 20),
        ("34data/v15-human-vid-mavos-dd-english_memo",      "data_001.zip", "memo_en", "ai_avatar_memo",      1, 70, False, 15),
        ("34data/MAVOS-DD-mandarin_memo",                   "data_001.zip", "memo_zh", "ai_avatar_memo",      1, 55, False, 12),
        ("34data/videogen-rewardbench-luma", "v22-fake-videogen-rewardbench-luma_001.zip", "luma", "ai_luma", 1, 80, False, 16),
        ("34data/v15-human-vid-mavos-dd-english_liveportrait", "data_001.zip", "lp_en", "df_liveportrait",    2, 75, True,  0),
        ("34data/MAVOS-DD-mandarin_liveportrait",              "data_001.zip", "lp_zh", "df_liveportrait",    2, 50, True,  0),
        ("34data/MAVOS-DD-romanian_roop",                      "data_001.zip", "roop",  "df_roop_swap",       2, 75, True,  0),
    ]
    for repo, zname, dest, tag, lab, cap_n, pface, add_hud_n in ZIP_SPECS:
        t0 = time.time()
        try:
            zp = hf_hub_download(repo, zname, repo_type="dataset", local_dir=RAW3B / dest)
            outd = RAW3B / dest / "ext"; outd.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(zp) as zf:
                mp4s = [m for m in zf.namelist() if m.lower().endswith(".mp4") and not m.startswith("__MACOSX")]
                rng_3b.shuffle(mp4s)
                for idx, m in enumerate(mp4s[:cap_n]):
                    dst = outd / f"{idx:04d}_{Path(m).name}"
                    if not dst.exists():
                        dst.write_bytes(zf.read(m))
                    stem = Path(m).stem
                    # Group by source speaker/video prefix so train/val/test never leaks!
                    parts = stem.split("_")
                    g = f"{dest}:" + ("_".join(parts[:2]) if len(parts) >= 2 else stem)
                    jobs3b.append((tag, lab, None, str(dst), 2, g, pface, None, False))
                    if idx < add_hud_n:
                        jobs3b.append(("ai_social_hud", lab, None, str(dst), 1, g, False, rng_3b.randint(29, 35), True))
            # Remove large zip immediately after extracting sampled mp4s to keep disk lean
            try: Path(zp).unlink(missing_ok=True)
            except Exception: pass
            print(f"Extracted {dest:8s} ({tag:20s}): {min(cap_n, len(mp4s)):3d} mp4s in {time.time()-t0:.1f}s", flush=True)
        except Exception as e:
            print(f"WARN {repo}: {e}", flush=True)

    # B) OmniHuman-2 AI Music Videos / Virtual Influencers (36 MP4s)
    try:
        omni_fs = sorted(x.path for x in _api_3b.list_repo_tree("AgenticFilmLab/omnihuman-2-music-video-lab-record", path_in_repo="assets", repo_type="dataset") if x.path.endswith(".mp4"))
        for idx, f in enumerate(omni_fs):
            g = "omni2:" + Path(f).stem[:24]
            jobs3b.append(("ai_music_omnihuman", 1, "AgenticFilmLab/omnihuman-2-music-video-lab-record", f, 2, g, False, None, False))
            if idx < 16:
                jobs3b.append(("ai_social_hud", 1, "AgenticFilmLab/omnihuman-2-music-video-lab-record", f, 1, g, False, rng_3b.randint(29, 35), True))
        print(f"Queued ai_music_omnihuman: {len(omni_fs)} mp4s", flush=True)
    except Exception as e:
        print(f"WARN omnihuman: {e}", flush=True)

    # C) Matched Real Talking Heads (CelebV-HQ head_talk) — protects against false positives on talking-head vlogs & avatars!
    try:
        th_fs = sorted(x.path for x in _api_3b.list_repo_tree("saeed-5959/celebv_hq_head_talking", path_in_repo="head_talk", repo_type="dataset") if x.path.endswith(".mp4"))
        rng_3b.shuffle(th_fs)
        seen_yt = set()
        picked_th = []
        for f in th_fs:
            yt_id = Path(f).stem.rsplit("_", 1)[0]
            if yt_id not in seen_yt:
                seen_yt.add(yt_id); picked_th.append((f, yt_id))
            if len(picked_th) >= 145: break
        for f, yt_id in picked_th:
            jobs3b.append(("real_celebv_talking", 0, "saeed-5959/celebv_hq_head_talking", f, 2, f"celebv:{yt_id}", True, None, False))
        print(f"Queued real_celebv_talking: {len(picked_th)} unique real speakers", flush=True)
    except Exception as e:
        print(f"WARN celebv_talking: {e}", flush=True)

    def run_job3b(job):
        tag, lab, repo, f, n_clips, grp, pface, crf, add_hud = job
        try:
            path = hf_hub_download(repo, f, repo_type="dataset", local_dir=RAW3B) if repo else f
            if crf is not None:
                path = reencode_h264_3b(path, crf)
                if path is None: return []
            clips = extract_clips3b(path, n_clips, prefer_face=pface)
            if add_hud and clips:
                rr = np.random.default_rng(zlib.crc32(f"{grp}:{tag}".encode()) & 0xFFFFFFFF)
                clips = [apply_social_hud(c, rr, heavy_compress=True) for c in clips]
            return [(c, lab, tag, grp) for c in clips]
        except Exception:
            return []

    t0 = time.time()
    recs3b = []
    with ThreadPoolExecutor(max_workers=10) as ex:
        for i, res in enumerate(ex.map(run_job3b, jobs3b)):
            recs3b.extend(res)
            if (i + 1) % 150 == 0:
                print(f"  {i+1}/{len(jobs3b)} jobs -> {len(recs3b)} clips ({time.time()-t0:.0f}s)", flush=True)
    print(f"Stage 1 v3.1 delta clips extracted: {len(recs3b)} in {time.time()-t0:.0f}s", flush=True)

    merged = {n: {"X": list(cur_v3[f"X_{n}"]), "y": cur_v3[f"y_{n}"].tolist(), "tag": cur_v3[f"tags_{n}"].tolist()}
              for n in ["train", "val", "test"]}
    for c, lab, tag, grp in recs3b:
        sp = split_of(grp)
        merged[sp]["X"].append(c); merged[sp]["y"].append(lab); merged[sp]["tag"].append(tag)

    # Also add extra leak-free Real Beauty/AR & Real TikTok ScreenRecs from the new Real talking heads!
    for si, sp in enumerate(["train", "val", "test"]):
        rr = np.random.default_rng(SEED + 900 + si)
        Xs, ys, ts = merged[sp]["X"], merged[sp]["y"], merged[sp]["tag"]
        elig_new = [i for i in range(len(ys)) if ts[i] == "real_celebv_talking"]
        elig_all = [i for i in range(len(ys)) if ys[i] == 0 and ts[i] not in ("real_beauty_filtered", "real_tiktok_screenrec")]
        nb = min(len(elig_new), 70 if sp == "train" else (12 if sp == "val" else 14))
        ns = min(len(elig_all), 110 if sp == "train" else (18 if sp == "val" else 20))
        if nb > 0:
            for i in rr.choice(elig_new, nb, replace=False):
                Xs.append(apply_beauty_ar_filter(Xs[int(i)], rr)); ys.append(0); ts.append("real_beauty_filtered")
        if ns > 0:
            for i in rr.choice(elig_all, ns, replace=False):
                clip_in = apply_beauty_ar_filter(Xs[int(i)], rr) if rr.random() < 0.35 else Xs[int(i)]
                Xs.append(apply_social_hud(clip_in, rr, heavy_compress=True)); ys.append(0); ts.append("real_tiktok_screenrec")
        print(f"Added extra {sp}: +{nb} real_beauty_filtered, +{ns} real_tiktok_screenrec")

    save_v3 = {}
    for n in ["train", "val", "test"]:
        save_v3[f"X_{n}"] = np.stack(merged[n]["X"]).astype(np.uint8)
        save_v3[f"y_{n}"] = np.array(merged[n]["y"], dtype=np.int64)
        save_v3[f"tags_{n}"] = np.array(merged[n]["tag"])
    np.savez(DATA_DIR / "stage1_video_clips_v3.npz", **save_v3)
    del merged, recs3b
    # Clean raw_v3b mp4 cache to save space
    shutil.rmtree(RAW3B, ignore_errors=True)

    print("\n=== Updated Stage 1 v3.1 Dataset (stage1_video_clips_v3.npz) ===")
    for n in ["train", "val", "test"]:
        print(f"  {n:5s}: {len(save_v3[f'y_{n}']):5d} | [Real, AI, DF] = {np.bincount(save_v3[f'y_{n}'], minlength=3).tolist()}")
    for t in ["ai_avatar_echomimic", "ai_avatar_memo", "ai_music_omnihuman", "ai_luma", "ai_social_hud",
              "df_liveportrait", "df_roop_swap", "df_wav2lip", "real_celebv_talking", "real_beauty_filtered", "real_tiktok_screenrec"]:
        c = [int((save_v3[f"tags_{n}"] == t).sum()) for n in ["train", "val", "test"]]
        print(f"  {t:28s}: tot={sum(c):4d}  tr={c[0]:4d}  va={c[1]:3d}  te={c[2]:3d}")
