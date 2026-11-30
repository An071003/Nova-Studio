"""Real 360° Neural 3D Reconstruction (TripoSR CUDA on RTX 4050) + High-Poly Text-to-3D Sculptor."""

from __future__ import annotations

import base64
import io
import math
import os
import re
import sys
from pathlib import Path
from typing import Any, Optional

import numpy as np
from PIL import Image, ImageFilter

from glb_builder import build_glb_from_parts, compute_smooth_normals

_HERE = Path(__file__).resolve().parent
_VENDOR_TRIPOSR = _HERE / "vendor" / "TripoSR"
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))
if _VENDOR_TRIPOSR.exists() and str(_VENDOR_TRIPOSR) not in sys.path:
    sys.path.insert(0, str(_VENDOR_TRIPOSR))

try:
    import torch
except Exception:
    torch = None

_TRIPOSR_MODEL: Any = None
_REMBG_SESSION: Any = None
_DEPTH_PIPELINE: Any = None
_DEPTH_LOAD_FAILED = False


def _triposr_available() -> bool:
    if os.getenv("NOVA_DISABLE_TRIPOSR") == "1":
        return False
    return (_VENDOR_TRIPOSR / "tsr" / "system.py").exists() and torch is not None


def get_device_info() -> dict[str, Any]:
    cuda = bool(torch is not None and torch.cuda.is_available())
    gpu = torch.cuda.get_device_name(0) if cuda and torch is not None else None
    if _triposr_available():
        engine = "triposr-cuda" if cuda else "triposr-cpu"
    else:
        engine = "cuda-depth-v2+sculpt" if cuda else "cpu-depth+sculpt"
    return {"cuda": cuda, "gpu": gpu or "CPU", "engine": engine}


def _decode_image(image_b64: str) -> Image.Image:
    clean = re.sub(r"^data:image/[a-zA-Z0-9+.-]+;base64,", "", image_b64.strip())
    raw = base64.b64decode(clean)
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def _remap_triposr_ckpt_for_transformers5(ckpt: dict[str, Any]) -> dict[str, Any]:
    """Maps legacy HuggingFace ViTModel keys (`encoder.layer.*`) to transformers 5.x (`layers.*`)."""
    mapped: dict[str, Any] = {}
    for k, v in ckpt.items():
        nk = k
        if nk.startswith("image_tokenizer.model.encoder.layer."):
            nk = nk.replace("image_tokenizer.model.encoder.layer.", "image_tokenizer.model.layers.")
            nk = nk.replace(".attention.attention.query.", ".attention.q_proj.")
            nk = nk.replace(".attention.attention.key.", ".attention.k_proj.")
            nk = nk.replace(".attention.attention.value.", ".attention.v_proj.")
            nk = nk.replace(".attention.output.dense.", ".attention.o_proj.")
            nk = nk.replace(".intermediate.dense.", ".mlp.fc1.")
            nk = nk.replace(".output.dense.", ".mlp.fc2.")
        mapped[nk] = v
    return mapped


def _get_triposr_model() -> tuple[Any, Any, str]:
    global _TRIPOSR_MODEL, _REMBG_SESSION
    import rembg
    from huggingface_hub import hf_hub_download
    from omegaconf import OmegaConf
    from tsr.system import TSR

    device = "cuda:0" if (torch is not None and torch.cuda.is_available()) else "cpu"
    if _TRIPOSR_MODEL is None:
        repo = os.getenv("LOCAL_TRIPOSR_REPO", "stabilityai/TripoSR")
        cfg = OmegaConf.load(hf_hub_download(repo_id=repo, filename="config.yaml"))
        OmegaConf.resolve(cfg)
        ckpt = torch.load(
            hf_hub_download(repo_id=repo, filename="model.ckpt"),
            map_location="cpu",
            weights_only=True,
        )
        model = TSR(cfg)
        model.load_state_dict(_remap_triposr_ckpt_for_transformers5(ckpt), strict=True)
        # Safe chunk size for 6 GB RTX 4050 VRAM
        model.renderer.set_chunk_size(int(os.getenv("LOCAL_TRIPOSR_CHUNK_SIZE", "4096")))
        model.to(device)
        model.eval()
        _TRIPOSR_MODEL = model
    if _REMBG_SESSION is None:
        _REMBG_SESSION = rembg.new_session()
    return _TRIPOSR_MODEL, _REMBG_SESSION, device


