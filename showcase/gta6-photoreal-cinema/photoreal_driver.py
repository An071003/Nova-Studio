from __future__ import annotations

import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ASSETS = Path(__file__).resolve().parent / "assets_aaa"
LPS_DIR = ASSETS / "lps"


def _set_input(bsdf: bpy.types.Node, name: str, val) -> None:
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = val


def _make_leather_material(name: str, tint: tuple[float, float, float], rough_scale: float = 0.72) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    _set_input(bsdf, "Metallic", 0.04)
    _set_input(bsdf, "Coat Weight", 0.16)
    _set_input(bsdf, "Coat Roughness", 0.24)

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (4.5, 4.5, 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    td = nt.nodes.new("ShaderNodeTexImage")
    td.image = bpy.data.images.load(str(ASSETS / "fabric_leather_02_Diffuse_2k.jpg"), check_existing=True)
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.inputs[7].default_value = (*tint, 1.0)
    nt.links.new(mp.outputs["Vector"], td.inputs["Vector"])
    nt.links.new(td.outputs["Color"], mix.inputs[6])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

    tr = nt.nodes.new("ShaderNodeTexImage")
    tr.image = bpy.data.images.load(str(ASSETS / "fabric_leather_02_Rough_2k.jpg"), check_existing=True)
    tr.image.colorspace_settings.name = "Non-Color"
    mr = nt.nodes.new("ShaderNodeMath")
    mr.operation = "MULTIPLY"
    mr.inputs[1].default_value = rough_scale
    nt.links.new(mp.outputs["Vector"], tr.inputs["Vector"])
    nt.links.new(tr.outputs["Color"], mr.inputs[0])
    nt.links.new(mr.outputs["Value"], bsdf.inputs["Roughness"])

    tn = nt.nodes.new("ShaderNodeTexImage")
    tn.image = bpy.data.images.load(str(ASSETS / "fabric_leather_02_nor_gl_2k.jpg"), check_existing=True)
    tn.image.colorspace_settings.name = "Non-Color"
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 1.15
    nt.links.new(mp.outputs["Vector"], tn.inputs["Vector"])
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _make_cotton_material(name: str, tint: tuple[float, float, float]) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    _set_input(bsdf, "Sheen Weight", 0.35)

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (12.0, 12.0, 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    td = nt.nodes.new("ShaderNodeTexImage")
    td.image = bpy.data.images.load(str(ASSETS / "cotton_jersey_Diffuse_2k.jpg"), check_existing=True)
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.inputs[7].default_value = (*tint, 1.0)
    nt.links.new(mp.outputs["Vector"], td.inputs["Vector"])
    nt.links.new(td.outputs["Color"], mix.inputs[6])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

    tr = nt.nodes.new("ShaderNodeTexImage")
    tr.image = bpy.data.images.load(str(ASSETS / "cotton_jersey_Rough_2k.jpg"), check_existing=True)
    tr.image.colorspace_settings.name = "Non-Color"
    nt.links.new(mp.outputs["Vector"], tr.inputs["Vector"])
    nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

    tn = nt.nodes.new("ShaderNodeTexImage")
    tn.image = bpy.data.images.load(str(ASSETS / "cotton_jersey_nor_gl_2k.jpg"), check_existing=True)
    tn.image.colorspace_settings.name = "Non-Color"
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 1.4
    nt.links.new(mp.outputs["Vector"], tn.inputs["Vector"])
    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _make_lps_skin_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("PhotorealSkin_LPS")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]

    # Photogrammetry Color + sun-tanned warm calibration
    t_col = nt.nodes.new("ShaderNodeTexImage")
    t_col.image = bpy.data.images.load(str(LPS_DIR / "Map-COL.jpg"), check_existing=True)
    hsv = nt.nodes.new("ShaderNodeHueSaturation")
    hsv.inputs["Hue"].default_value = 0.498
    hsv.inputs["Saturation"].default_value = 1.02
    hsv.inputs["Value"].default_value = 0.92
    nt.links.new(t_col.outputs["Color"], hsv.inputs["Color"])

    # Procedural barbershop skin-fade shadow in LPS object coords (h = z + 0.42*y - 0.08*x^2)
    tc_obj = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc_obj.outputs["Object"], sep.inputs["Vector"])

    mul_y = nt.nodes.new("ShaderNodeMath")
    mul_y.operation = "MULTIPLY"
    mul_y.inputs[1].default_value = 0.42
    nt.links.new(sep.outputs["Y"], mul_y.inputs[0])

    mul_x2 = nt.nodes.new("ShaderNodeMath")
    mul_x2.operation = "MULTIPLY"
    nt.links.new(sep.outputs["X"], mul_x2.inputs[0])
    nt.links.new(sep.outputs["X"], mul_x2.inputs[1])

    mul_x2w = nt.nodes.new("ShaderNodeMath")
    mul_x2w.operation = "MULTIPLY"
    mul_x2w.inputs[1].default_value = 0.08
    nt.links.new(mul_x2.outputs["Value"], mul_x2w.inputs[0])

    add_zy = nt.nodes.new("ShaderNodeMath")
    add_zy.operation = "ADD"
    nt.links.new(sep.outputs["Z"], add_zy.inputs[0])
    nt.links.new(mul_y.outputs["Value"], add_zy.inputs[1])

    sub_temples = nt.nodes.new("ShaderNodeMath")
    sub_temples.operation = "SUBTRACT"
    nt.links.new(add_zy.outputs["Value"], sub_temples.inputs[0])
    nt.links.new(mul_x2w.outputs["Value"], sub_temples.inputs[1])

    # Fine follicle-scale hairline transition (eliminates patchy macro spots)
    n_hairline = nt.nodes.new("ShaderNodeTexNoise")
    n_hairline.inputs["Scale"].default_value = 95.0
    n_hairline.inputs["Detail"].default_value = 4.0
    nt.links.new(tc_obj.outputs["Object"], n_hairline.inputs["Vector"])

    n_shift = nt.nodes.new("ShaderNodeMapRange")
    n_shift.inputs["From Min"].default_value = 0.25
    n_shift.inputs["From Max"].default_value = 0.75
    n_shift.inputs["To Min"].default_value = -0.035
    n_shift.inputs["To Max"].default_value = 0.035
    nt.links.new(n_hairline.outputs["Fac"], n_shift.inputs["Value"])

    h_noisy = nt.nodes.new("ShaderNodeMath")
    h_noisy.operation = "ADD"
    nt.links.new(sub_temples.outputs["Value"], h_noisy.inputs[0])
    nt.links.new(n_shift.outputs["Result"], h_noisy.inputs[1])

    fade_ramp = nt.nodes.new("ShaderNodeMapRange")
    fade_ramp.clamp = True
    fade_ramp.inputs["From Min"].default_value = 1.96
    fade_ramp.inputs["From Max"].default_value = 2.55
    fade_ramp.inputs["To Min"].default_value = 0.0
    fade_ramp.inputs["To Max"].default_value = 1.0
    nt.links.new(h_noisy.outputs["Value"], fade_ramp.inputs["Value"])

    # Soft nape shadow taper so hair fade melts cleanly above neck
    nape_clip = nt.nodes.new("ShaderNodeMapRange")
    nape_clip.clamp = True
    nape_clip.inputs["From Min"].default_value = 0.60
    nape_clip.inputs["From Max"].default_value = 1.50
    nape_clip.inputs["To Min"].default_value = 0.0
    nape_clip.inputs["To Max"].default_value = 1.0
    nt.links.new(sep.outputs["Z"], nape_clip.inputs["Value"])

    mask_mul = nt.nodes.new("ShaderNodeMath")
    mask_mul.operation = "MULTIPLY"
    nt.links.new(fade_ramp.outputs["Result"], mask_mul.inputs[0])
    nt.links.new(nape_clip.outputs["Result"], mask_mul.inputs[1])

    mask_scaled = nt.nodes.new("ShaderNodeMath")
    mask_scaled.operation = "MULTIPLY"
    mask_scaled.inputs[1].default_value = 0.16
    nt.links.new(mask_mul.outputs["Value"], mask_scaled.inputs[0])

    # Fine scalp stubble grain masked by buzz-fade region
    n_stubble = nt.nodes.new("ShaderNodeTexNoise")
    n_stubble.inputs["Scale"].default_value = 220.0
    n_stubble.inputs["Detail"].default_value = 5.0
    nt.links.new(tc_obj.outputs["Object"], n_stubble.inputs["Vector"])

    stubble_tint = nt.nodes.new("ShaderNodeMix")
    stubble_tint.data_type = "RGBA"
    stubble_tint.blend_type = "MIX"
    stubble_tint.inputs[7].default_value = (0.046, 0.032, 0.023, 1.0)
    nt.links.new(mask_scaled.outputs["Value"], stubble_tint.inputs["Factor"])
    nt.links.new(hsv.outputs["Color"], stubble_tint.inputs[6])
    nt.links.new(stubble_tint.outputs[2], bsdf.inputs["Base Color"])

    # Real facial specular/oil map -> inverted & mapped [0.27..0.55] for natural skin sheen
    t_spec = nt.nodes.new("ShaderNodeTexImage")
    t_spec.image = bpy.data.images.load(str(LPS_DIR / "Map-SPEC.jpg"), check_existing=True)
    t_spec.image.colorspace_settings.name = "Non-Color"
    inv = nt.nodes.new("ShaderNodeMath")
    inv.operation = "SUBTRACT"
    inv.inputs[0].default_value = 1.0
    nt.links.new(t_spec.outputs["Color"], inv.inputs[1])

    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 0.0
    mr.inputs["From Max"].default_value = 1.0
    mr.inputs["To Min"].default_value = 0.27
    mr.inputs["To Max"].default_value = 0.56
    nt.links.new(inv.outputs["Value"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], bsdf.inputs["Roughness"])

    # 4K Pore Displacement/Bump chained atop Tangent Normal Map + subtle buzz-stubble bump
    t_nor = nt.nodes.new("ShaderNodeTexImage")
    t_nor.image = bpy.data.images.load(str(LPS_DIR / "Infinite-Level_02_Tangent_SmoothUV.jpg"), check_existing=True)
    t_nor.image.colorspace_settings.name = "Non-Color"
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 0.85
    nt.links.new(t_nor.outputs["Color"], nm.inputs["Color"])

    t_disp = nt.nodes.new("ShaderNodeTexImage")
    t_disp.image = bpy.data.images.load(str(LPS_DIR / "Infinite-Level_02_Disp_NoSmoothUV-4096.jpg"), check_existing=True)
    t_disp.image.colorspace_settings.name = "Non-Color"
    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = 0.14
    bmp.inputs["Distance"].default_value = 0.0014
    nt.links.new(t_disp.outputs["Color"], bmp.inputs["Height"])
    nt.links.new(nm.outputs["Normal"], bmp.inputs["Normal"])

    stubble_ht = nt.nodes.new("ShaderNodeMath")
    stubble_ht.operation = "MULTIPLY"
    nt.links.new(n_stubble.outputs["Fac"], stubble_ht.inputs[0])
    nt.links.new(mask_mul.outputs["Value"], stubble_ht.inputs[1])

    bmp_stubble = nt.nodes.new("ShaderNodeBump")
    bmp_stubble.inputs["Strength"].default_value = 0.16
    bmp_stubble.inputs["Distance"].default_value = 0.0012
    nt.links.new(stubble_ht.outputs["Value"], bmp_stubble.inputs["Height"])
    nt.links.new(bmp.outputs["Normal"], bmp_stubble.inputs["Normal"])
    nt.links.new(bmp_stubble.outputs["Normal"], bsdf.inputs["Normal"])

    # Random Walk Subsurface Scattering for warm ear/nose translucency
    _set_input(bsdf, "Subsurface Weight", 0.30)
    _set_input(bsdf, "Subsurface Scale", 0.011)
    _set_input(bsdf, "Subsurface Radius", (1.0, 0.36, 0.18))
    _set_input(bsdf, "Coat Weight", 0.10)
    _set_input(bsdf, "Coat Roughness", 0.24)
    return mat


