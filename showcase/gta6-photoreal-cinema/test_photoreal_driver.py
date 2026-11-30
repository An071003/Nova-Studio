from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

SCRATCH = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRATCH))
import photoreal_driver as pd  # noqa: E402

ASSETS = SCRATCH / "assets_aaa"


def set_in(bsdf, name, val):
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = val


def point_bone(arm_obj, bname, world_dir):
    pb = arm_obj.pose.bones.get(bname)
    if not pb:
        return
    bpy.context.view_layer.update()
    inv = arm_obj.matrix_world.to_3x3().inverted()
    tgt = (inv @ world_dir).normalized()
    cur = (pb.matrix.to_3x3() @ Vector((0, 1, 0))).normalized()
    rd = cur.rotation_difference(tgt)
    pb.rotation_mode = "QUATERNION"
    new_m = rd.to_matrix() @ pb.matrix.to_3x3()
    pm = pb.parent.matrix.to_3x3() if pb.parent else Matrix.Identity(3)
    rl = pb.bone.matrix_local.to_3x3()
    if pb.parent:
        rl = pb.parent.bone.matrix_local.to_3x3().inverted() @ rl
    pb.rotation_quaternion = (pm @ rl).inverted().to_quaternion() @ new_m.to_quaternion()
    bpy.context.view_layer.update()