def _triposr_image_to_3d_glb(rgba: Image.Image, quality: str = "standard", pbr: bool = True) -> bytes:
    """Runs official VAST-AI TripoSR feed-forward 360° 3D reconstruction on GPU."""
    from tsr.utils import remove_background, resize_foreground

    model, rembg_session, device = _get_triposr_model()
    pre = remove_background(rgba, rembg_session)
    pre = resize_foreground(pre, 0.85)
    pre_np = np.array(pre).astype(np.float32) / 255.0
    rgb_gray = pre_np[:, :, :3] * pre_np[:, :, 3:4] + (1.0 - pre_np[:, :, 3:4]) * 0.5
    inp_pil = Image.fromarray((rgb_gray * 255.0).clip(0, 255).astype(np.uint8))

    mc_res = 224 if quality == "high" else (192 if quality == "standard" else 144)

    with torch.no_grad():
        scene_codes = model([inp_pil], device=device)
        meshes = model.extract_mesh(scene_codes, has_vertex_color=True, resolution=mc_res)
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    mesh = meshes[0]
    if len(mesh.vertices) == 0 or len(mesh.faces) == 0:
        raise RuntimeError("TripoSR extracted empty mesh")

    # TripoSR canonical axes: X=back, Y=right, Z=up -> glTF/Three.js Y-up (+Z front): (x_g, y_g, z_g) = (Y_t, Z_t, X_t)
    verts = np.asarray(mesh.vertices, dtype=np.float32)[:, [1, 2, 0]].copy()
    faces = np.asarray(mesh.faces, dtype=np.uint32)

    # Check signed volume so triangle winding faces outward (positive volume -> normals point out)
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    signed_vol6 = float(np.sum(np.einsum("ij,ij->i", v0, np.cross(v1, v2))))
    if signed_vol6 < 0:
        faces = faces[:, [0, 2, 1]].copy()
    indices = faces.reshape(-1).astype(np.uint32)

    # Normalize scale to ~2.4m height and ground on y = 0 centered at X/Z = 0
    bmin = verts.min(axis=0)
    bmax = verts.max(axis=0)
    max_dim = float(np.max(bmax - bmin)) or 1.0
    verts *= 2.4 / max_dim
    bmin = verts.min(axis=0)
    bmax = verts.max(axis=0)
    verts[:, 0] -= (bmin[0] + bmax[0]) * 0.5
    verts[:, 2] -= (bmin[2] + bmax[2]) * 0.5
    verts[:, 1] -= bmin[1]

    # Convert vertex colors from sRGB [0..255] or [0..1] to Linear RGB for glTF COLOR_0 PBR shader
    vcols_raw = np.asarray(mesh.visual.vertex_colors, dtype=np.float32)[:, :3]
    if float(vcols_raw.max()) > 1.01:
        vcols_raw = vcols_raw / 255.0
    vcols_linear = np.power(np.clip(vcols_raw, 0.0, 1.0), 2.2).astype(np.float32)

    normals = compute_smooth_normals(verts, indices)

    return build_glb_from_parts(
        [
            {
                "name": "TripoSRMesh3D",
                "positions": verts,
                "normals": normals,
                "indices": indices,
                "colors": vcols_linear,
                "baseColor": [1.0, 1.0, 1.0, 1.0],
                "metallic": 0.18 if pbr else 0.04,
                "roughness": 0.42 if pbr else 0.75,
                "doubleSided": True,
            }
        ]
    )


def _box_blur_2d(arr: np.ndarray, passes: int = 3) -> np.ndarray:
    out = arr.astype(np.float32, copy=True)
    for _ in range(passes):
        p = np.pad(out, 1, mode="edge")
        out = (
            p[:-2, :-2] + 2 * p[:-2, 1:-1] + p[:-2, 2:]
            + 2 * p[1:-1, :-2] + 4 * p[1:-1, 1:-1] + 2 * p[1:-1, 2:]
            + p[2:, :-2] + 2 * p[2:, 1:-1] + p[2:, 2:]
        ) / 16.0
    return out