def _make_hair_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("PhotorealHair_LPS")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    try:
        hb = nt.nodes.new("ShaderNodeBsdfHairPrincipled")
        hi = nt.nodes.new("ShaderNodeHairInfo")

        # Warm medium-dark brown matching LeePerrySmith scanned eyebrows & beard stubble
        mr_mel = nt.nodes.new("ShaderNodeMapRange")
        mr_mel.inputs["From Min"].default_value = 0.0
        mr_mel.inputs["From Max"].default_value = 1.0
        mr_mel.inputs["To Min"].default_value = 0.64
        mr_mel.inputs["To Max"].default_value = 0.84
        nt.links.new(hi.outputs["Random"], mr_mel.inputs["Value"])

        mr_tip = nt.nodes.new("ShaderNodeMapRange")
        mr_tip.inputs["From Min"].default_value = 0.0
        mr_tip.inputs["From Max"].default_value = 1.0
        mr_tip.inputs["To Min"].default_value = 0.06
        mr_tip.inputs["To Max"].default_value = -0.06
        nt.links.new(hi.outputs["Intercept"], mr_tip.inputs["Value"])

        add_mel = nt.nodes.new("ShaderNodeMath")
        add_mel.operation = "ADD"
        add_mel.use_clamp = True
        nt.links.new(mr_mel.outputs["Result"], add_mel.inputs[0])
        nt.links.new(mr_tip.outputs["Result"], add_mel.inputs[1])

        clamp_mel = nt.nodes.new("ShaderNodeClamp")
        clamp_mel.inputs["Min"].default_value = 0.54
        clamp_mel.inputs["Max"].default_value = 0.92
        nt.links.new(add_mel.outputs["Value"], clamp_mel.inputs["Value"])
        nt.links.new(clamp_mel.outputs["Result"], hb.inputs["Melanin"])

        # Warm golden-brown undertone glints on sunset rim
        mr_red = nt.nodes.new("ShaderNodeMapRange")
        mr_red.inputs["From Min"].default_value = 0.0
        mr_red.inputs["From Max"].default_value = 1.0
        mr_red.inputs["To Min"].default_value = 0.16
        mr_red.inputs["To Max"].default_value = 0.30
        nt.links.new(hi.outputs["Random"], mr_red.inputs["Value"])
        nt.links.new(mr_red.outputs["Result"], hb.inputs["Melanin Redness"])

        _set_input(hb, "Roughness", 0.28)
        _set_input(hb, "Radial Roughness", 0.36)
        _set_input(hb, "Coat", 0.22)
        _set_input(hb, "IOR", 1.55)
        nt.links.new(hb.outputs["BSDF"], out.inputs["Surface"])
    except Exception:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        _set_input(bsdf, "Base Color", (0.04, 0.03, 0.025, 1.0))
        _set_input(bsdf, "Roughness", 0.35)
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def _add_tube(bm: bmesh.types.BMesh, p0: Vector, p1: Vector, radius: float, segs: int = 8) -> None:
    d = p1 - p0
    length = d.length
    if length < 1e-5:
        return
    z_ax = d.normalized()
    up = Vector((0, 0, 1)) if abs(z_ax.z) < 0.9 else Vector((1, 0, 0))
    x_ax = z_ax.cross(up).normalized()
    y_ax = z_ax.cross(x_ax).normalized()
    r0, r1 = [], []
    for i in range(segs):
        a = (i / segs) * 2.0 * math.pi
        off = (x_ax * math.cos(a) + y_ax * math.sin(a)) * radius
        r0.append(bm.verts.new(p0 + off))
        r1.append(bm.verts.new(p1 + off))
    for i in range(segs):
        ni = (i + 1) % segs
        bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))


