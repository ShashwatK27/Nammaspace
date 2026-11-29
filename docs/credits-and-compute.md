# Credits, Licenses & Compute Cost — NammaSpace

This document satisfies two Round 2 / submission requirements:

1. **General Rule #4** — "Teams may build on open-source libraries and third-party
   tools, provided they comply with the relevant licences and **credit them in the
   technical abstract**." Every third-party component we rely on is listed below with
   its licence and how we use it.
2. **Compute-cost transparency** — what hardware the pipeline needs, what each stage
   costs, and the two ways to run it (local consumer GPU vs. free cloud GPU), so a judge
   can reproduce it without proprietary infrastructure.

Repository: https://github.com/ShashwatK27/Nammaspace

---

## 1. Third-party open-source credits

All components are used unmodified under their own licences. None are vendored into the
repo except via package managers; external tools (COLMAP, ffmpeg, Brush) are installed
separately and invoked over the command line.

### Reconstruction & Structure-from-Motion
| Component | Version | Licence | Use in NammaSpace |
|---|---|---|---|
| **COLMAP** | 4.2.0 (CUDA) | BSD (new/3-clause) | Structure-from-Motion: feature extraction, matching (sequential + vocab-tree loop closure), incremental mapping → camera poses + sparse point cloud |
| **ffmpeg** | system | LGPL/GPL 2.1+ | Extract sharp frames from the smartphone video at a fixed sample rate |
| **Brush** | prebuilt (2025-09) | Apache 2.0 | 3D Gaussian-Splatting trainer (WebGPU; no CUDA compile). Trains the splat and exports `scene.ply` |
| *(alt)* **Nerfstudio / splatfacto** | — | Apache 2.0 | Alternative CUDA trainer used on the Kaggle path |
| *(alt)* **gsplat** | — | Apache 2.0 | CUDA rasteriser backing the Nerfstudio path |

### Web viewer (zero-install, browser)
| Component | Version | Licence | Use in NammaSpace |
|---|---|---|---|
| **@mkkellogg/gaussian-splats-3d** | ^0.4.7 | MIT | In-browser 3DGS renderer + `.ksplat` compression (via `viewer/convert-ksplat.mjs`) |
| **three.js** | ^0.169.0 | MIT | WebGL scene graph, camera, first-person (WASD + mouse) controls |
| **Vite** | ^5.4.0 | MIT | Dev server + production bundler for the viewer |
| **Playwright** | ^1.63.0 | Apache 2.0 | Headless browser automation for walkthrough screenshots / smoke tests |
| *(convert)* **@playcanvas/splat-transform** | npx | MIT | Optional PLY → SOG/SPZ/KSplat compression |

### Pipeline glue
The orchestration (`scripts/reconstruct.py`, `reconstruction/pipeline/*.py`,
`build_scene.py`, `colmap_io.py`) is **our own original code**, pure Python standard
library — no third-party runtime dependency to build a scene bundle from a COLMAP model.

### Capture SOP references (methodology, not code)
- PlayCanvas — *Taking Photos for Gaussian Splatting* (organizer-shared).
- Magnopus — *Lessons in Gaussian Splats from the Allee Willis House* (organizer-shared).

Both are cited in `docs/capture-sop.md §9`; our SOP's rules are independently confirmed by
our own measured results (`docs/capture-sop.md §8`).

---

## 2. Compute cost & reproducibility

### 2.1 Reference hardware (what we actually ran on)
| Part | Spec |
|---|---|
| GPU | **NVIDIA GeForce RTX 2050, 4 GB VRAM** |
| CPU | AMD Ryzen 5 7535HS (6c/12t) |
| RAM | 15.3 GB |
| OS | Windows 11 |

This is a **mid-range consumer laptop**, deliberately — the whole point of the SOP is that
a non-technical user with ordinary hardware can reproduce the twin. The 4 GB VRAM ceiling
drives several of our config choices (below).

### 2.2 Where the GPU is (and isn't) used
A common confusion is "why is CPU busy and the GPU idle?" during a run. By stage:

| Stage | Device | Notes |
|---|---|---|
| Frame extraction (ffmpeg) | CPU | I/O + decode bound |
| COLMAP feature extraction (SIFT) | **GPU** when `--SiftExtraction.use_gpu 1` (CUDA build); **CPU** on a headless box with no display/GPU (e.g. Kaggle without the right flags) |
| COLMAP matching | **GPU** (`--FeatureMatching.use_gpu 1`) | Sequential / vocab-tree / exhaustive |
| COLMAP mapper (incremental SfM + bundle adjustment) | **CPU** | Bundle adjustment is a CPU/Ceres solver — this is the stage that looks "CPU-only," and it is the **memory-heavy** step (global BA on a few-hundred-image model is the main RAM spike) |
| Splat training (Brush) | **GPU (WebGPU)** | Does not need a CUDA compile; runs on the RTX 2050 |
| `.ksplat` compression | CPU/Node | One-off |

So during the long COLMAP mapping phase, **high CPU + low GPU is expected and correct** —
bundle adjustment runs on CPU. The GPU does its work in the SIFT and matching phases.

### 2.3 4 GB-VRAM-safe settings (required on this hardware)
- **Brush training:** cap resolution (`max_resolution ≈ 1600`) and splat count
  (`max_splats ≈ 2M`) so the model fits in 4 GB. Larger scenes are subsampled.
- **COLMAP mapper:** cap bundle-adjustment threads (`--Mapper.num_threads 4`) and
  iterations (`--Mapper.ba_global_max_num_iterations 30`) to keep the **system-RAM** peak
  down — on a 15 GB machine the global BA over a multi-room model can otherwise exhaust
  memory and be killed.

### 2.4 Two ways to run (cost)
| Path | Cost | When |
|---|---|---|
| **Local** (this laptop) | **₹0 / $0** — own hardware, electricity only | Default; full pipeline runs offline |
| **Kaggle** (free tier) | **₹0 / $0** — free T4 GPU, ~30 h/week quota | Fallback / heavier scenes; notebook at `reconstruction/kaggle/` (CUDA trainer + headless COLMAP) |

**No paid cloud, no proprietary SaaS, no per-reconstruction fee.** The entire pipeline runs
on either a consumer laptop or Kaggle's free GPU — which is the scalability claim Round 3
will test.

### 2.5 Approximate wall-clock (multi-room, ~447 frames @ 4K, this hardware)
| Stage | Time |
|---|---|
| Frame extraction | ~1–2 min |
| COLMAP feature extraction (GPU) | ~3–5 min |
| COLMAP matching — vocab-tree loop closure | ~10–15 min |
| COLMAP matching — **exhaustive** (when loop closure fragments) | ~46 min |
| COLMAP mapper (capped) | ~20–40 min |
| Brush training | overnight (quality-dependent) |
| `.ksplat` convert | ~1 min |

Exhaustive matching is the expensive outlier; we only use it when sequential/vocab-tree
matching leaves the walk in disconnected fragments (see `docs/capture-sop.md §8`).