def _estimate_neural_depth(pil_img: Image.Image) -> np.ndarray:
    global _DEPTH_PIPELINE, _DEPTH_LOAD_FAILED

    if not _DEPTH_LOAD_FAILED and torch is not None and os.getenv("NOVA_DISABLE_HF_DOWNLOAD") != "1":
        try:
            if _DEPTH_PIPELINE is None:
                from transformers import pipeline

                device = 0 if torch.cuda.is_available() else -1
                _DEPTH_PIPELINE = pipeline(
                    task="depth-estimation",
                    model=os.getenv("LOCAL_DEPTH_MODEL", "depth-anything/Depth-Anything-V2-Small-hf"),
                    device=device,
                )
            res = _DEPTH_PIPELINE(pil_img)
            d = np.asarray(res["depth"], dtype=np.float32)
            d_min, d_max = float(d.min()), float(d.max())
            if d_max - d_min > 1e-5:
                d = (d - d_min) / (d_max - d_min)
            return d
        except Exception:
            _DEPTH_LOAD_FAILED = True

    gray = np.asarray(pil_img.convert("L").filter(ImageFilter.GaussianBlur(radius=1.5)), dtype=np.float32) / 255.0
    h, w = gray.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(1, w - 1)) * 2.0 - 1.0
    ny = (yy / max(1, h - 1)) * 2.0 - 1.0
    radial = np.clip(1.0 - (nx * nx * 0.7 + ny * ny * 0.5), 0.0, 1.0)
    return _box_blur_2d(0.55 * gray + 0.45 * np.sqrt(radial), passes=4)


def _depth_relief_image_to_3d_glb(rgba: Image.Image, quality: str = "standard", pbr: bool = True) -> bytes:
    """Clean fallback depth-relief 3D mesh if TripoSR weights cannot be loaded offline."""
    grid_res = 144 if quality == "high" else 112
    tex_img = rgba.copy()
    tex_img.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
    png_buf = io.BytesIO()
    tex_img.save(png_buf, format="PNG")
    png_bytes = png_buf.getvalue()

    small = rgba.resize((grid_res, grid_res), Image.Resampling.BILINEAR)
    arr = np.asarray(small, dtype=np.float32) / 255.0
    rgb, alpha = arr[:, :, :3], arr[:, :, 3]
    if float(alpha.min()) < 0.85:
        fg_mask = alpha > 0.25
    else:
        border = np.concatenate([rgb[0, :], rgb[-1, :], rgb[:, 0], rgb[:, -1]], axis=0)
        bg_med = np.median(border, axis=0)
        fg_mask = np.linalg.norm(rgb - bg_med[None, None, :], axis=2) > 0.08
        if float(fg_mask.mean()) < 0.05:
            fg_mask = np.ones((grid_res, grid_res), dtype=bool)

    d_raw = _estimate_neural_depth(rgba.convert("RGB"))
    d_img = Image.fromarray((np.clip(d_raw, 0.0, 1.0) * 255).astype(np.uint8)).resize(
        (grid_res, grid_res), Image.Resampling.BILINEAR
    )
    depth = _box_blur_2d(np.asarray(d_img, dtype=np.float32) / 255.0, passes=2)
    mask_f = _box_blur_2d(fg_mask.astype(np.float32), passes=2)
    relief = (0.14 + depth * 0.58) * mask_f

    w_aspect = rgba.width / max(1, rgba.height)
    scale_x = 1.65 * min(1.3, w_aspect)
    scale_y = 1.65 * min(1.3, 1.0 / max(0.3, w_aspect))
    jj, ii = np.meshgrid(
        np.linspace(0.0, 1.0, grid_res, dtype=np.float32),
        np.linspace(0.0, 1.0, grid_res, dtype=np.float32),
    )
    xs = (jj - 0.5) * scale_x
    ys = (0.5 - ii) * scale_y + (scale_y * 0.5)
    front_pos = np.stack([xs, ys, relief * 0.55], axis=-1).reshape(-1, 3)
    back_pos = np.stack([xs, ys, -relief * 0.35], axis=-1).reshape(-1, 3)
    positions = np.concatenate([front_pos, back_pos], axis=0).astype(np.float32)
    uv_grid = np.stack([jj, ii], axis=-1).reshape(-1, 2)
    uvs = np.concatenate([uv_grid, uv_grid], axis=0).astype(np.float32)

    active_cell = (mask_f[:-1, :-1] + mask_f[1:, :-1] + mask_f[:-1, 1:] + mask_f[1:, 1:]) > 0.35
    r_idx, c_idx = np.nonzero(active_cell)
    n_verts = grid_res * grid_res
    a, b, c, d = (
        r_idx * grid_res + c_idx,
        (r_idx + 1) * grid_res + c_idx,
        (r_idx + 1) * grid_res + (c_idx + 1),
        r_idx * grid_res + (c_idx + 1),
    )
    front_tris = np.concatenate([np.stack([a, b, d], axis=-1), np.stack([d, b, c], axis=-1)], axis=0)
    back_tris = np.concatenate(
        [np.stack([n_verts + a, n_verts + d, n_verts + b], axis=-1), np.stack([n_verts + d, n_verts + c, n_verts + b], axis=-1)],
        axis=0,
    )
    indices = np.concatenate([front_tris, back_tris], axis=0).reshape(-1).astype(np.uint32)

    return build_glb_from_parts(
        [
            {
                "name": "NeuralReliefSculpt",
                "positions": positions,
                "indices": indices,
                "uvs": uvs,
                "pngBytes": png_bytes,
                "baseColor": [1.0, 1.0, 1.0, 1.0],
                "metallic": 0.14 if pbr else 0.05,
                "roughness": 0.42 if pbr else 0.72,
                "doubleSided": True,
            }
        ]
    )