def main() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    for dev in prefs.devices:
        dev.use = dev.type in ("OPTIX", "CUDA")
    scene.cycles.device = "GPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPTIX"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.15

    # Sunset HDRI world
    w = bpy.data.worlds.new("LookdevSunset")
    scene.world = w
    w.use_nodes = True
    wn = w.node_tree.nodes
    wl = w.node_tree.links
    wn.clear()
    tc = wn.new("ShaderNodeTexCoord")
    mp = wn.new("ShaderNodeMapping")
    mp.inputs["Rotation"].default_value = (0.0, 0.0, math.radians(-115.0))
    env = wn.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(str(ASSETS / "belfast_sunset_puresky_4k.hdr"))
    bg = wn.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.95
    ow = wn.new("ShaderNodeOutputWorld")
    wl.new(tc.outputs["Generated"], mp.inputs["Vector"])
    wl.new(mp.outputs["Vector"], env.inputs["Vector"])
    wl.new(env.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], ow.inputs["Surface"])

    sun_d = bpy.data.lights.new("Sun", type="SUN")
    sun_d.energy = 3.2
    sun_d.angle = math.radians(2.5)
    sun_d.color = (1.0, 0.65, 0.42)
    sun = bpy.data.objects.new("Sun", sun_d)
    scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(76.0), 0.0, math.radians(-30.0))

    # Load Ferrari Spider open-targa
    b0 = set(bpy.data.objects)
    bm0 = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(ASSETS / "ferrari.glb"))
    imp = [o for o in bpy.data.objects if o not in b0]
    for o in list(imp):
        if o.name.startswith("Icosphere"):
            imp.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)
    rig = bpy.data.objects.new("HeroRig", None)
    scene.collection.objects.link(rig)
    for o in imp:
        if o.parent is None:
            o.parent = rig
    for m in bpy.data.materials:
        if m not in bm0 and m.use_nodes:
            bs = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bs and m.name.startswith("Body_Color"):
                set_in(bs, "Base Color", (0.56, 0.035, 0.11, 1.0))
                set_in(bs, "Metallic", 0.86)
                set_in(bs, "Roughness", 0.12)
                set_in(bs, "Coat Weight", 1.0)
            elif bs and m.name.startswith("Glass_Gray"):
                set_in(bs, "Base Color", (0.94, 0.97, 0.99, 1.0))
                set_in(bs, "Transmission Weight", 0.97)
                set_in(bs, "Alpha", 0.22)

    for obj in imp:
        if obj.type == "MESH" and (obj.name.startswith("body") or obj.name.startswith("glass")):
            me = obj.data
            bpy.context.view_layer.update()
            mw = obj.matrix_world
            rem = [
                p.index
                for p in me.polygons
                if -0.62 < (mw @ p.center).x < 0.62 and -0.45 < (mw @ p.center).y < 0.22 and (mw @ p.center).z > 1.07
            ]
            if rem:
                bm = bmesh.new()
                bm.from_mesh(me)
                bm.faces.ensure_lookup_table()
                bmesh.ops.delete(bm, geom=[bm.faces[i] for i in rem if i < len(bm.faces)], context="FACES")
                bm.to_mesh(me)
                bm.free()

    # Load driver skeleton + pose
    bd = set(bpy.data.objects)
    bdm = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=str(ASSETS / "readyplayer.me.glb"))
    d_objs = [o for o in bpy.data.objects if o not in bd]
    d_mats = [m for m in bpy.data.materials if m not in bdm]
    for o in list(d_objs):
        if o.name.startswith("Icosphere"):
            d_objs.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)
    arm = next(o for o in d_objs if o.type == "ARMATURE")
    arm.parent = rig
    arm.rotation_mode = "XYZ"
    arm.rotation_euler = (0.0, 0.0, math.pi)
    arm.scale = (0.92, 0.92, 0.92)
    arm.location = (-0.35, -0.22, -0.48)
    bpy.context.view_layer.update()

    point_bone(arm, "Spine", Vector((0.0, -0.18, 0.98)))
    point_bone(arm, "Spine1", Vector((0.0, -0.14, 0.99)))
    point_bone(arm, "LeftUpLeg", Vector((-0.05, 0.96, 0.22)))
    point_bone(arm, "LeftLeg", Vector((0.0, 0.45, -0.89)))
    point_bone(arm, "RightUpLeg", Vector((0.05, 0.96, 0.22)))
    point_bone(arm, "RightLeg", Vector((0.0, 0.45, -0.89)))
    point_bone(arm, "LeftArm", Vector((0.04, 0.72, -0.68)))
    point_bone(arm, "LeftForeArm", Vector((-0.02, 0.92, 0.38)))
    point_bone(arm, "RightArm", Vector((-0.04, 0.72, -0.68)))
    point_bone(arm, "RightForeArm", Vector((0.02, 0.92, 0.38)))

    head_target = pd.apply_photoreal_driver(rig, arm, d_objs, d_mats)

    # Gentle warm sunset cabin face key light
    kl_d = bpy.data.lights.new("FaceKey", type="AREA")
    kl_d.energy = 32.0
    kl_d.size = 0.8
    kl_d.color = (1.0, 0.85, 0.72)
    kl = bpy.data.objects.new("FaceKey", kl_d)
    scene.collection.objects.link(kl)
    kl.location = (-0.95, 1.05, 1.38)
    kl.rotation_euler = (head_target.matrix_world.translation - kl.location).to_track_quat("-Z", "Y").to_euler()

    for cname, loc, out_name in [
        ("PortraitFront34", (-1.35, 0.56, 1.12), "portrait_front34.png"),
        ("PortraitProfile", (-1.55, 0.14, 1.09), "portrait_profile.png"),
    ]:
        cd = bpy.data.cameras.new(cname)
        cd.lens = 55.0
        cd.dof.use_dof = True
        cd.dof.focus_object = head_target
        cd.dof.aperture_fstop = 2.8
        cam = bpy.data.objects.new(cname, cd)
        scene.collection.objects.link(cam)
        cam.location = loc
        con = cam.constraints.new("TRACK_TO")
        con.target = head_target
        con.track_axis = "TRACK_NEGATIVE_Z"
        con.up_axis = "UP_Y"
        scene.camera = cam
        scene.render.filepath = str(SCRATCH / out_name)
        bpy.ops.render.render(write_still=True)
        print("PORTRAIT_OK:", out_name)


if __name__ == "__main__":
    main()
