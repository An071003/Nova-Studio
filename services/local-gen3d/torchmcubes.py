"""Pure-Python drop-in replacement for `torchmcubes.marching_cubes` using scikit-image."""

from __future__ import annotations

from typing import Tuple

import numpy as np
import torch
from skimage.measure import marching_cubes as _sk_marching_cubes


def marching_cubes(
    volume: torch.Tensor,
    threshold: float = 0.0,
) -> Tuple[torch.FloatTensor, torch.LongTensor]:
    """Matches `torchmcubes.marching_cubes` contract expected by `tsr.models.isosurface`."""
    device = volume.device
    vol_np = volume.detach().cpu().numpy().astype(np.float32, copy=False)
    v_min = float(vol_np.min())
    v_max = float(vol_np.max())
    if threshold <= v_min or threshold >= v_max:
        return (
            torch.zeros((0, 3), dtype=torch.float32, device=device),
            torch.zeros((0, 3), dtype=torch.long, device=device),
        )

    verts, faces, _normals, _values = _sk_marching_cubes(
        vol_np,
        level=float(threshold),
        allow_degenerate=False,
    )
    # Match tashish/torchmcubes coordinate ordering (z, y, x) so `isosurface.py`'s `[2, 1, 0]` restores (x, y, z)
    verts_zyx = np.ascontiguousarray(verts[:, [2, 1, 0]], dtype=np.float32)
    # Flip triangle winding so outward normals match Three.js front-face CCW convention
    faces_ccw = np.ascontiguousarray(faces[:, [0, 2, 1]], dtype=np.int64)
    return (
        torch.from_numpy(verts_zyx).to(device=device, dtype=torch.float32),
        torch.from_numpy(faces_ccw).to(device=device, dtype=torch.long),
    )