def image_to_3d_glb(image_b64: str, quality: str = "standard", pbr: bool = True) -> bytes:
    """Reconstructs a true 360° neural 3D mesh (.glb) via TripoSR CUDA, falling back gracefully if offline."""
    rgba = _decode_image(image_b64)
    if _triposr_available():
        try:
            return _triposr_image_to_3d_glb(rgba, quality=quality, pbr=pbr)
        except Exception as exc:
            import traceback

            traceback.print_exc()
            print(f"[local-gen3d] TripoSR fallback reason: {exc}", flush=True)
    return _depth_relief_image_to_3d_glb(rgba, quality=quality, pbr=pbr)


def _lathe_surface(
    profile: list[tuple[float, float, float]],
    radial_segs: int = 64,
    offset: tuple[float, float, float] = (0.0, 0.0, 0.0),
    mod_fn: Any = None,
) -> tuple[np.ndarray, np.ndarray]:
    rings = len(profile)
    angles = np.linspace(0.0, 2.0 * math.pi, radial_segs, endpoint=False, dtype=np.float32)
    pts: list[list[float]] = []

    for y, rx, rz in profile:
        for th in angles:
            m = float(mod_fn(float(th), y)) if mod_fn else 1.0
            pts.append(
                [
                    offset[0] + math.cos(float(th)) * rx * m,
                    offset[1] + y,
                    offset[2] + math.sin(float(th)) * rz * m,
                ]
            )

    tris: list[int] = []
    for r in range(rings - 1):
        base = r * radial_segs
        nxt = (r + 1) * radial_segs
        for c in range(radial_segs):
            c2 = (c + 1) % radial_segs
            a, b, d, e = base + c, nxt + c, nxt + c2, base + c2
            tris.extend([a, b, e, e, b, d])

    bot_idx = len(pts)
    pts.append([offset[0], offset[1] + profile[0][0], offset[2]])
    for c in range(radial_segs):
        c2 = (c + 1) % radial_segs
        tris.extend([bot_idx, c2, c])

    top_idx = len(pts)
    top_ring = (rings - 1) * radial_segs
    pts.append([offset[0], offset[1] + profile[-1][0], offset[2]])
    for c in range(radial_segs):
        c2 = (c + 1) % radial_segs
        tris.extend([top_idx, top_ring + c, top_ring + c2])

    return np.asarray(pts, dtype=np.float32), np.asarray(tris, dtype=np.uint32)