def _make_sculpted_hair_material() -> bpy.types.Material:
    """Anisotropic fibrous hair shader with longitudinal strand variation and realistic highlight."""
    mat = bpy.data.materials.new("DriverSculptedHairMat")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    _set_input(bsdf, "Metallic", 0.0)
    _set_input(bsdf, "Roughness", 0.34)
    _set_input(bsdf, "Anisotropic", 0.82)
    _set_input(bsdf, "Anisotropic Rotation", 0.25)
    _set_input(bsdf, "Coat Weight", 0.18)
    _set_input(bsdf, "Coat Roughness", 0.28)

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (140.0, 12.0, 140.0)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.2
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.65
    nt.links.new(mp.outputs["Vector"], noise.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.28
    ramp.color_ramp.elements[0].color = (0.018, 0.012, 0.009, 1.0)
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = (0.055, 0.036, 0.024, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])

    bmp = nt.nodes.new("ShaderNodeBump")
    bmp.inputs["Strength"].default_value = 0.42
    bmp.inputs["Distance"].default_value = 0.0035
    nt.links.new(noise.outputs["Fac"], bmp.inputs["Height"])
    nt.links.new(bmp.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _sample_closed_catmull_rom(ctrl: list[Vector], samples_per_seg: int = 4) -> list[Vector]:
    """Smooths closed polyline control points via centripetal Catmull-Rom splines."""
    n = len(ctrl)
    out: list[Vector] = []
    for i in range(n):
        p0, p1, p2, p3 = ctrl[(i - 1) % n], ctrl[i], ctrl[(i + 1) % n], ctrl[(i + 2) % n]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            pt = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(pt)
    return out


def _add_smooth_polyline_tube(bm: bmesh.types.BMesh, pts: list[Vector], radius: float, segs: int = 12, closed: bool = False) -> None:
    """Sweeps a single manifold tubular frame along smoothed curve points with zero corner gaps."""
    rings: list[list] = []
    n = len(pts)
    for idx, p in enumerate(pts):
        if closed:
            tangent = (pts[(idx + 1) % n] - pts[(idx - 1) % n]).normalized()
        elif idx == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif idx == n - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            tangent = (pts[idx + 1] - pts[idx - 1]).normalized()
        up = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
        x_ax = tangent.cross(up).normalized()
        y_ax = tangent.cross(x_ax).normalized()
        ring = []
        for i in range(segs):
            a = (i / segs) * 2.0 * math.pi
            ring.append(bm.verts.new(p + (x_ax * math.cos(a) + y_ax * math.sin(a)) * radius))
        rings.append(ring)
    count = n if closed else n - 1
    for j in range(count):
        r0, r1 = rings[j], rings[(j + 1) % n]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
    if not closed:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])


