"""Pure-Python binary glTF 2.0 (.glb) builder supporting indexed PBR meshes, normals, UVs, vertex colors, and embedded PNG textures."""

from __future__ import annotations

import json
import struct
from typing import Any, Optional
import numpy as np


def compute_smooth_normals(positions: np.ndarray, indices: np.ndarray) -> np.ndarray:
    """Computes area-weighted smooth vertex normals for indexed triangle meshes."""
    normals = np.zeros_like(positions, dtype=np.float32)
    tris = indices.reshape(-1, 3)
    v0 = positions[tris[:, 0]]
    v1 = positions[tris[:, 1]]
    v2 = positions[tris[:, 2]]
    face_normals = np.cross(v1 - v0, v2 - v0)
    np.add.at(normals, tris[:, 0], face_normals)
    np.add.at(normals, tris[:, 1], face_normals)
    np.add.at(normals, tris[:, 2], face_normals)
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    lengths[lengths < 1e-8] = 1.0
    return (normals / lengths).astype(np.float32)


def build_glb_from_parts(parts: list[dict[str, Any]]) -> bytes:
    """Packs a list of mesh dictionaries into a valid glTF 2.0 binary (.glb) payload."""
    bin_chunks: list[bytes] = []
    byte_offset = 0

    buffer_views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    materials: list[dict[str, Any]] = []
    textures: list[dict[str, Any]] = []
    images: list[dict[str, Any]] = []
    samplers: list[dict[str, Any]] = []
    meshes: list[dict[str, Any]] = []
    nodes: list[dict[str, Any]] = []

    def append_bin(data: bytes, target: Optional[int] = None) -> int:
        nonlocal byte_offset
        pad = (4 - (len(data) % 4)) % 4
        view: dict[str, Any] = {
            "buffer": 0,
            "byteOffset": byte_offset,
            "byteLength": len(data),
        }
        if target is not None:
            view["target"] = target
        idx = len(buffer_views)
        buffer_views.append(view)
        bin_chunks.append(data)
        if pad:
            bin_chunks.append(b"\x00" * pad)
        byte_offset += len(data) + pad
        return idx

    for part in parts:
        positions = np.asarray(part["positions"], dtype=np.float32)
        indices = np.asarray(part["indices"], dtype=np.uint32)
        if len(positions) < 3 or len(indices) < 3:
            continue

        normals = (
            np.asarray(part["normals"], dtype=np.float32)
            if "normals" in part and part["normals"] is not None
            else compute_smooth_normals(positions, indices)
        )

        pos_bytes = positions.tobytes()
        norm_bytes = normals.tobytes()
        idx_bytes = indices.tobytes()

        pos_view = append_bin(pos_bytes, 34962)
        norm_view = append_bin(norm_bytes, 34962)
        idx_view = append_bin(idx_bytes, 34963)

        p_min = positions.min(axis=0).tolist()
        p_max = positions.max(axis=0).tolist()

        pos_acc = len(accessors)
        accessors.append(
            {
                "bufferView": pos_view,
                "componentType": 5126,
                "count": int(len(positions)),
                "type": "VEC3",
                "min": [float(v) for v in p_min],
                "max": [float(v) for v in p_max],
            }
        )
        norm_acc = len(accessors)
        accessors.append(
            {
                "bufferView": norm_view,
                "componentType": 5126,
                "count": int(len(normals)),
                "type": "VEC3",
            }
        )

        attrs: dict[str, int] = {"POSITION": pos_acc, "NORMAL": norm_acc}

        if part.get("uvs") is not None:
            uvs = np.asarray(part["uvs"], dtype=np.float32)
            uv_view = append_bin(uvs.tobytes(), 34962)
            uv_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": uv_view,
                    "componentType": 5126,
                    "count": int(len(uvs)),
                    "type": "VEC2",
                }
            )
            attrs["TEXCOORD_0"] = uv_acc

        if part.get("colors") is not None:
            colors = np.asarray(part["colors"], dtype=np.float32)
            col_view = append_bin(colors.tobytes(), 34962)
            col_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": col_view,
                    "componentType": 5126,
                    "count": int(len(colors)),
                    "type": "VEC3",
                }
            )
            attrs["COLOR_0"] = col_acc

        idx_acc = len(accessors)
        accessors.append(
            {
                "bufferView": idx_view,
                "componentType": 5125,
                "count": int(len(indices)),
                "type": "SCALAR",
            }
        )

        pbr: dict[str, Any] = {
            "baseColorFactor": part.get("baseColor", [1.0, 1.0, 1.0, 1.0]),
            "metallicFactor": float(part.get("metallic", 0.18)),
            "roughnessFactor": float(part.get("roughness", 0.45)),
        }

        wrap_mode = int(part.get("wrapMode", 33071))

        def add_png_texture(raw_png: bytes) -> int:
            sampler_idx = None
            for s_i, s_obj in enumerate(samplers):
                if s_obj.get("wrapS") == wrap_mode and s_obj.get("wrapT") == wrap_mode:
                    sampler_idx = s_i
                    break
            if sampler_idx is None:
                sampler_idx = len(samplers)
                samplers.append(
                    {"magFilter": 9729, "minFilter": 9987, "wrapS": wrap_mode, "wrapT": wrap_mode}
                )
            img_view = append_bin(raw_png, None)
            img_idx = len(images)
            images.append({"bufferView": img_view, "mimeType": "image/png"})
            tex_idx = len(textures)
            textures.append({"sampler": sampler_idx, "source": img_idx})
            return tex_idx

        png_bytes: Optional[bytes] = part.get("pngBytes")
        if png_bytes:
            pbr["baseColorTexture"] = {"index": add_png_texture(png_bytes)}

        mr_png_bytes: Optional[bytes] = part.get("metallicRoughnessPngBytes")
        if mr_png_bytes:
            pbr["metallicRoughnessTexture"] = {"index": add_png_texture(mr_png_bytes)}

        mat_def: dict[str, Any] = {
            "name": f"{part.get('name', 'Part')}Mat",
            "pbrMetallicRoughness": pbr,
            "doubleSided": bool(part.get("doubleSided", False)),
        }
        if part.get("alphaMode") in ("BLEND", "MASK"):
            mat_def["alphaMode"] = part["alphaMode"]
        if part.get("emissive"):
            mat_def["emissiveFactor"] = part["emissive"]
        em_png_bytes: Optional[bytes] = part.get("emissivePngBytes")
        if em_png_bytes:
            mat_def["emissiveTexture"] = {"index": add_png_texture(em_png_bytes)}
            if "emissiveFactor" not in mat_def:
                mat_def["emissiveFactor"] = [1.0, 1.0, 1.0]

        mat_idx = len(materials)
        materials.append(mat_def)

        mesh_idx = len(meshes)
        meshes.append(
            {
                "name": part.get("name", f"Mesh{mesh_idx}"),
                "primitives": [{"attributes": attrs, "indices": idx_acc, "material": mat_idx}],
            }
        )
        nodes.append({"mesh": mesh_idx, "name": part.get("name", f"Node{mesh_idx}")})

    bin_blob = b"".join(bin_chunks)
    gltf: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "NOVA STUDIO RTX Local Gen3D"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }
    if textures:
        gltf["textures"] = textures
        gltf["images"] = images
        gltf["samplers"] = samplers

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    json_pad = (4 - (len(json_bytes) % 4)) % 4
    json_chunk = json_bytes + (b" " * json_pad)

    total_len = 12 + 8 + len(json_chunk) + 8 + len(bin_blob)
    header = struct.pack("<4sII", b"glTF", 2, total_len)
    json_hdr = struct.pack("<II", len(json_chunk), 0x4E4F534A)
    bin_hdr = struct.pack("<II", len(bin_blob), 0x004E4942)
    return header + json_hdr + json_chunk + bin_hdr + bin_blob
