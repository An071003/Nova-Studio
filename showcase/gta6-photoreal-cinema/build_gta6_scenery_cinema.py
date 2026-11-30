from __future__ import annotations

import math
import random
import sys
import time
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

SCRATCH = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRATCH))
import photoreal_driver as pd  # noqa: E402

ASSETS = SCRATCH / "assets_aaa"
GEN = ASSETS / "gen"
MODELS = ASSETS / "models"
FRAMES_DIR = SCRATCH / "blender_frames_v3"


def set_bsdf_input(bsdf: bpy.types.Node, name: str, val) -> None:
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = val


def make_pbr_material(
    name: str,
    diff_path: Path | None = None,
    nor_path: Path | None = None,
    rough_path: Path | None = None,
    uv_scale: tuple[float, float] = (1.0, 1.0),
    base_tint: tuple[float, float, float, float] | None = None,
    metallic: float = 0.0,
    roughness_val: float = 0.5,
    normal_strength: float = 1.0,
    subsurface: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    set_bsdf_input(bsdf, "Metallic", metallic)
    set_bsdf_input(bsdf, "Roughness", roughness_val)
    if subsurface > 0.0:
        set_bsdf_input(bsdf, "Subsurface Weight", subsurface)

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(tc.outputs["UV"], mapping.inputs["Vector"])

    if diff_path and diff_path.exists():
        tex_d = nt.nodes.new("ShaderNodeTexImage")
        tex_d.image = bpy.data.images.load(str(diff_path), check_existing=True)
        if base_tint:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[7].default_value = base_tint
            nt.links.new(tex_d.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(mapping.outputs["Vector"], tex_d.inputs["Vector"])
    elif base_tint:
        bsdf.inputs["Base Color"].default_value = base_tint

    if rough_path and rough_path.exists():
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = bpy.data.images.load(str(rough_path), check_existing=True)
        tex_r.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mapping.outputs["Vector"], tex_r.inputs["Vector"])
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    if nor_path and nor_path.exists():
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = bpy.data.images.load(str(nor_path), check_existing=True)
        tex_n.image.colorspace_settings.name = "Non-Color"
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(mapping.outputs["Vector"], tex_n.inputs["Vector"])
        nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_wet_asphalt_with_markings(width: float, length: float) -> bpy.types.Material:
    """Wet puddle asphalt with composited weathered road paint markings (no floating boxes)."""
    mat = make_pbr_material(
        "ViceWetAsphaltMarked",
        diff_path=ASSETS / "asphalt_01_Diffuse_2k.jpg",
        nor_path=ASSETS / "asphalt_01_nor_gl_2k.jpg",
        rough_path=ASSETS / "asphalt_01_Rough_2k.jpg",
        uv_scale=(5.0, length / 5.0),
        base_tint=(0.42, 0.43, 0.46, 1.0),
        metallic=0.0,
        normal_strength=0.95,
    )
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    rough_tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image and "Rough" in n.image.name), None)

    # Composite road_markings_mask.png onto Base Color across road UV (U=[0..1], V tiled every 24m)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp_mark = nt.nodes.new("ShaderNodeMapping")
    mp_mark.inputs["Scale"].default_value = (1.0, length / 24.0, 1.0)
    nt.links.new(tc.outputs["UV"], mp_mark.inputs["Vector"])

    tex_m = nt.nodes.new("ShaderNodeTexImage")
    tex_m.image = bpy.data.images.load(str(GEN / "road_markings_mask.png"), check_existing=True)
    nt.links.new(mp_mark.outputs["Vector"], tex_m.inputs["Vector"])

    orig_bc_src = bsdf.inputs["Base Color"].links[0].from_socket
    mix_bc = nt.nodes.new("ShaderNodeMix")
    mix_bc.data_type = "RGBA"
    nt.links.new(tex_m.outputs["Alpha"], mix_bc.inputs["Factor"])
    nt.links.new(orig_bc_src, mix_bc.inputs[6])
    nt.links.new(tex_m.outputs["Color"], mix_bc.inputs[7])
    nt.links.new(mix_bc.outputs[2], bsdf.inputs["Base Color"])

    # Multi-scale rain puddle roughness over world Object space -> glossy puddles (0.03) vs damp asphalt (0.52)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 0.08
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.58
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.44
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.56
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])

    mix_r = nt.nodes.new("ShaderNodeMix")
    mix_r.data_type = "FLOAT"
    nt.links.new(ramp.outputs["Color"], mix_r.inputs["Factor"])
    mix_r.inputs[2].default_value = 0.035  # mirror rain pool
    if rough_tex:
        scale_r = nt.nodes.new("ShaderNodeMath")
        scale_r.operation = "MULTIPLY"
        scale_r.inputs[1].default_value = 0.58
        nt.links.new(rough_tex.outputs["Color"], scale_r.inputs[0])
        nt.links.new(scale_r.outputs["Value"], mix_r.inputs[3])
    else:
        mix_r.inputs[3].default_value = 0.46
    nt.links.new(mix_r.outputs[0], bsdf.inputs["Roughness"])
    set_bsdf_input(bsdf, "Coat Weight", 0.52)
    set_bsdf_input(bsdf, "Coat Roughness", 0.04)
    return mat


def make_ocean_material() -> bpy.types.Material:
    """Sparkling sunset Atlantic Ocean shader with dual-scale swell/ripple bump + low reflection Fresnel."""
    mat = bpy.data.materials.new("ViceSunsetOcean")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    set_bsdf_input(bsdf, "Base Color", (0.014, 0.052, 0.078, 1.0))
    set_bsdf_input(bsdf, "Metallic", 0.0)
    set_bsdf_input(bsdf, "Roughness", 0.045)
    set_bsdf_input(bsdf, "IOR", 1.333)
    set_bsdf_input(bsdf, "Coat Weight", 0.30)
    set_bsdf_input(bsdf, "Coat Roughness", 0.04)

    tc = nt.nodes.new("ShaderNodeTexCoord")

    # Swells + cross wind ripples
    n_big = nt.nodes.new("ShaderNodeTexNoise")
    n_big.inputs["Scale"].default_value = 0.14
    n_big.inputs["Detail"].default_value = 4.0
    n_big.inputs["Roughness"].default_value = 0.55
    nt.links.new(tc.outputs["Object"], n_big.inputs["Vector"])

    n_fine = nt.nodes.new("ShaderNodeTexNoise")
    n_fine.inputs["Scale"].default_value = 1.65
    n_fine.inputs["Detail"].default_value = 6.0
    n_fine.inputs["Roughness"].default_value = 0.62
    nt.links.new(tc.outputs["Object"], n_fine.inputs["Vector"])

    add_h = nt.nodes.new("ShaderNodeMath")
    add_h.operation = "ADD"
    nt.links.new(n_big.outputs["Fac"], add_h.inputs[0])

    mul_f = nt.nodes.new("ShaderNodeMath")
    mul_f.operation = "MULTIPLY"
    mul_f.inputs[1].default_value = 0.28
    nt.links.new(n_fine.outputs["Fac"], mul_f.inputs[0])
    nt.links.new(mul_f.outputs["Value"], add_h.inputs[1])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.16
    bump.inputs["Distance"].default_value = 0.22
    nt.links.new(add_h.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_emissive_material(name: str, color: tuple[float, float, float], strength: float) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    set_bsdf_input(bsdf, "Base Color", (*color, 1.0))
    set_bsdf_input(bsdf, "Emission Color", (*color, 1.0))
    set_bsdf_input(bsdf, "Emission Strength", strength)
    set_bsdf_input(bsdf, "Roughness", 0.25)
    return mat


def make_image_sign_material(name: str, img_path: Path, emit_strength: float = 0.18, roughness: float = 0.42) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(img_path), check_existing=True)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emit_strength > 0.0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        set_bsdf_input(bsdf, "Emission Strength", emit_strength)
    set_bsdf_input(bsdf, "Roughness", roughness)
    return mat


