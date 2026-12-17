"""
Select the sharpest, non-redundant frames from a dense extraction.

Given a directory of candidate frames (e.g. ffmpeg fps=3 dump), this:
  1. scores every frame by Laplacian-variance sharpness (focus measure),
  2. drops frames below an absolute blur floor,
  3. walks the timeline in short windows and keeps the single sharpest frame
     per window, so coverage stays even but motion-blurred frames are dropped,
  4. copies the survivors into the output dir with sequential names.

Local only; images never leave the machine. No capture content is uploaded.

Usage:
  python viewer/tools/select-sharp-frames.py <in_dir> <out_dir> \
      [--window N] [--min-sharp F] [--max-frames M]

  --window     candidate frames per keep-window (default 3 => ~1 kept/sec at fps=3)
  --min-sharp  absolute Laplacian-variance floor; 0 = auto (15th percentile)
  --max-frames hard cap on survivors (keeps the globally sharpest); 0 = no cap
"""
import sys, os, glob, shutil, argparse
import cv2
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("in_dir")
ap.add_argument("out_dir")
ap.add_argument("--window", type=int, default=3)
ap.add_argument("--min-sharp", type=float, default=0.0)
ap.add_argument("--max-frames", type=int, default=0)
a = ap.parse_args()

paths = sorted(glob.glob(os.path.join(a.in_dir, "*.jpg")))
if not paths:
    sys.exit(f"no frames in {a.in_dir}")
print(f"scoring {len(paths)} candidate frames...")


def sharpness(p):
    # Score on a downscaled grayscale copy: fast, and focus measure is scale-stable enough.
    img = cv2.imread(p, cv2.IMREAD_GRAYSCALE)
    if img is None:
        return 0.0
    h, w = img.shape
    if w > 1280:
        img = cv2.resize(img, (1280, int(h * 1280 / w)), interpolation=cv2.INTER_AREA)
    return float(cv2.Laplacian(img, cv2.CV_64F).var())


scores = []
for i, p in enumerate(paths):
    scores.append((p, sharpness(p)))
    if (i + 1) % 200 == 0:
        print(f"  {i+1}/{len(paths)}")

vals = np.array([s for _, s in scores])
floor = a.min_sharp if a.min_sharp > 0 else float(np.percentile(vals, 15))
print(f"sharpness: min={vals.min():.0f} median={np.median(vals):.0f} "
      f"max={vals.max():.0f}  blur-floor={floor:.0f}")

# Keep the sharpest frame in each sliding window of `window` candidates.
kept = []
for i in range(0, len(scores), a.window):
    chunk = scores[i:i + a.window]
    p, v = max(chunk, key=lambda x: x[1])
    if v >= floor:
        kept.append((p, v))

# Optional global cap: keep the sharpest survivors, then restore time order.
if a.max_frames and len(kept) > a.max_frames:
    kept = sorted(sorted(kept, key=lambda x: -x[1])[:a.max_frames],
                  key=lambda x: x[0])

os.makedirs(a.out_dir, exist_ok=True)
for f in glob.glob(os.path.join(a.out_dir, "*.jpg")):
    os.remove(f)
for n, (p, v) in enumerate(kept, 1):
    shutil.copy2(p, os.path.join(a.out_dir, f"frame_{n:04d}.jpg"))

print(f"kept {len(kept)}/{len(paths)} frames -> {a.out_dir}")