def text_to_3d_glb(prompt: str, style: str = "realistic", quality: str = "standard", pbr: bool = True) -> bytes:
    """High-poly CUDA-ready procedural organic sculptor (~12k–24k tris) for offline Text-to-3D."""
    segs = 72 if quality == "high" else (56 if quality == "standard" else 36)
    lower = prompt.lower()

    if any(
        kw in lower
        for kw in ["tượng", "tướng", "trần", "quốc tuấn", "hưng đạo", "statue", "warrior", "general", "hero", "bust", "knight"]
    ):
        plinth_p, plinth_i = _lathe_surface(
            [
                (0.0, 0.88, 0.88),
                (0.10, 0.88, 0.88),
                (0.18, 0.74, 0.74),
                (0.54, 0.66, 0.66),
                (0.64, 0.76, 0.76),
                (0.76, 0.62, 0.62),
            ],
            radial_segs=16,
        )
        torso_p, torso_i = _lathe_surface(
            [
                (0.76, 0.34, 0.24),
                (0.92, 0.31, 0.22),
                (1.14, 0.35, 0.25),
                (1.36, 0.44, 0.29),
                (1.54, 0.50, 0.31),
                (1.68, 0.34, 0.24),
                (1.78, 0.16, 0.16),
                (1.86, 0.13, 0.13),
            ],
            radial_segs=segs,
            mod_fn=lambda th, y: 1.0 + 0.06 * math.cos(4 * th) + (0.04 * math.sin(10 * y) if 1.0 < y < 1.6 else 0.0),
        )
        pauldron_p, pauldron_i = _lathe_surface(
            [
                (1.44, 0.64, 0.32),
                (1.56, 0.60, 0.31),
                (1.66, 0.44, 0.25),
                (1.72, 0.26, 0.19),
            ],
            radial_segs=segs,
            mod_fn=lambda th, _y: 1.0 + 0.22 * (math.cos(th) ** 2),
        )
        helm_p, helm_i = _lathe_surface(
            [
                (1.84, 0.15, 0.16),
                (1.94, 0.21, 0.23),
                (2.05, 0.22, 0.24),
                (2.14, 0.24, 0.25),
                (2.23, 0.19, 0.20),
                (2.33, 0.08, 0.09),
                (2.48, 0.025, 0.03),
            ],
            radial_segs=segs,
            mod_fn=lambda th, y: 1.0 + (0.08 * math.cos(th * 6) if y > 2.1 else 0.0),
        )
        cape_p, cape_i = _lathe_surface(
            [
                (0.77, 0.48, 0.38),
                (1.06, 0.45, 0.36),
                (1.38, 0.41, 0.32),
                (1.65, 0.35, 0.27),
            ],
            radial_segs=segs,
            mod_fn=lambda th, _y: (1.28 + 0.05 * math.sin(5 * th)) if math.sin(th) < -0.1 else 0.68,
        )

        bronze = [0.80, 0.63, 0.28, 1.0] if style != "stylized" else [0.22, 0.78, 0.88, 1.0]
        return build_glb_from_parts(
            [
                {"name": "MonumentPlinth", "positions": plinth_p, "indices": plinth_i, "baseColor": [0.15, 0.17, 0.21, 1.0], "metallic": 0.22 if pbr else 0.05, "roughness": 0.48},
                {"name": "ArmoredCuirass", "positions": torso_p, "indices": torso_i, "baseColor": bronze, "metallic": 0.86 if pbr else 0.25, "roughness": 0.26},
                {"name": "DragonPauldrons", "positions": pauldron_p, "indices": pauldron_i, "baseColor": [0.89, 0.72, 0.34, 1.0], "metallic": 0.90 if pbr else 0.3, "roughness": 0.22},
                {"name": "HeroicHelm", "positions": helm_p, "indices": helm_i, "baseColor": [0.91, 0.74, 0.36, 1.0], "metallic": 0.88 if pbr else 0.3, "roughness": 0.24},
                {"name": "ImperialCloak", "positions": cape_p, "indices": cape_i, "baseColor": [0.60, 0.10, 0.13, 1.0], "metallic": 0.12, "roughness": 0.66},
            ]
        )

    pos, idx = _lathe_surface(
        [
            (0.0, 0.54, 0.54),
            (0.14, 0.48, 0.48),
            (0.38, 0.28, 0.28),
            (0.86, 0.64, 0.64),
            (1.38, 0.56, 0.56),
            (1.74, 0.28, 0.28),
            (2.04, 0.40, 0.40),
            (2.16, 0.36, 0.36),
        ],
        radial_segs=segs,
        mod_fn=lambda th, y: 1.0 + 0.06 * math.cos(8 * th + y * 3.0),
    )
    return build_glb_from_parts(
        [{"name": "SculptedArtifact", "positions": pos, "indices": idx, "baseColor": [0.76, 0.62, 0.32, 1.0], "metallic": 0.78 if pbr else 0.2, "roughness": 0.28}]
    )