def make_skyscraper_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("ViceGlassCurtainWall")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    set_bsdf_input(bsdf, "Metallic", 0.55)
    set_bsdf_input(bsdf, "IOR", 1.52)

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.0, 1.0, 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    t_alb = nt.nodes.new("ShaderNodeTexImage")
    t_alb.image = bpy.data.images.load(str(GEN / "skyscraper_albedo.png"), check_existing=True)
    nt.links.new(mp.outputs["Vector"], t_alb.inputs["Vector"])
    nt.links.new(t_alb.outputs["Color"], bsdf.inputs["Base Color"])

    t_rgh = nt.nodes.new("ShaderNodeTexImage")
    t_rgh.image = bpy.data.images.load(str(GEN / "skyscraper_rough.png"), check_existing=True)
    t_rgh.image.colorspace_settings.name = "Non-Color"
    nt.links.new(mp.outputs["Vector"], t_rgh.inputs["Vector"])
    nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])

    t_em = nt.nodes.new("ShaderNodeTexImage")
    t_em.image = bpy.data.images.load(str(GEN / "skyscraper_emit.png"), check_existing=True)
    nt.links.new(mp.outputs["Vector"], t_em.inputs["Vector"])
    nt.links.new(t_em.outputs["Color"], bsdf.inputs["Emission Color"])
    set_bsdf_input(bsdf, "Emission Strength", 1.85)
    return mat


def add_box(
    name: str,
    loc: tuple[float, float, float],
    size: tuple[float, float, float],
    mat: bpy.types.Material | None = None,
    rot_euler=(0.0, 0.0, 0.0),
    uv_tile: float = 0.25,
    unit_uv: bool = False,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    bm.to_mesh(mesh)
    bm.free()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    sx, sy, sz = max(0.01, size[0]), max(0.01, size[1]), max(0.01, size[2])
    for poly in mesh.polygons:
        n = poly.normal
        for loop_idx in poly.loop_indices:
            co = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            if unit_uv:
                if abs(n.z) > 0.7:
                    u, v = co.x / sx + 0.5, co.y / sy + 0.5
                elif abs(n.x) > 0.7:
                    u, v = co.y / sy + 0.5, co.z / sz + 0.5
                else:
                    u, v = co.x / sx + 0.5, co.z / sz + 0.5
            else:
                if abs(n.z) > 0.7:
                    u, v = co.x * uv_tile, co.y * uv_tile
                elif abs(n.x) > 0.7:
                    u, v = co.y * uv_tile, co.z * uv_tile
                else:
                    u, v = co.x * uv_tile, co.z * uv_tile
            uv_layer.data[loop_idx].uv = (u, v)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot_euler
    if mat:
        obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def add_plane(
    name: str,
    loc: tuple[float, float, float],
    size: tuple[float, float],
    mat: bpy.types.Material,
    subdiv_x: int = 1,
    subdiv_y: int = 1,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=subdiv_x, y_segments=subdiv_y, size=0.5)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
    bm.to_mesh(mesh)
    bm.free()
    uv = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            uv.data[li].uv = ((co.x / max(1.0, size[0])) + 0.5, (co.y / max(1.0, size[1])) + 0.5)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.data.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def load_model_prototype(
    model_name: str,
    gltf_path: Path,
    offset: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot_z: float = 0.0,
    scale: float = 1.0,
    roughness_override: float | None = None,
) -> bpy.types.Collection:
    """Import a glTF asset once into an unlinked prototype Collection for fast GPU instancing."""
    proto_col = bpy.data.collections.new(f"Proto_{model_name}")
    before_objs = set(bpy.data.objects)
    before_mats = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(gltf_path))
    imported = [o for o in bpy.data.objects if o not in before_objs]
    new_mats = [m for m in bpy.data.materials if m not in before_mats]

    root = bpy.data.objects.new(f"ProtoRoot_{model_name}", None)
    proto_col.objects.link(root)
    root.location = offset
    root.rotation_euler = (0.0, 0.0, rot_z)
    root.scale = (scale, scale, scale)

    for o in list(imported):
        if o.name.startswith("Icosphere"):
            imported.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        for c in list(o.users_collection):
            c.objects.unlink(o)
        proto_col.objects.link(o)
        if o.parent is None:
            o.parent = root

    if roughness_override is not None:
        for m in new_mats:
            if m.use_nodes:
                bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if bsdf:
                    set_bsdf_input(bsdf, "Roughness", roughness_override)
    return proto_col


def spawn_instance(
    proto_col: bpy.types.Collection,
    name: str,
    loc: tuple[float, float, float],
    rot_z: float = 0.0,
    scale: float | tuple[float, float, float] = 1.0,
) -> bpy.types.Object:
    inst = bpy.data.objects.new(name, None)
    inst.instance_type = "COLLECTION"
    inst.instance_collection = proto_col
    inst.location = loc
    inst.rotation_euler = (0.0, 0.0, rot_z)
    if isinstance(scale, (int, float)):
        inst.scale = (float(scale), float(scale), float(scale))
    else:
        inst.scale = scale
    bpy.context.scene.collection.objects.link(inst)
    return inst


def build_realistic_palm_prototype(trunk_mat: bpy.types.Material, frond_mat: bpy.types.Material) -> tuple[bpy.types.Mesh, bpy.types.Mesh]:
    """Curved fibrous palm trunk + clusters + 18 feather-split pinnate drooping fronds."""
    bm_t = bmesh.new()
    segs, r_segs = 18, 12
    height = 9.2
    rings = []
    for s in range(segs + 1):
        t = s / segs
        cx = math.sin(t * 1.45) * 0.92
        rad = 0.25 * (1.0 - 0.56 * t) * (1.05 if s % 2 == 0 else 0.92)
        ring = []
        for r in range(r_segs):
            a = (r / r_segs) * 2.0 * math.pi
            ring.append(bm_t.verts.new((cx + math.cos(a) * rad, math.sin(a) * rad, t * height)))
        rings.append(ring)
    for s in range(segs):
        for r in range(r_segs):
            nr = (r + 1) % r_segs
            bm_t.faces.new((rings[s][r], rings[s][nr], rings[s + 1][nr], rings[s + 1][r]))

    # Add 5 coconuts clustered beneath crown
    top_x = math.sin(1.45) * 0.92
    for ci in range(5):
        ca = ci * (2.0 * math.pi / 5.0)
        coco = bmesh.ops.create_icosphere(bm_t, subdivisions=1, radius=0.14)
        for v in coco["verts"]:
            v.co += Vector((top_x + math.cos(ca) * 0.16, math.sin(ca) * 0.16, height - 0.18))

    uv_t = bm_t.loops.layers.uv.new("UVMap")
    for f in bm_t.faces:
        for lp in f.loops:
            lp[uv_t].uv = (lp.vert.co.x * 1.5, lp.vert.co.z * 0.4)

    t_mesh = bpy.data.meshes.new("PalmTrunkPinnate")
    bm_t.to_mesh(t_mesh)
    bm_t.free()
    for p in t_mesh.polygons:
        p.use_smooth = True
    t_mesh.materials.append(trunk_mat)

    # 18 Feather-split pinnate fronds (real split leaflets!)
    bm_f = bmesh.new()
    for k in range(18):
        tier = k % 3
        ang = k * (2.0 * math.pi / 18.0) + tier * 0.18
        ca, sa = math.cos(ang), math.sin(ang)
        rx, ry = -sa, ca  # perpendicular lateral vector
        pitch = 0.52 if tier == 0 else (0.16 if tier == 1 else -0.22)
        frond_len = 3.25 - tier * 0.22
        spine_pts = []
        steps = 12
        for j in range(steps + 1):
            u = j / steps
            dist = 0.10 + u * frond_len
            dz = math.sin(u * 1.35) * 0.85 - (u * u) * (1.42 - pitch)
            spine_pts.append(Vector((top_x + ca * dist, sa * dist, height + 0.12 + dz)))

        # Build thin central stem
        for j in range(steps):
            p0, p1 = spine_pts[j], spine_pts[j + 1]
            v0 = bm_f.verts.new(p0 + Vector((-rx * 0.02, -ry * 0.02, 0.0)))
            v1 = bm_f.verts.new(p0 + Vector((rx * 0.02, ry * 0.02, 0.0)))
            v2 = bm_f.verts.new(p1 + Vector((rx * 0.014, ry * 0.014, 0.0)))
            v3 = bm_f.verts.new(p1 + Vector((-rx * 0.014, -ry * 0.014, 0.0)))
            bm_f.faces.new((v0, v1, v2, v3))

        # Split individual drooping leaflets along both sides of the spine!
        for j in range(1, steps):
            u = j / steps
            base = spine_pts[j]
            fwd = (spine_pts[j + 1] - spine_pts[j - 1]).normalized()
            l_len = (0.34 + 0.58 * math.sin(u * math.pi)) * (1.0 - 0.18 * u)
            for side in (-1.0, 1.0):
                side_v = Vector((rx * side, ry * side, 0.0))
                dir_out = (side_v * 0.84 + fwd * 0.42 + Vector((0, 0, -0.24))).normalized()
                mid = base + dir_out * (l_len * 0.55) + Vector((0, 0, -0.05))
                tip = base + dir_out * l_len + Vector((0, 0, -0.22))
                w0 = fwd * 0.055
                w1 = fwd * 0.040
                a0 = bm_f.verts.new(base - w0)
                b0 = bm_f.verts.new(base + w0)
                a1 = bm_f.verts.new(mid - w1)
                b1 = bm_f.verts.new(mid + w1)
                tp = bm_f.verts.new(tip)
                bm_f.faces.new((a0, b0, b1, a1))
                bm_f.faces.new((a1, b1, tp))

    f_mesh = bpy.data.meshes.new("PalmFrondPinnate")
    bm_f.to_mesh(f_mesh)
    bm_f.free()
    for p in f_mesh.polygons:
        p.use_smooth = True
    f_mesh.materials.append(frond_mat)
    return t_mesh, f_mesh