def _build_aviators(rig: bpy.types.Object, head_pos: Vector, head_scale: float) -> bpy.types.Object:
    """High-res smooth curved Ray-Ban Aviators with crisp brushed-gold rims and clean G-15 mirror lenses."""
    def lps_to_rig(lx: float, ly: float, lz: float) -> Vector:
        return head_pos + Vector((-lx * head_scale, -ly * head_scale, lz * head_scale))

    m_gold = bpy.data.materials.new("AviatorGoldFrame")
    m_gold.use_nodes = True
    gb = m_gold.node_tree.nodes["Principled BSDF"]
    _set_input(gb, "Base Color", (0.86, 0.68, 0.34, 1.0))
    _set_input(gb, "Metallic", 1.0)
    _set_input(gb, "Roughness", 0.14)

    # Dark G-15 polarized mirror glass (zero noisy transmission fireflies)
    m_lens = bpy.data.materials.new("AviatorPolarizedLens")
    m_lens.use_nodes = True
    lb = m_lens.node_tree.nodes["Principled BSDF"]
    _set_input(lb, "Base Color", (0.010, 0.022, 0.016, 1.0))
    _set_input(lb, "Metallic", 0.56)
    _set_input(lb, "Roughness", 0.018)
    _set_input(lb, "IOR", 1.52)
    _set_input(lb, "Transmission Weight", 0.0)
    _set_input(lb, "Coat Weight", 1.0)
    _set_input(lb, "Coat Roughness", 0.008)
    _set_input(lb, "Alpha", 1.0)

    bm_frame = bmesh.new()
    bm_lens = bmesh.new()

    # 12 coarse teardrop points -> Catmull-Rom 48 smooth curved segments sitting just under real eyebrows
    lens_ctrl = [
        (-0.50, 0.25), (-0.28, 0.35), (0.02, 0.38), (0.34, 0.34),
        (0.52, 0.22), (0.56, 0.02), (0.48, -0.22), (0.30, -0.39),
        (0.06, -0.44), (-0.20, -0.39), (-0.42, -0.24), (-0.52, -0.02),
    ]
    for side in (-1.0, 1.0):
        cx, cy, cz = side * 0.63, -2.30, 1.48
        ctrl_pts = []
        for rx, rz in lens_ctrl:
            wrap = (max(0.0, rx) ** 2) * 0.42 + abs(rx) * 0.14
            ctrl_pts.append(lps_to_rig(cx + rx * side, cy + wrap, cz + rz * 0.88))
        smooth_rim = _sample_closed_catmull_rom(ctrl_pts, samples_per_seg=4)
        _add_smooth_polyline_tube(bm_frame, smooth_rim, radius=0.00105, segs=12, closed=True)

        # Convex 3-ring dome lens (smooth outdoor sunset reflections, no flat N-gon distortion)
        center_avg = sum(smooth_rim, Vector((0, 0, 0))) / len(smooth_rim)
        out_dir = lps_to_rig(side * 0.12, -1.0, 0.04) - lps_to_rig(0.0, 0.0, 0.0)
        out_dir.normalize()
        ring_outer = [bm_lens.verts.new(p) for p in smooth_rim]
        ring_mid = [bm_lens.verts.new(p.lerp(center_avg, 0.42) + out_dir * 0.0018) for p in smooth_rim]
        ring_inner = [bm_lens.verts.new(p.lerp(center_avg, 0.78) + out_dir * 0.0028) for p in smooth_rim]
        v_peak = bm_lens.verts.new(center_avg + out_dir * 0.0032)
        m_n = len(smooth_rim)
        for i in range(m_n):
            ni = (i + 1) % m_n
            if side > 0:
                bm_lens.faces.new((ring_outer[i], ring_outer[ni], ring_mid[ni], ring_mid[i]))
                bm_lens.faces.new((ring_mid[i], ring_mid[ni], ring_inner[ni], ring_inner[i]))
                bm_lens.faces.new((ring_inner[i], ring_inner[ni], v_peak))
            else:
                bm_lens.faces.new((ring_outer[ni], ring_outer[i], ring_mid[i], ring_mid[ni]))
                bm_lens.faces.new((ring_mid[ni], ring_mid[i], ring_inner[i], ring_inner[ni]))
                bm_lens.faces.new((ring_inner[ni], ring_inner[i], v_peak))

        # Curved sleek temple arm wrapping gently over real ear_top (1.60, -0.05, 1.68)
        arm_pts = [
            smooth_rim[16],
            lps_to_rig(side * 1.24, -2.02, cz + 0.22),
            lps_to_rig(side * 1.54, -1.05, cz + 0.21),
            lps_to_rig(side * 1.58, -0.08, 1.70),
            lps_to_rig(side * 1.56, 0.24, 1.54),
            lps_to_rig(side * 1.54, 0.44, 1.24),
        ]
        _add_smooth_polyline_tube(bm_frame, arm_pts, radius=0.00095, segs=10, closed=False)

    # Smooth curved brow bar & nose bridge
    brow_pts = [lps_to_rig(-0.36 + 0.72 * (t / 8), -2.35 + abs(-0.36 + 0.72 * (t / 8)) * 0.14, 1.82) for t in range(9)]
    bridge_pts = [lps_to_rig(-0.22 + 0.44 * (t / 6), -2.39 + abs(-0.22 + 0.44 * (t / 6)) * 0.10, 1.61) for t in range(7)]
    _add_smooth_polyline_tube(bm_frame, brow_pts, radius=0.00105, segs=10, closed=False)
    _add_smooth_polyline_tube(bm_frame, bridge_pts, radius=0.00100, segs=10, closed=False)

    bmesh.ops.recalc_face_normals(bm_frame, faces=bm_frame.faces)
    bmesh.ops.recalc_face_normals(bm_lens, faces=bm_lens.faces)
    mesh = bpy.data.meshes.new("DriverAviators_Mesh")
    for f in bm_frame.faces:
        f.material_index = 0
    v_map = {v: bm_frame.verts.new(v.co) for v in bm_lens.verts}
    for f in bm_lens.faces:
        nf = bm_frame.faces.new([v_map[v] for v in f.verts])
        nf.material_index = 1
    bm_lens.free()
    bm_frame.to_mesh(mesh)
    bm_frame.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.materials.append(m_gold)
    mesh.materials.append(m_lens)

    obj = bpy.data.objects.new("DriverAviators", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = rig
    return obj


def _build_collar_bridge(rig: bpy.types.Object, head_pos: Vector, head_scale: float) -> None:
    """Fitted dark charcoal crewneck cotton tee below collarbones (-2.08) sealing jagged jacket lapels."""
    bm = bmesh.new()
    rings = []
    # Starts low at collarbone (-2.08), leaving entire neck/throat visible while cleanly hiding chest V-cutout
    specs = [
        (-2.14, 1.46, 1.34, 0.08),
        (-2.06, 1.56, 1.44, 0.08),
        (-2.18, 1.68, 1.54, 0.10),
        (-2.55, 2.02, 1.66, 0.14),
        (-3.15, 2.28, 1.72, 0.20),
        (-3.75, 2.38, 1.76, 0.24),
    ]
    segs = 32
    for z_val, rx, ry, y_off in specs:
        ring = []
        for i in range(segs):
            a = (i / segs) * 2.0 * math.pi
            ring.append(bm.verts.new(Vector((rx * math.cos(a), ry * math.sin(a) + y_off, z_val))))
        rings.append(ring)
    for r0, r1 in zip(rings[:-1], rings[1:]):
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
    bm.faces.new(rings[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            co = lp.vert.co
            lp[uv_layer].uv = (math.atan2(co.y, co.x) / (2.0 * math.pi) + 0.5, (co.z + 3.5) * 0.25)

    mesh = bpy.data.meshes.new("DriverCrewneckTee_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.materials.append(_make_cotton_material("DriverCrewneckTee", (0.022, 0.024, 0.030)))

    tee = bpy.data.objects.new("DriverCrewneckTee", mesh)
    bpy.context.scene.collection.objects.link(tee)
    tee.parent = rig
    tee.rotation_mode = "XYZ"
    tee.rotation_euler = (0.0, 0.0, math.pi)
    tee.scale = (head_scale, head_scale, head_scale)
    tee.location = head_pos
    sub_tee = tee.modifiers.new("CollarSubsurf", "SUBSURF")
    sub_tee.levels = 2
    sub_tee.render_levels = 2


def _smoothstep(e0: float, e1: float, v: float) -> float:
    t = max(0.0, min(1.0, (v - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def _scalp_sdf(co: Vector) -> float:
    """Single C1-continuous scalp SDF (>0 inside hairline/sideburns, <0 outside/ear)."""
    x, y, z = co.x, co.y, co.z
    if abs(x) > 1.24 and -0.32 < y < 0.44 and z < 1.86:
        return -1.0

    organic = 0.045 * math.sin(4.2 * x + 2.1 * y) + 0.022 * math.cos(11.0 * x - 4.0 * y)
    temple_recess = 0.28 * max(0.0, abs(x) - 0.58)
    d_front = z - (2.74 + temple_recess + organic - 0.50 * (y + 1.80))
    d_nape = z - (0.48 + 0.34 * max(0.0, 1.35 - y) + 0.5 * organic)
    d_main = min(d_front, d_nape)

    d_sideburn = -1.0
    if abs(x) > 1.15 and -0.82 < y < -0.22:
        sb_ell = 1.0 - ((y + 0.48) / 0.28) ** 2 - ((z - 1.92) / 0.78) ** 2
        d_sideburn = 0.38 * sb_ell
    return max(d_main, d_sideburn)


def _build_sculpted_hair_and_wisps(rig: bpy.types.Object, lps: bpy.types.Object, head_pos: Vector, head_scale: float) -> None:
    """Continuous-field C1 Curves groom: zero zone seams, baby-hair hairline feathering, lush tapered sides."""
    rng = np.random.default_rng(42)

    bm_skull = bmesh.new()
    bm_skull.from_mesh(lps.data)
    bm_skull.verts.ensure_lookup_table()
    bm_skull.normal_update()
    bvh = BVHTree.FromBMesh(bm_skull)

    # Single unified triangle list weighted smoothly toward sides/sideburns for fine barbershop fade density
    tris: list[tuple[Vector, Vector, Vector, Vector, Vector, Vector, float]] = []
    bm_tri = bm_skull.copy()
    bmesh.ops.triangulate(bm_tri, faces=bm_tri.faces)
    for f in bm_tri.faces:
        c = f.calc_center_median()
        if _scalp_sdf(c) > -0.02:
            area = f.calc_area()
            if area > 1e-8:
                wt = area * (1.40 if c.z < 2.45 else 1.0)
                v0, v1, v2 = f.verts[0], f.verts[1], f.verts[2]
                tris.append((
                    v0.co.copy(), v1.co.copy(), v2.co.copy(),
                    v0.normal.copy(), v1.normal.copy(), v2.normal.copy(),
                    wt,
                ))
    bm_tri.free()
    bm_skull.free()

    weights = np.array([t[6] for t in tris], dtype=np.float64)
    cdf = np.cumsum(weights / weights.sum())
    p0_arr = np.array([t[0] for t in tris], dtype=np.float64)
    p1_arr = np.array([t[1] for t in tris], dtype=np.float64)
    p2_arr = np.array([t[2] for t in tris], dtype=np.float64)
    n0_arr = np.array([t[3] for t in tris], dtype=np.float64)
    n1_arr = np.array([t[4] for t in tris], dtype=np.float64)
    n2_arr = np.array([t[5] for t in tris], dtype=np.float64)

    def sample_roots(count: int, feather: bool = True) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        idx = np.clip(np.searchsorted(cdf, rng.random(count), side="right"), 0, len(tris) - 1)
        u = rng.random(count)
        v = rng.random(count)
        flip = (u + v) > 1.0
        u[flip] = 1.0 - u[flip]
        v[flip] = 1.0 - v[flip]
        w = 1.0 - u - v

        pts = p0_arr[idx] * w[:, None] + p1_arr[idx] * u[:, None] + p2_arr[idx] * v[:, None]
        nors = n0_arr[idx] * w[:, None] + n1_arr[idx] * u[:, None] + n2_arr[idx] * v[:, None]
        nors /= np.maximum(np.linalg.norm(nors, axis=1, keepdims=True), 1e-8)
        sdfs = np.array([_scalp_sdf(Vector(pts[i])) for i in range(count)], dtype=np.float64)

        if feather:
            keep = np.array([rng.random() < _smoothstep(-0.02, 0.20, float(sdfs[i])) for i in range(count)], dtype=bool)
            pts, nors, sdfs = pts[keep], nors[keep], sdfs[keep]
        return pts, nors, sdfs

    def push_outside_skull(pt: Vector, min_clear: float) -> Vector:
        hit_loc, hit_nor, _, _ = bvh.find_nearest(pt)
        if hit_loc is not None and (pt - hit_loc).dot(hit_nor) < min_clear:
            return hit_loc + hit_nor * min_clear
        return pt

    def build_continuous_strand(
        root: Vector,
        nor: Vector,
        sdf_d: float,
        swirl: Vector,
        wave_amp: float,
        wave_phase: float,
        flyaway: bool = False,
    ) -> tuple[list[Vector], float, float]:
        top_w = _smoothstep(2.05, 3.05, root.z - 0.14 * abs(root.x))
        edge_w = _smoothstep(0.0, 0.36, sdf_d)
        base_len = (0.11 + 0.62 * (top_w ** 1.15)) * (0.35 + 0.65 * edge_w) * float(rng.uniform(0.84, 1.16))

        sx = 1.0 if root.x >= 0.0 else -1.0
        v_side = Vector((-0.06 * sx, 0.72, -0.68)).normalized()
        front_lift = _smoothstep(-0.20, -1.85, root.y) * top_w
        v_top = Vector((-0.18, 0.86, 0.22 + 0.24 * front_lift)).normalized()
        base_dir = v_side.lerp(v_top, top_w).normalized()

        # Project tangent cleanly along scalp surface near perimeter so baby-hairs lie naturally flat (zero spiky fringe!)
        tang_dir = (base_dir - nor * base_dir.dot(nor))
        if tang_dir.length > 1e-5:
            tang_dir.normalize()
            base_dir = tang_dir.lerp(base_dir, 0.25 + 0.75 * edge_w * top_w).normalized()

        n_pts = 8
        pts = [root + nor * 0.003]
        cur = pts[0].copy()
        step_len = base_len / (n_pts - 1)
        ortho = Vector((-base_dir.y, base_dir.x, 0.0))
        if ortho.length > 1e-5:
            ortho.normalize()
        else:
            ortho = Vector((1.0, 0.0, 0.0))

        for k in range(1, n_pts):
            s = k / (n_pts - 1)
            d = (base_dir + swirl * (0.25 + 0.75 * s)).copy()
            d.z -= (0.28 + 0.38 * top_w) * (s ** 1.35)
            d.y += (0.18 + 0.22 * top_w) * s
            if flyaway:
                d.z += 0.28 * s
                d.y += 0.22 * s
            d.normalize()
            cur = cur + d * step_len + ortho * (wave_amp * math.sin(s * math.pi * 1.6 + wave_phase))
            clear = (0.011 + 0.004 * top_w) + 0.022 * top_w * math.sin(min(1.0, s * 1.1) * math.pi)
            if flyaway:
                clear += 0.008
            pts.append(push_outside_skull(cur, clear))
        return pts, edge_w, top_w

    all_curves_pts: list[list[Vector]] = []
    all_curves_radii: list[tuple[float, float]] = []

    # 280 unified guide strands across the whole scalp (no zone partition!)
    g_pts, g_nors, g_sdfs = sample_roots(280, feather=False)
    guide_strands: list[list[Vector]] = []
    for i in range(len(g_pts)):
        sw = Vector((rng.normal(0, 0.13), rng.normal(0, 0.11), rng.normal(0, 0.09)))
        pts_g, _, _ = build_continuous_strand(
            Vector(g_pts[i]), Vector(g_nors[i]), float(g_sdfs[i]),
            swirl=sw, wave_amp=float(rng.uniform(0.006, 0.018)), wave_phase=float(rng.uniform(0, 6.28)),
        )
        guide_strands.append(pts_g)

    # 24,500 main strands + 1,500 subtle convertible wispy flyaways (feathering at hairline)
    for target_count, is_fly in ((25800, False), (1600, True)):
        roots, nors, sdfs = sample_roots(target_count, feather=True)
        d2 = np.sum((roots[:, None, :] - g_pts[None, :, :]) ** 2, axis=2)
        nearest = np.argmin(d2, axis=1)
        for i in range(len(roots)):
            r_v, n_v = Vector(roots[i]), Vector(nors[i])
            sw = Vector((rng.normal(0, 0.12 if is_fly else 0.07), rng.normal(0, 0.09), rng.normal(0, 0.11 if is_fly else 0.06)))
            pts, edge_w, top_w = build_continuous_strand(
                r_v, n_v, float(sdfs[i]),
                swirl=sw,
                wave_amp=float(rng.uniform(0.008 if is_fly else 0.004, 0.020 if is_fly else 0.012)),
                wave_phase=float(rng.uniform(0, 6.28)),
                flyaway=is_fly,
            )
            g_ref = guide_strands[int(nearest[i])]
            delta0 = r_v - g_ref[0]
            min_c = 0.011 + 0.004 * top_w
            for k in range(1, 8):
                s = k / 7.0
                if is_fly:
                    cw = (0.04 + 0.12 * s) * (0.25 + 0.75 * edge_w)
                else:
                    cw = (0.04 + 0.14 * s) * (0.25 + 0.75 * edge_w) + 0.26 * edge_w * (s ** 0.9)
                target = g_ref[k] + delta0
                pts[k] = push_outside_skull(pts[k].lerp(target, cw), min_c)
            all_curves_pts.append(pts)
            r0 = 0.000105 + 0.000060 * (edge_w * (0.5 + 0.5 * top_w))
            r1 = 0.000028
            if is_fly:
                r0 *= 0.70
                r1 *= 0.70
            all_curves_radii.append((r0, r1))

    # Pre-transform points into Rig world-meter space (scale=(1,1,1), rot=(0,0,0) -> exact meter radius!)
    sizes = [len(p) for p in all_curves_pts]
    total_pts = sum(sizes)
    flat_pos = np.empty(total_pts * 3, dtype=np.float32)
    flat_rad = np.empty(total_pts, dtype=np.float32)

    hx, hy, hz = head_pos.x, head_pos.y, head_pos.z
    offset = 0
    for pts, (r0, r1) in zip(all_curves_pts, all_curves_radii):
        n_k = len(pts)
        for k, pt in enumerate(pts):
            idx3 = (offset + k) * 3
            flat_pos[idx3] = hx - pt.x * head_scale
            flat_pos[idx3 + 1] = hy - pt.y * head_scale
            flat_pos[idx3 + 2] = hz + pt.z * head_scale
            s = k / (n_k - 1)
            flat_rad[offset + k] = r0 * (1.0 - s) + r1 * s
        offset += n_k

    curves_data = bpy.data.hair_curves.new("DriverGroomedHair_Curves")
    curves_data.add_curves(sizes)
    curves_data.set_types(type="CATMULL_ROM")
    curves_data.points.foreach_set("position", flat_pos)
    if "radius" not in curves_data.attributes:
        curves_data.attributes.new("radius", "FLOAT", "POINT")
    curves_data.attributes["radius"].data.foreach_set("value", flat_rad)
    curves_data.materials.append(_make_hair_material())

    hair_obj = bpy.data.objects.new("DriverGroomedHair", curves_data)
    bpy.context.scene.collection.objects.link(hair_obj)
    hair_obj.parent = rig
    print(f"PHOTOREAL_DRIVER: built {len(sizes)} CATMULL_ROM groomed hair curves ({total_pts} pts)", flush=True)


def apply_photoreal_driver(
    rig: bpy.types.Object,
    arm_obj: bpy.types.Object,
    d_objs: list[bpy.types.Object],
    d_mats: list[bpy.types.Material],
) -> bpy.types.Object:
    """Replaces cartoon driver head/suit with 3D-scanned LeePerrySmith head + stranded hair + leather jacket & gloves."""
    # 1. Hide cartoon head/hat/eyes/beard/teeth/glasses while keeping seated body & hands
    hide_prefixes = (
        "EyeLeft",
        "EyeRight",
        "Wolf3D_Head",
        "Wolf3D_Hair",
        "Wolf3D_Headwear",
        "Wolf3D_Beard",
        "Wolf3D_Eye",
        "Wolf3D_Teeth",
        "Wolf3D_Glasses",
    )
    for o in d_objs:
        if o.type == "MESH" and o.name.startswith(hide_prefixes):
            o.hide_render = True
            o.hide_viewport = True

    # 2. Replace cartoon top outfit & skin hands with 2K full-grain leather jacket & racing gloves
    m_jacket = _make_leather_material("DriverLeatherJacket", (0.055, 0.055, 0.064), rough_scale=0.72)
    m_gloves = _make_leather_material("DriverRacingGloves", (0.075, 0.048, 0.036), rough_scale=0.88)
    for o in d_objs:
        if o.type != "MESH" or o.hide_render:
            continue
        if o.name.startswith("Wolf3D_Outfit_Top"):
            o.data.materials.clear()
            o.data.materials.append(m_jacket)
        elif o.name.startswith("Wolf3D_Body"):
            # Trim chest/neck center verts in rest pose (|x| < 0.22) so gloves stay while chest stump disappears
            bm_b = bmesh.new()
            bm_b.from_mesh(o.data)
            chest_v = [v for v in bm_b.verts if abs(v.co.x) < 0.22]
            if chest_v:
                bmesh.ops.delete(bm_b, geom=chest_v, context="VERTS")
            bm_b.to_mesh(o.data)
            bm_b.free()
            o.data.materials.clear()
            o.data.materials.append(m_gloves)

    # 3. Import real photogrammetry LeePerrySmith head scan
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(LPS_DIR / "LeePerrySmith.glb"))
    lps_imported = [o for o in bpy.data.objects if o not in before]
    lps = None
    for o in lps_imported:
        if o.type == "MESH" and "LeePerrySmith" in o.name:
            lps = o
        else:
            bpy.data.objects.remove(o, do_unlink=True)
    assert lps is not None, "Failed to import LeePerrySmith mesh"

    # Flip inverted glTF V-axis BEFORE subdividing so eyebrows/lips/stubble/pores align 1:1 on mesh
    uv_layer = lps.data.uv_layers.active
    if uv_layer is not None:
        for lp in uv_layer.data:
            lp.uv.y = 1.0 - lp.uv.y

    # Keep natural human neck down to z >= -3.30, gently tucking only deep base inside jacket collar
    bm = bmesh.new()
    bm.from_mesh(lps.data)
    drop_verts = [v for v in bm.verts if v.co.z < -3.30]
    if drop_verts:
        bmesh.ops.delete(bm, geom=drop_verts, context="VERTS")
    for v in bm.verts:
        if v.co.z < -2.35:
            t = min(1.0, (-2.35 - v.co.z) / 0.95)
            shrink = 1.0 - 0.16 * t
            v.co.x *= shrink
            v.co.y *= shrink
    bm.to_mesh(lps.data)
    bm.free()

    # Smooth subdivide BEFORE vertex-group painting for razor-sharp hairline & subtle Cycles SSS silhouette
    sub = lps.modifiers.new("SkinSubsurf", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    bpy.context.view_layer.objects.active = lps
    bpy.ops.object.modifier_apply(modifier=sub.name)
    for p in lps.data.polygons:
        p.use_smooth = True

    lps.data.materials.clear()
    lps.data.materials.append(_make_lps_skin_material())
    lps.data.materials.append(_make_hair_material())

    # 4. Tuck RPM armature Neck/Head slightly down so its inner collar never pokes through LPS neck
    pb_neck = arm_obj.pose.bones.get("Neck")
    if pb_neck:
        pb_neck.scale = (0.35, 0.35, 0.35)
    pb_head = arm_obj.pose.bones.get("Head")
    if pb_head:
        pb_head.scale = (0.25, 0.25, 0.25)

    # 5. Parent & align atop seated driver torso facing forward (+Y in Ferrari rig space), 1cm clear of headrest
    head_scale = 0.052
    head_pos = Vector((-0.35, -0.145, 0.954))
    lps.parent = rig
    lps.rotation_mode = "XYZ"
    lps.rotation_euler = (0.0, 0.0, math.pi)
    lps.scale = (head_scale, head_scale, head_scale)
    lps.location = head_pos

    # 6. Build volumetric swept-back textured hair cap + fast wispy hair strands + aviators + collar
    print("PHOTOREAL_DRIVER: building sculpted hair, wispy strands, aviators & collar...", flush=True)
    _build_sculpted_hair_and_wisps(rig, lps, head_pos, head_scale)
    _build_aviators(rig, head_pos, head_scale)
    _build_collar_bridge(rig, head_pos, head_scale)

    # 7. Exact face target on nose bridge / eye line for Shot 2 DoF & tracking
    head_target = bpy.data.objects.new("DriverFaceTarget", None)
    bpy.context.scene.collection.objects.link(head_target)
    head_target.parent = rig
    head_target.location = head_pos + Vector((0.0, 2.2 * head_scale, 1.32 * head_scale))
    return head_target