def point_bone_world(arm_obj: bpy.types.Object, bone_name: str, world_dir: Vector) -> None:
    pb = arm_obj.pose.bones.get(bone_name)
    if not pb:
        return
    bpy.context.view_layer.update()
    arm_rot_inv = arm_obj.matrix_world.to_3x3().inverted()
    target_arm_dir = (arm_rot_inv @ world_dir).normalized()
    cur_arm_dir = (pb.matrix.to_3x3() @ Vector((0, 1, 0))).normalized()
    rot_diff = cur_arm_dir.rotation_difference(target_arm_dir)
    pb.rotation_mode = "QUATERNION"
    new_bone_mat = rot_diff.to_matrix() @ pb.matrix.to_3x3()
    parent_mat = pb.parent.matrix.to_3x3() if pb.parent else Matrix.Identity(3)
    rest_local = pb.bone.matrix_local.to_3x3()
    if pb.parent:
        rest_local = pb.parent.bone.matrix_local.to_3x3().inverted() @ rest_local
    pb.rotation_quaternion = (parent_mat @ rest_local).inverted().to_quaternion() @ new_bone_mat.to_quaternion()
    bpy.context.view_layer.update()


def tint_material_hsv(mat: bpy.types.Material | None, hue: float = 0.5, sat: float = 1.0, val: float = 1.0) -> None:
    if not mat or not mat.use_nodes:
        return
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not bsdf:
        return
    bc = bsdf.inputs["Base Color"]
    if bc.is_linked:
        src = bc.links[0].from_socket
        nt.links.remove(bc.links[0])
        hsv = nt.nodes.new("ShaderNodeHueSaturation")
        hsv.inputs["Hue"].default_value = hue
        hsv.inputs["Saturation"].default_value = sat
        hsv.inputs["Value"].default_value = val
        nt.links.new(src, hsv.inputs["Color"])
        nt.links.new(hsv.outputs["Color"], bc)
    else:
        c = bc.default_value
        bc.default_value = (c[0] * val, c[1] * val, c[2] * val, c[3])


def spawn_ferrari(
    rig_name: str,
    paint_color: tuple[float, float, float],
    open_targa: bool = False,
    with_driver: bool = False,
    with_headlights: bool = False,
) -> tuple[bpy.types.Object, list[bpy.types.Object], bpy.types.Object | None, bpy.types.Object | None]:
    before = set(bpy.data.objects)
    before_mats = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(ASSETS / "ferrari.glb"))
    imported = [o for o in bpy.data.objects if o not in before]
    new_mats = [m for m in bpy.data.materials if m not in before_mats]

    for o in list(imported):
        if o.name.startswith("Icosphere"):
            imported.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)

    rig = bpy.data.objects.new(rig_name, None)
    bpy.context.scene.collection.objects.link(rig)
    for o in imported:
        if o.parent is None:
            o.parent = rig

    for m in new_mats:
        if not m.use_nodes:
            continue
        bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue
        if m.name.startswith("Body_Color"):
            set_bsdf_input(bsdf, "Base Color", (*paint_color, 1.0))
            set_bsdf_input(bsdf, "Metallic", 0.86)
            set_bsdf_input(bsdf, "Roughness", 0.12)
            set_bsdf_input(bsdf, "Coat Weight", 1.0)
            set_bsdf_input(bsdf, "Coat Roughness", 0.025)
        elif m.name.startswith("Glass_Gray"):
            set_bsdf_input(bsdf, "Base Color", (0.94, 0.97, 0.99, 1.0))
            set_bsdf_input(bsdf, "Metallic", 0.0)
            set_bsdf_input(bsdf, "Roughness", 0.015)
            set_bsdf_input(bsdf, "IOR", 1.48)
            set_bsdf_input(bsdf, "Transmission Weight", 0.97)
            set_bsdf_input(bsdf, "Alpha", 0.22)
        elif m.name.startswith("Taillight_Glass"):
            set_bsdf_input(bsdf, "Base Color", (1.0, 0.05, 0.10, 1.0))
            set_bsdf_input(bsdf, "Emission Color", (1.0, 0.06, 0.12, 1.0))
            set_bsdf_input(bsdf, "Emission Strength", 13.0)
        elif m.name.startswith(("Projector_Glass", "Turn_Signal_LED")):
            set_bsdf_input(bsdf, "Base Color", (0.95, 0.98, 1.0, 1.0))
            set_bsdf_input(bsdf, "Emission Color", (0.96, 0.98, 1.0, 1.0))
            set_bsdf_input(bsdf, "Emission Strength", 16.0)

    if open_targa:
        for obj in imported:
            if obj.type == "MESH" and (obj.name.startswith("body") or obj.name.startswith("glass")):
                me = obj.data
                bpy.context.view_layer.update()
                mw = obj.matrix_world
                rem = [
                    p.index
                    for p in me.polygons
                    if -0.62 < (mw @ p.center).x < 0.62
                    and -0.45 < (mw @ p.center).y < 0.22
                    and (mw @ p.center).z > 1.07
                ]
                if rem:
                    bm = bmesh.new()
                    bm.from_mesh(me)
                    bm.faces.ensure_lookup_table()
                    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in rem if i < len(bm.faces)], context="FACES")
                    bm.to_mesh(me)
                    bm.free()

    wheels = [o for o in imported if o.name.startswith(("wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"))]

    if with_headlights:
        for hx in (-0.68, 0.68):
            sp_d = bpy.data.lights.new(f"{rig_name}_HeadSpot", type="SPOT")
            sp_d.energy = 1400.0
            sp_d.spot_size = math.radians(48.0)
            sp_d.spot_blend = 0.45
            sp_d.color = (0.94, 0.97, 1.0)
            sp = bpy.data.objects.new(f"{rig_name}_HeadSpot", sp_d)
            bpy.context.scene.collection.objects.link(sp)
            sp.parent = rig
            sp.location = (hx, 1.95, 0.62)
            sp.rotation_euler = (math.radians(80.0), 0.0, 0.0)

    arm_obj = None
    head_target = None
    if with_driver:
        before_d = set(bpy.data.objects)
        before_dm = set(bpy.data.materials)
        bpy.ops.import_scene.gltf(filepath=str(ASSETS / "readyplayer.me.glb"))
        d_objs = [o for o in bpy.data.objects if o not in before_d]
        d_mats = [m for m in bpy.data.materials if m not in before_dm]
        for o in list(d_objs):
            if o.name.startswith("Icosphere"):
                d_objs.remove(o)
                bpy.data.objects.remove(o, do_unlink=True)

        arm_obj = next(o for o in d_objs if o.type == "ARMATURE")
        arm_obj.parent = rig
        arm_obj.rotation_mode = "XYZ"
        arm_obj.rotation_euler = (0.0, 0.0, math.pi)
        arm_obj.scale = (0.92, 0.92, 0.92)
        arm_obj.location = (-0.35, -0.22, -0.48)
        bpy.context.view_layer.update()

        point_bone_world(arm_obj, "Spine", Vector((0.0, -0.18, 0.98)))
        point_bone_world(arm_obj, "Spine1", Vector((0.0, -0.14, 0.99)))
        point_bone_world(arm_obj, "LeftUpLeg", Vector((-0.05, 0.96, 0.22)))
        point_bone_world(arm_obj, "LeftLeg", Vector((0.0, 0.45, -0.89)))
        point_bone_world(arm_obj, "RightUpLeg", Vector((0.05, 0.96, 0.22)))
        point_bone_world(arm_obj, "RightLeg", Vector((0.0, 0.45, -0.89)))
        point_bone_world(arm_obj, "LeftArm", Vector((0.04, 0.72, -0.68)))
        point_bone_world(arm_obj, "LeftForeArm", Vector((-0.02, 0.92, 0.38)))
        point_bone_world(arm_obj, "RightArm", Vector((-0.04, 0.72, -0.68)))
        point_bone_world(arm_obj, "RightForeArm", Vector((0.02, 0.92, 0.38)))

        head_target = pd.apply_photoreal_driver(rig, arm_obj, d_objs, d_mats)

        # Warm golden front-left cockpit face fill + rim so scanned pores/stubble/hair read cleanly in Shot 2
        cab_d = bpy.data.lights.new("CabinFaceFill", type="AREA")
        cab_d.energy = 20.0
        cab_d.size = 0.85
        cab_d.color = (1.0, 0.85, 0.72)
        cab = bpy.data.objects.new("CabinFaceFill", cab_d)
        bpy.context.scene.collection.objects.link(cab)
        cab.parent = rig
        cab.location = (-0.95, 0.95, 1.38)
        cab.rotation_euler = (head_target.location - cab.location).to_track_quat("-Z", "Y").to_euler()

    return rig, wheels, arm_obj, head_target


def build_lifeguard_tower(loc: tuple[float, float, float], rot_z: float = 0.0) -> None:
    """Detailed painted wooden Miami Beach Ocean Guard tower on stilts."""
    m_wood_teal = make_pbr_material("LGTeal", base_tint=(0.12, 0.62, 0.66, 1.0), roughness_val=0.45)
    m_wood_white = make_pbr_material("LGWhite", base_tint=(0.90, 0.89, 0.86, 1.0), roughness_val=0.42)
    m_roof_coral = make_pbr_material("LGCoralRoof", base_tint=(0.82, 0.30, 0.28, 1.0), roughness_val=0.52)
    m_glass = make_pbr_material("LGGlass", base_tint=(0.10, 0.18, 0.22, 1.0), roughness_val=0.06, metallic=0.1)
    m_red_flag = make_pbr_material("LGFlag", base_tint=(0.88, 0.08, 0.10, 1.0), roughness_val=0.55)

    px, py, pz = loc
    root = bpy.data.objects.new("MiamiLifeguardTower", None)
    bpy.context.scene.collection.objects.link(root)
    root.location = (px, py, pz)
    root.rotation_euler = (0.0, 0.0, rot_z)

    def part(nm: str, l: tuple[float, float, float], sz: tuple[float, float, float], mat, rot=(0.0, 0.0, 0.0)):
        o = add_box(nm, l, sz, mat, rot_euler=rot)
        o.parent = root
        return o

    # 4 corner timber stilts
    for sx in (-1.35, 1.35):
        for sy in (-1.35, 1.35):
            part(f"LGStilt_{sx}_{sy}", (sx, sy, 1.3), (0.18, 0.18, 2.8), m_wood_white)
    # Diagonal X-bracing under deck
    part("LGDeckBase", (0.0, 0.0, 2.45), (3.4, 3.6, 0.22), m_wood_white)
    # Porch guardrail
    part("LGRailFront", (0.0, -1.68, 3.05), (3.3, 0.10, 0.10), m_wood_white)
    for rx in (-1.55, -0.78, 0.0, 0.78, 1.55):
        part(f"LGPost_{rx}", (rx, -1.68, 2.75), (0.09, 0.09, 0.65), m_wood_white)
    # Cabin body
    part("LGCabinLow", (0.0, 0.25, 3.25), (2.7, 2.5, 1.45), m_wood_teal)
    part("LGCabinGlass", (0.0, 0.25, 4.15), (2.52, 2.35, 0.85), m_glass)
    for cx in (-1.28, 1.28):
        for cy in (-0.95, 1.45):
            part(f"LGMullion_{cx}_{cy}", (cx, cy, 4.15), (0.14, 0.14, 0.92), m_wood_white)
    # Pitched roof + overhang
    part("LGRoofL", (-0.85, 0.20, 4.92), (2.1, 3.2, 0.14), m_roof_coral, rot=(0.0, -0.34, 0.0))
    part("LGRoofR", (0.85, 0.20, 4.92), (2.1, 3.2, 0.14), m_roof_coral, rot=(0.0, 0.34, 0.0))
    # Beach access stairs facing sand (+X)
    for si in range(7):
        step_x = 1.65 + (6 - si) * 0.32
        step_z = 0.32 * (si + 1)
        part(f"LGStep_{si}", (step_x, -0.5, step_z), (0.28, 1.1, 0.08), m_wood_white)
    # Red flag pole
    part("LGFlagPole", (0.0, 0.2, 5.75), (0.06, 0.06, 1.5), m_wood_white)
    part("LGFlagCloth", (0.35, 0.2, 6.25), (0.68, 0.03, 0.38), m_red_flag)


def build_motor_yacht(name: str, loc: tuple[float, float, float], yaw: float) -> None:
    """Clean sculpted motor yacht floating on the glowing sunset bay."""
    m_hull = make_pbr_material(f"{name}_Hull", base_tint=(0.93, 0.94, 0.96, 1.0), roughness_val=0.14)
    m_stripe = make_pbr_material(f"{name}_Stripe", base_tint=(0.05, 0.10, 0.20, 1.0), roughness_val=0.18)
    m_glass = make_pbr_material(f"{name}_Glass", base_tint=(0.02, 0.04, 0.07, 1.0), roughness_val=0.05, metallic=0.2)
    m_cabin = make_emissive_material(f"{name}_CabWarm", (1.0, 0.72, 0.38), 6.0)
    m_teak = make_pbr_material(f"{name}_Teak", base_tint=(0.48, 0.30, 0.16, 1.0), roughness_val=0.45)

    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    root.location = loc
    root.rotation_euler = (0.0, 0.0, yaw)

    def yp(nm: str, l: tuple[float, float, float], sz: tuple[float, float, float], mat, rot=(0.0, 0.0, 0.0)):
        o = add_box(nm, l, sz, mat, rot_euler=rot)
        o.parent = root
        return o

    yp(f"{name}_HullMain", (0.0, 0.0, 0.65), (4.2, 16.5, 1.6), m_hull)
    yp(f"{name}_Bow", (0.0, 10.2, 0.78), (2.4, 5.2, 1.45), m_hull, rot=(-0.08, 0.0, 0.0))
    yp(f"{name}_NavyLine", (0.0, 0.2, 0.92), (4.28, 15.8, 0.28), m_stripe)
    yp(f"{name}_Deck", (0.0, -0.4, 1.50), (3.8, 14.8, 0.12), m_teak)
    yp(f"{name}_Super", (0.0, -0.8, 2.35), (3.2, 8.8, 1.55), m_hull)
    yp(f"{name}_Win", (0.0, -0.5, 2.42), (3.26, 7.2, 0.72), m_glass)
    yp(f"{name}_Bridge", (0.0, -1.6, 3.55), (2.6, 4.4, 0.85), m_hull)
    yp(f"{name}_Mast", (0.0, -1.8, 4.95), (0.14, 0.14, 2.6), m_hull)
    yp(f"{name}_CabGlow", (0.0, -3.5, 2.35), (2.7, 1.6, 0.52), m_cabin)


def build_scene(fps: int = 24, total_frames: int = 192) -> list[int]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = total_frames
    scene.render.fps = fps

    # 1. Cycles RTX 4050 OPTIX Full-HD 1920x1080 16:9 + AgX
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    for dev in prefs.devices:
        dev.use = dev.type in ("OPTIX", "CUDA")
    scene.cycles.device = "GPU"
    scene.cycles.samples = 24
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPTIX"
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 6
    scene.render.use_motion_blur = True
    scene.render.motion_blur_shutter = 0.25
    scene.render.use_persistent_data = True

    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.28

    # 2. Pure-sky 4K sunset HDRI (belfast_sunset_puresky_4k.hdr -> richer golden-amber & violet twilight tones!)
    world = bpy.data.worlds.new("VicePureSunsetWorld")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    tc_w = wn.new("ShaderNodeTexCoord")
    mp_w = wn.new("ShaderNodeMapping")
    mp_w.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(-115.0))
    env_w = wn.new("ShaderNodeTexEnvironment")
    env_w.image = bpy.data.images.load(str(ASSETS / "belfast_sunset_puresky_4k.hdr"))
    bg_w = wn.new("ShaderNodeBackground")
    bg_w.inputs["Strength"].default_value = 0.85
    out_w = wn.new("ShaderNodeOutputWorld")
    wl.new(tc_w.outputs["Generated"], mp_w.inputs["Vector"])
    wl.new(mp_w.outputs["Vector"], env_w.inputs["Vector"])
    wl.new(env_w.outputs["Color"], bg_w.inputs["Color"])
    wl.new(bg_w.outputs["Background"], out_w.inputs["Surface"])

    # Warm golden low sunset directional sun
    sun_d = bpy.data.lights.new("SunsetKey", type="SUN")
    sun_d.energy = 2.8
    sun_d.angle = math.radians(2.8)
    sun_d.color = (1.0, 0.60, 0.34)
    sun = bpy.data.objects.new("SunsetKey", sun_d)
    scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(79.0), 0.0, math.radians(-28.0))

    # 3. Atmospheric Mist Pass + Compositor Fog Glow + Golden Sunset Depth Haze (NO black letterbox bars!)
    bpy.context.view_layer.use_pass_mist = True
    world.mist_settings.start = 42.0
    world.mist_settings.depth = 310.0
    world.mist_settings.falloff = "QUADRATIC"

    ng = bpy.data.node_groups.new("CinemaComp", "CompositorNodeTree")
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ng
    cn = ng.nodes
    cl = ng.links
    rl = cn.new("CompositorNodeRLayers")

    glare = cn.new("CompositorNodeGlare")
    glare.inputs["Type"].default_value = "Fog Glow"
    glare.inputs["Quality"].default_value = "High"
    glare.inputs["Threshold"].default_value = 1.45
    glare.inputs["Strength"].default_value = 0.34
    glare.inputs["Size"].default_value = 8

    # Gentle atmospheric peach-amber haze over distant horizons (Factor = Mist * 0.16)
    m_mul = cn.new("ShaderNodeMath")
    m_mul.operation = "MULTIPLY"
    m_mul.inputs[1].default_value = 0.16
    cl.new(rl.outputs["Mist"], m_mul.inputs[0])

    mist_mix = cn.new("ShaderNodeMix")
    mist_mix.data_type = "RGBA"
    mist_mix.inputs[7].default_value = (0.88, 0.44, 0.36, 1.0)
    cl.new(m_mul.outputs["Value"], mist_mix.inputs[0])
    cl.new(glare.outputs["Image"], mist_mix.inputs[6])

    comp_out = cn.new("NodeGroupOutput")
    cl.new(rl.outputs["Image"], glare.inputs["Image"])
    cl.new(mist_mix.outputs[2], comp_out.inputs["Image"])

    bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"

    # 4. Materials
    m_road = make_wet_asphalt_with_markings(19.0, 420.0)
    m_sidewalk = make_pbr_material(
        "ViceBrickSidewalk",
        ASSETS / "brick_pavement_02_Diffuse_2k.jpg",
        ASSETS / "brick_pavement_02_nor_gl_2k.jpg",
        ASSETS / "brick_pavement_02_Rough_2k.jpg",
        uv_scale=(2.8, 120.0),
        base_tint=(0.82, 0.76, 0.72, 1.0),
        normal_strength=0.75,
    )
    m_curb = make_pbr_material(
        "ViceConcreteCurb",
        ASSETS / "brushed_concrete_03_Diffuse_2k.jpg",
        ASSETS / "brushed_concrete_03_nor_gl_2k.jpg",
        ASSETS / "brushed_concrete_03_Rough_2k.jpg",
        uv_scale=(1.0, 20.0),
        base_tint=(0.76, 0.74, 0.70, 1.0),
    )
    m_sand = make_pbr_material(
        "ViceGoldenSand",
        ASSETS / "coast_sand_01_Diffuse_2k.jpg",
        ASSETS / "coast_sand_01_nor_gl_2k.jpg",
        ASSETS / "coast_sand_01_Rough_2k.jpg",
        uv_scale=(12.0, 68.0),
        base_tint=(1.0, 0.88, 0.72, 1.0),
        normal_strength=0.95,
    )
    m_ocean = make_ocean_material()
    m_foam = make_pbr_material("SurfFoam", base_tint=(0.90, 0.94, 0.96, 1.0), roughness_val=0.45)
    m_trunk = make_pbr_material(
        "VicePalmBark",
        ASSETS / "bark_brown_01_Diffuse_2k.jpg",
        ASSETS / "bark_brown_01_nor_gl_2k.jpg",
        ASSETS / "bark_brown_01_Rough_2k.jpg",
        uv_scale=(1.5, 4.0),
        base_tint=(0.85, 0.78, 0.70, 1.0),
    )
    m_frond = make_pbr_material(
        "VicePalmFrondSSS",
        base_tint=(0.14, 0.28, 0.08, 1.0),
        roughness_val=0.38,
        subsurface=0.38,
    )
    m_skyglass = make_skyscraper_material()
    m_hotel_win = make_image_sign_material("HotelWarmWindows", GEN / "hotel_windows_emit.png", emit_strength=0.65, roughness=0.14)
    m_marquee_sign = make_image_sign_material("HotelMarqueeSign", GEN / "hotel_neon_signs.png", emit_strength=1.45, roughness=0.22)
    m_hw_ocean = make_image_sign_material("HighwaySignOcean", GEN / "highway_sign_ocean.png", emit_strength=0.10, roughness=0.46)
    m_hw_bay = make_image_sign_material("HighwaySignBay", GEN / "highway_sign_bay.png", emit_strength=0.10, roughness=0.46)
    m_steel = make_pbr_material("DarkBrushedSteel", base_tint=(0.16, 0.18, 0.22, 1.0), metallic=0.88, roughness_val=0.32)
    m_black_lamp = make_pbr_material("LampHousing", base_tint=(0.06, 0.06, 0.07, 1.0), metallic=0.85, roughness_val=0.30)
    m_pink = make_emissive_material("NeonPink", (1.0, 0.16, 0.56), 9.0)
    m_cyan = make_emissive_material("NeonCyan", (0.10, 0.88, 1.0), 8.5)
    m_amber = make_emissive_material("WarmAmber", (1.0, 0.72, 0.34), 6.5)
    m_green_sig = make_emissive_material("TrafficGreen", (0.12, 1.0, 0.42), 14.0)

    # 5. Ground: Seamless Wet Rain-Puddle Boulevard + Brick Sidewalks + Raised Curbs + Golden Beach + Ocean
    add_plane("ViceWetRoad", (0.0, 80.0, 0.0), (19.0, 420.0), m_road, subdiv_x=4, subdiv_y=28)
    add_box("CurbL", (-9.75, 80.0, 0.09), (0.50, 420.0, 0.18), m_curb)
    add_box("CurbR", (9.75, 80.0, 0.09), (0.50, 420.0, 0.18), m_curb)
    add_plane("BrickSidewalkL", (-15.0, 80.0, 0.14), (10.0, 420.0), m_sidewalk)
    add_plane("BrickPromenadeR", (14.5, 80.0, 0.14), (9.0, 420.0), m_sidewalk)
    add_box("SeawallLowR", (19.0, 80.0, 0.30), (0.45, 420.0, 0.46), m_curb)

    # Sculpted golden sandy beach sloping toward shoreline + white surf foam ribbon + sparkling sunset ocean
    add_plane("GoldenBeach", (28.5, 85.0, -0.02), (19.0, 440.0), m_sand, subdiv_x=4, subdiv_y=12)
    add_plane("ShoreFoam", (38.2, 100.0, -0.14), (3.8, 480.0), m_foam)
    add_plane("SunsetOcean", (265.0, 140.0, -0.20), (460.0, 680.0), m_ocean, subdiv_x=24, subdiv_y=36)

    # 6. Load 13 Poly Haven CC0 Prototypes once into hidden instance collections
    p_apt = load_model_prototype("modular_urban_apartments_facade", MODELS / "modular_urban_apartments_facade" / "modular_urban_apartments_facade.gltf", offset=(0.0, -1.2, 2.0), rot_z=math.pi / 2.0)
    p_tree1 = load_model_prototype("island_tree_01", MODELS / "island_tree_01" / "island_tree_01.gltf")
    p_tree2 = load_model_prototype("island_tree_02", MODELS / "island_tree_02" / "island_tree_02.gltf")
    p_shrub = load_model_prototype("shrub_01", MODELS / "shrub_01" / "shrub_01.gltf")
    p_fern = load_model_prototype("fern_02", MODELS / "fern_02" / "fern_02.gltf")
    p_planter = load_model_prototype("planter_box_01", MODELS / "planter_box_01" / "planter_box_01.gltf")
    p_lamp1 = load_model_prototype("street_lamp_01", MODELS / "street_lamp_01" / "street_lamp_01.gltf")
    p_cafe = load_model_prototype("outdoor_table_chair_set_01", MODELS / "outdoor_table_chair_set_01" / "outdoor_table_chair_set_01.gltf")
    p_bench = load_model_prototype("modular_street_seating", MODELS / "modular_street_seating" / "modular_street_seating.gltf")
    p_hydrant = load_model_prototype("fire_hydrant", MODELS / "fire_hydrant" / "fire_hydrant.gltf")
    p_trash = load_model_prototype("metal_trash_can", MODELS / "metal_trash_can" / "metal_trash_can.gltf")
    p_rocks = load_model_prototype("coast_rocks_01", ASSETS / "coast_rocks_01" / "coast_rocks_01.gltf")
    p_ped = load_model_prototype("ped_michelle", ASSETS / "Michelle.glb", offset=(0.0, 0.0, 0.66), scale=0.66)

    # 7. Left Streetscape: Real Photogrammetry Apartments + Lit Interiors + Cafés + Pedestrians + Downtown Towers
    for ai, ay in enumerate((-88.0, -36.0, 16.0, 68.0, 120.0, 172.0)):
        spawn_instance(p_apt, f"OceanApt_{ai}", (-19.2, ay, 0.14), rot_z=0.0, scale=(1.0, 1.0, 1.0))
        # Warm lit glass interior backing plane deeply recessed behind apartment facade windows
        add_box(f"AptInteriorGlow_{ai}", (-24.6, ay, 7.6), (0.2, 48.0, 13.8), m_hotel_win, unit_uv=True)
        # Art-Deco vertical neon crown fins + boutique hotel marquee signs
        add_box(f"ArtDecoFinA_{ai}", (-19.1, ay - 12.0, 18.2), (0.35, 0.55, 4.2), m_pink if ai % 2 == 0 else m_cyan)
        add_box(f"ArtDecoFinB_{ai}", (-19.1, ay + 12.0, 17.6), (0.35, 0.55, 3.6), m_cyan if ai % 2 == 0 else m_pink)
        add_box(f"BoutiqueMarquee_{ai}", (-18.6, ay, 4.4), (0.18, 9.6, 1.85), m_marquee_sign, unit_uv=True)

    # Vibrant sidewalk cafés, planters, hydrants, trash bins & pedestrians along Ocean Drive sidewalk (x in [-17.5, -10.5])
    rng = random.Random(2026)
    for ci, cy in enumerate(range(-70, 165, 16)):
        spawn_instance(p_cafe, f"CafeSet_{ci}", (-16.2, float(cy), 0.14), rot_z=rng.uniform(-0.18, 0.18), scale=1.05)
        spawn_instance(p_planter, f"Planter_{ci}", (-15.0, float(cy) + 3.2, 0.14), rot_z=math.pi / 2.0, scale=1.3)
        spawn_instance(p_fern, f"CafeFern_{ci}", (-15.0, float(cy) + 3.2, 0.62), rot_z=rng.uniform(0, 6.2), scale=0.85)
        if ci % 2 == 0:
            spawn_instance(p_hydrant, f"Hydrant_{ci}", (-10.8, float(cy) + 5.0, 0.14), rot_z=0.0, scale=1.05)
        else:
            spawn_instance(p_trash, f"TrashCan_{ci}", (-11.0, float(cy) - 4.0, 0.14), rot_z=math.pi / 2.0, scale=1.0)
        if ci % 3 == 0:
            spawn_instance(p_ped, f"SidewalkPed_{ci}", (-13.6 + rng.uniform(-0.6, 0.6), float(cy) + 6.0, 0.14), rot_z=rng.uniform(0.2, 2.8), scale=1.0)

    # Downtown Glass Skyscrapers behind Ocean Drive hotels (x in [-72, -46])
    y_sky = -90.0
    si = 0
    while y_sky < 210.0:
        sw = rng.uniform(18.0, 26.0)
        sd = rng.uniform(18.0, 24.0)
        sh = rng.uniform(52.0, 96.0)
        sx = -(46.0 + sw * 0.5)
        add_box(f"DTower_{si}", (sx, y_sky, sh * 0.5), (sw, sd, sh), m_skyglass, unit_uv=True)
        th = sh * 0.18
        add_box(f"DTowerTop_{si}", (sx, y_sky, sh + th * 0.5), (sw * 0.64, sd * 0.64, th), m_skyglass, unit_uv=True)
        add_box(f"DTowerBeacon_{si}", (sx, y_sky, sh + th + 0.35), (sw * 0.66, sd * 0.66, 0.45), m_cyan if si % 2 else m_pink)
        y_sky += sd + rng.uniform(6.0, 11.0)
        si += 1

    # Distant Bay Island Skyline (+X, +Y across sunset ocean bay)
    add_box("BayIslandLand", (165.0, 200.0, -0.9), (175.0, 150.0, 3.0), m_steel)
    for ii, (ix, iy, iw, idp, ih) in enumerate([
        (145.0, 152.0, 22.0, 22.0, 62.0),
        (168.0, 185.0, 24.0, 24.0, 86.0),
        (142.0, 222.0, 26.0, 26.0, 102.0),
        (185.0, 242.0, 24.0, 22.0, 72.0),
    ]):
        add_box(f"IslandGlass_{ii}", (ix, iy, ih * 0.5), (iw, idp, ih), m_skyglass, unit_uv=True)
        add_box(f"IslandCrown_{ii}", (ix, iy, ih - 1.0), (iw * 0.88, idp * 0.88, 0.65), m_cyan if ii % 2 else m_pink)

    # Illuminated Twin-Tower Cable-Stayed Bay Bridge (y = +145)
    by = 145.0
    add_box("BridgeDeck", (92.0, by, 5.2), (146.0, 7.2, 1.5), m_steel)
    add_box("BridgeAbutment", (21.5, by, 2.5), (4.0, 7.4, 6.2), m_steel)
    for b_idx, px in enumerate((56.0, 118.0)):
        add_box(f"PylonL_{b_idx}", (px, by - 3.0, 19.5), (2.2, 2.2, 42.0), m_steel)
        add_box(f"PylonR_{b_idx}", (px, by + 3.0, 19.5), (2.2, 2.2, 42.0), m_steel)
        add_box(f"PylonCross_{b_idx}", (px, by, 33.0), (1.8, 7.6, 2.2), m_steel)
        add_box(f"PylonBeacon_{b_idx}", (px, by, 40.0), (2.4, 7.4, 0.7), m_pink)
        for off in (-26.0, -18.0, -9.0, 9.0, 18.0, 26.0):
            dx, dz = off, -32.0
            clen = math.sqrt(dx * dx + dz * dz)
            ang_y = -math.atan2(dz, dx)
            for sy in (by - 2.9, by + 2.9):
                add_box(f"Cable_{b_idx}_{off}_{sy}", (px + dx * 0.5, sy, 37.5 + dz * 0.5), (clen, 0.16, 0.16), m_steel, rot_euler=(0.0, ang_y, 0.0))

    # 8. Split-Leaflet Pinnate Coconut Palms + Photogrammetry Coastal Trees + Shrubs + Benches + Lamps + Beach Rocks
    t_proto, f_proto = build_realistic_palm_prototype(m_trunk, m_frond)
    for k in range(18):
        py = -96.0 + k * 17.0
        for side, px_p, tilt_z in [(-1, -11.4, -0.05), (1, 11.4, 0.05)]:
            sc_h = rng.uniform(0.92, 1.24)
            p_t = bpy.data.objects.new(f"PalmT_{side}_{k}", t_proto)
            p_t.location = (px_p, py, 0.14)
            p_t.rotation_euler = (0.0, tilt_z, rng.uniform(-0.35, 0.35) + (0.0 if side < 0 else math.pi))
            p_t.scale = (sc_h, sc_h, sc_h)
            p_f = bpy.data.objects.new(f"PalmF_{side}_{k}", f_proto)
            p_f.parent = p_t
            scene.collection.objects.link(p_t)
            scene.collection.objects.link(p_f)

            # Beach dune secondary palms & real tropical island trees
            if side > 0 and k % 2 == 0:
                p_b = bpy.data.objects.new(f"BeachPalmT_{k}", t_proto)
                p_b.location = (22.0 + rng.uniform(-0.8, 1.2), py + 7.5, -0.05)
                p_b.rotation_euler = (0.0, 0.10, math.pi + rng.uniform(-0.5, 0.5))
                p_b.scale = (1.15, 1.15, 1.15)
                p_bf = bpy.data.objects.new(f"BeachPalmF_{k}", f_proto)
                p_bf.parent = p_b
                scene.collection.objects.link(p_b)
                scene.collection.objects.link(p_bf)
            elif side > 0:
                spawn_instance(p_tree1 if k % 4 == 1 else p_tree2, f"IslandTree_{k}", (17.2, py + 4.0, 0.14), rot_z=rng.uniform(0, 6.2), scale=rng.uniform(1.15, 1.45))

        # Coastal seawall shrubs, photogrammetry benches, street lamps & beach boulders
        spawn_instance(p_shrub, f"PromShrub_{k}", (17.8, py - 2.0, 0.14), rot_z=math.pi / 2.0, scale=1.9)
        if k % 2 == 0:
            spawn_instance(p_bench, f"BeachBench_{k}", (16.4, py + 3.0, 0.14), rot_z=-math.pi / 2.0, scale=1.0)
            spawn_instance(p_ped, f"BoardwalkPed_{k}", (13.8, py + 4.5, 0.14), rot_z=rng.uniform(-1.5, 1.5), scale=1.0)

        # Real Poly Haven street_lamp_01 along both sides with warm glowing filaments + gentle light pools
        for sx, rot_l in ((-10.6, math.pi / 2.0), (10.6, -math.pi / 2.0)):
            spawn_instance(p_lamp1, f"StreetLamp_{sx}_{k}", (sx, py + 8.5, 0.14), rot_z=rot_l, scale=1.32)
            add_box(f"LampBulb_{sx}_{k}", (sx, py + 8.5, 4.88), (0.28, 0.28, 0.34), m_amber)
            if -60.0 < py < 120.0:
                pl_d = bpy.data.lights.new(f"LampPool_{sx}_{k}", type="POINT")
                pl_d.energy = 160.0
                pl_d.shadow_soft_size = 0.25
                pl_d.color = (1.0, 0.68, 0.38)
                pl = bpy.data.objects.new(f"LampPool_{sx}_{k}", pl_d)
                pl.location = (sx * 0.85, py + 8.5, 4.7)
                pl.visible_glossy = False  # Prevents artificial white polka-dot circles on wet puddles
                scene.collection.objects.link(pl)

        if k % 3 == 0:
            spawn_instance(p_rocks, f"CoastRocks_{k}", (33.0 + rng.uniform(-1.5, 2.0), py + 2.0, -0.18), rot_z=rng.uniform(0, 6.2), scale=0.85)

    # Turquoise & White Miami Beach Lifeguard Tower + 3 Anchored Yachts
    build_lifeguard_tower((25.5, 58.0, -0.02), rot_z=-0.22)
    build_motor_yacht("YachtSunset_1", (72.0, 28.0, -0.22), yaw=0.25)
    build_motor_yacht("YachtSunset_2", (98.0, 88.0, -0.22), yaw=-0.38)
    build_motor_yacht("YachtSunset_3", (84.0, 178.0, -0.22), yaw=0.45)

    # Authentic Florida DOT Highway Overhead Gantries with readable crisp green signs (zero white washout!)
    for gi, gy in enumerate((-18.0, 42.0, 105.0)):
        for sx in (-10.4, 10.4):
            add_box(f"GantryPost_{gi}_{sx}", (sx, gy, 3.65), (0.34, 0.34, 7.3), m_steel)
        add_box(f"GantryTruss_{gi}", (0.0, gy, 7.05), (21.2, 0.36, 0.42), m_steel)
        # Front & Back directional green signs so both Shot 1/5 and opposite Shot 3 read forward cleanly!
        hw_mat = m_hw_ocean if gi % 2 == 0 else m_hw_bay
        add_box(f"GantrySignBack_{gi}", (0.0, gy - 0.08, 6.85), (8.4, 0.06, 2.1), hw_mat, rot_euler=(0.0, 0.0, 0.0), unit_uv=True)
        add_box(f"GantrySignFront_{gi}", (0.0, gy + 0.08, 6.85), (8.4, 0.06, 2.1), hw_mat, rot_euler=(0.0, 0.0, math.pi), unit_uv=True)
        for sx in (-6.2, 6.2):
            add_box(f"SigBox_{gi}_{sx}", (sx, gy, 6.35), (0.34, 0.42, 0.88), m_black_lamp)
            add_box(f"SigLED_{gi}_{sx}", (sx, gy, 6.12), (0.18, 0.46, 0.18), m_green_sig)

    # 9. Animated Flamingo flock gliding gracefully over the ocean bay (high silhouette in sunset sky)
    for fi in range(7):
        before_fl = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(ASSETS / "Flamingo.glb"))
        fl_objs = [o for o in bpy.data.objects if o not in before_fl]
        fl_root = next((o for o in fl_objs if o.parent is None), fl_objs[0])
        fl_root.scale = (0.026, 0.026, 0.026)
        ox = 66.0 + fi * 4.2 + (fi % 2) * 1.5
        oy = 88.0 + fi * 5.2
        oz = 20.5 + (fi % 3) * 1.2
        fl_root.rotation_euler = (math.radians(90.0), 0.0, math.radians(-22.0))
        fl_root.location = (ox, oy, oz)
        fl_root.keyframe_insert("location", frame=1)
        fl_root.location = (ox - 18.0, oy + 52.0, oz + 3.5)
        fl_root.keyframe_insert("location", frame=total_frames)

    # 10. Hero Ferrari 458 Spider + Seated Human Driver + 5 Multi-Color Real Ferrari Traffic/Parked Cars
    hero_rig, hero_wheels, _, head_target = spawn_ferrari(
        "HeroFerrariRig",
        paint_color=(0.56, 0.035, 0.11),  # Deep Vice Candy Metallic Magenta-Red
        open_targa=True,
        with_driver=True,
        with_headlights=True,
    )
    t_white, w_tw, _, _ = spawn_ferrari("TrafficFerrariWhite", (0.86, 0.87, 0.89), open_targa=False, with_driver=False, with_headlights=True)
    t_teal, w_tt, _, _ = spawn_ferrari("TrafficFerrariTeal", (0.04, 0.36, 0.48), open_targa=False, with_driver=False, with_headlights=True)
    t_yellow, w_ty, _, _ = spawn_ferrari("TrafficFerrariYellow", (0.88, 0.62, 0.04), open_targa=True, with_driver=False, with_headlights=True)
    t_park1, _, _, _ = spawn_ferrari("ParkedFerrariSilver", (0.58, 0.62, 0.68), open_targa=True, with_driver=False, with_headlights=False)
    t_park2, _, _, _ = spawn_ferrari("ParkedFerrariBlack", (0.04, 0.04, 0.05), open_targa=False, with_driver=False, with_headlights=False)

    # Curbside parked Ferraris outside boutique cafés (facing +Y / angled cleanly)
    t_park1.location = (-8.2, 8.0, 0.0)
    t_park1.rotation_euler = (0.0, 0.0, 0.02)
    t_park2.location = (-8.2, 56.0, 0.0)
    t_park2.rotation_euler = (0.0, 0.0, -0.02)

    # 11. Choreography across 192 frames (8.00s @ 24 FPS)
    def f_map(p: float) -> int:
        return max(1, min(total_frames, int(round(1 + p * (total_frames - 1)))))

    hero_keys = [
        (1, (-2.2, -74.0, 0.0), (0.0, 0.0, 0.0)),
        (f_map(0.24), (-1.6, -34.0, 0.0), (0.0, 0.0, -0.04)),
        (f_map(0.50), (2.1, 8.0, 0.0), (0.0, 0.0, -0.04)),
        (f_map(0.75), (2.2, 48.0, 0.0), (0.0, 0.0, 0.02)),
        (total_frames, (0.6, 86.0, 0.0), (0.0, 0.0, 0.0)),
    ]
    for fn, loc, rot in hero_keys:
        hero_rig.location = loc
        hero_rig.rotation_euler = rot
        hero_rig.keyframe_insert("location", frame=fn)
        hero_rig.keyframe_insert("rotation_euler", frame=fn)

    for w in hero_wheels:
        w.rotation_mode = "XYZ"
        w.rotation_euler = (0.0, 0.0, 0.0)
        w.keyframe_insert("rotation_euler", frame=1)
        w.rotation_euler = (420.0, 0.0, 0.0)
        w.keyframe_insert("rotation_euler", frame=total_frames)

    # Pearl-white Ferrari cruising ahead in left fast lane (-3.5) for Shot 1 & overtaken in Shot 3
    t_white.location = (-3.5, -24.0, 0.0)
    t_white.rotation_euler = (0.0, 0.0, 0.0)
    t_white.keyframe_insert("location", frame=1)
    t_white.location = (-3.5, 42.0, 0.0)
    t_white.keyframe_insert("location", frame=total_frames)

    # Miami-teal oncoming Ferrari passing cleanly on far-right opposite lane (-6.2)
    t_teal.location = (-6.2, 74.0, 0.0)
    t_teal.rotation_euler = (0.0, 0.0, math.pi)
    t_teal.keyframe_insert("location", frame=1)
    t_teal.location = (-6.2, -56.0, 0.0)
    t_teal.keyframe_insert("location", frame=total_frames)

    # Sunburst yellow Ferrari cruising far ahead (+3.2)
    t_yellow.location = (3.4, -10.0, 0.0)
    t_yellow.rotation_euler = (0.0, 0.0, 0.0)
    t_yellow.keyframe_insert("location", frame=1)
    t_yellow.location = (3.4, 96.0, 0.0)
    t_yellow.keyframe_insert("location", frame=total_frames)

    for wlist, sp in ((w_tw, 210.0), (w_tt, 290.0), (w_ty, 250.0)):
        for w in wlist:
            w.rotation_mode = "XYZ"
            w.rotation_euler = (0.0, 0.0, 0.0)
            w.keyframe_insert("rotation_euler", frame=1)
            w.rotation_euler = (sp, 0.0, 0.0)
            w.keyframe_insert("rotation_euler", frame=total_frames)

    # 12. 5 GTA 6 Trailer Camera Cuts across 192 Frames (Full 16:9 Wide Cinema)
    def make_cam(cname: str, lens_mm: float, keys: list[tuple[int, tuple, tuple]], dof_target=None, fstop: float = 2.8) -> bpy.types.Object:
        cd = bpy.data.cameras.new(cname)
        cd.lens = lens_mm
        cd.clip_start = 0.08
        cd.clip_end = 1500.0
        if dof_target:
            cd.dof.use_dof = True
            cd.dof.focus_object = dof_target
            cd.dof.aperture_fstop = fstop
        cam = bpy.data.objects.new(cname, cd)
        scene.collection.objects.link(cam)
        tgt = bpy.data.objects.new(f"{cname}_Target", None)
        scene.collection.objects.link(tgt)
        con = cam.constraints.new("TRACK_TO")
        con.target = tgt
        con.track_axis = "TRACK_NEGATIVE_Z"
        con.up_axis = "UP_Y"
        for fno, c_loc, t_loc in keys:
            cam.location = c_loc
            tgt.location = t_loc
            cam.keyframe_insert("location", frame=fno)
            tgt.keyframe_insert("location", frame=fno)
        return cam

    c1_end = 46
    c2_s, c2_m, c2_e = 47, 68, 92
    c3_s, c3_m, c3_e = 93, 112, 130
    c4_s, c4_e = 131, 164
    c5_s = 165

    cam1 = make_cam("Cam1_Chase", 30.0, [
        (1, (-4.1, -80.0, 1.56), (0.6, -42.0, 1.45)),
        (c1_end, (-3.4, -40.2, 1.48), (1.4, -4.0, 1.45)),
    ])

    # Shot 2: Front-3/4 driver cockpit portrait locked directly in HeroFerrariRig local space (zero Bezier drift)
    cam2 = make_cam(
        "Cam2_Driver",
        52.0,
        [
            (c2_s, (-1.34, 0.54, 1.12), (0, 0, 0)),
            (c2_m, (-1.36, 0.62, 1.13), (0, 0, 0)),
            (c2_e, (-1.40, 0.70, 1.12), (0, 0, 0)),
        ],
        dof_target=head_target,
        fstop=2.8,
    )
    cam2.parent = hero_rig
    for con in cam2.constraints:
        if con.type == "TRACK_TO":
            con.target = head_target

    cam3 = make_cam("Cam3_LowFront", 34.0, [
        (c3_s, (4.0, 19.0, 0.90), (2.1, 8.0, 0.88)),
        (c3_m, (4.1, 35.5, 0.92), (2.15, 24.5, 0.88)),
        (c3_e, (4.0, 52.0, 0.95), (2.2, 41.0, 0.90)),
    ])

    # Shot 4: Side tracking from West curb looking EAST across Ferrari, boardwalk lamps, palms, turquoise Lifeguard Tower, beach, yachts & sunset ocean!
    cam4 = make_cam("Cam4_BeachTrack", 32.0, [
        (c4_s, (-7.8, 36.0, 2.05), (14.0, 52.0, 1.35)),
        (c4_e, (-7.5, 58.0, 2.25), (16.5, 72.0, 1.45)),
    ])

    # Shot 5: Sunset Drone Rise showing Ocean Drive, Beach, Yachts, Cable-Stayed Bay Bridge & Island Skyline
    cam5 = make_cam("Cam5_SunsetDrone", 26.0, [
        (c5_s, (-3.5, 54.0, 4.2), (10.0, 118.0, 2.2)),
        (total_frames, (-6.0, 68.0, 11.5), (18.0, 138.0, 3.0)),
    ])

    scene.camera = cam1
    for m_frame, cam_obj in [(1, cam1), (c2_s, cam2), (c3_s, cam3), (c4_s, cam4), (c5_s, cam5)]:
        mk = scene.timeline_markers.new(cam_obj.name, frame=m_frame)
        mk.camera = cam_obj

    return [12, 68, 112, 148, 184]


if __name__ == "__main__":
    mode = "preview"
    if "--mode" in sys.argv:
        mode = sys.argv[sys.argv.index("--mode") + 1]

    bench_frames = build_scene(fps=24, total_frames=192)
    scene = bpy.context.scene

    if mode == "preview":
        for idx, fno in enumerate(bench_frames, 1):
            scene.frame_set(fno)
            for mk in scene.timeline_markers:
                if mk.frame <= fno:
                    scene.camera = mk.camera
            out_p = SCRATCH / f"scenery_preview_{idx}_f{fno}.png"
            scene.render.filepath = str(out_p)
            t0 = time.time()
            bpy.ops.render.render(write_still=True)
            print(f"PREVIEW_{idx} (frame {fno}, cam {scene.camera.name}): {time.time() - t0:.2f}s -> {out_p}")
    elif mode == "full":
        FRAMES_DIR.mkdir(parents=True, exist_ok=True)
        scene.render.filepath = str(FRAMES_DIR / "frame_")
        t0 = time.time()
        bpy.ops.render.render(animation=True)
        print(f"FULL_1080P_RENDER_DONE in {time.time() - t0:.1f}s ({scene.frame_end} frames)")
