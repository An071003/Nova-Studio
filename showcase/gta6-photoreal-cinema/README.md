# GTA 6 Photorealistic 3D Driving Cinema (Blender 5.3 Cycles OPTIX)

Full-HD **1920×1080** (`24 FPS`, `8.00s`, `192 frames`, `H.264 + AAC stereo`) Ocean Drive sunset driving cinematic rendered with Blender 5.3 Cycles OPTIX (`AgX` color management).

## Highlights

- **Photorealistic Human Driver (`photoreal_driver.py`)**:
  - Real 3D-scanned photogrammetry human head (`LeePerrySmith` + `Subsurf`) with 4K tangent normals, pore displacement/bump, physiological sebum specular roughness, and Random Walk subsurface scattering (`Subsurface Weight 0.30`).
  - Native Blender 5.3 **`bpy.data.hair_curves` (`25,730` `CATMULL_ROM` strands / `205,840` control points)** built with a C¹-continuous scalp SDF, 280 unified guide locks, skull `BVHTree` collision clearance, natural sideburns, baby-hair hairline feathering, and `Principled Hair BSDF` per-strand melanin variation.
  - Smooth 48-segment Catmull-Rom curved brushed-gold Ray-Ban Aviators with G-15 mirror lenses, 2K full-grain leather jacket & racing gloves, and dark cotton inner tee.
- **Ocean Drive Scenery (`build_gta6_scenery_cinema.py`)**:
  - Wet-asphalt sunset reflections, neon Art Deco Ocean View Hotel strip, palm boulevard, Miami Beach turquoise Ocean Guard lifeguard tower, cable-stayed bay bridge, skyline towers, multi-car Ferrari traffic, and 5 dynamic trailer camera cuts (`Cam1_Chase`, `Cam2_Driver` locked on `HeroFerrariRig`, `Cam3_LowFront`, `Cam4_BeachTrack`, `Cam5_SunsetDrone`).

## Output Video & Verification Stills

- **Final Render**: [`vice_gta6_photoreal_cinema_1080p.mp4`](./vice_gta6_photoreal_cinema_1080p.mp4) (`1920x1080`, `24 fps`, `8.00s`, `27.3 MB`)

| Shot 1 — Chase (`0.5s`) | Shot 2 — Driver Close-Up (`2.8s`) | Hair Groom Zoom |
| :---: | :---: | :---: |
| ![Shot 1](./photoreal_shot_1.png) | ![Shot 2](./photoreal_shot_2.png) | ![Hair Zoom](./hair_zoom_check.png) |

| Shot 3 — Low Front (`4.6s`) | Shot 4 — Beach Track (`6.1s`) | Shot 5 — Sunset Drone (`7.6s`) |
| :---: | :---: | :---: |
| ![Shot 3](./photoreal_shot_3.png) | ![Shot 4](./photoreal_shot_4.png) | ![Shot 5](./photoreal_shot_5.png) |

## Reproducing Locally

```powershell
# 1. Download LeePerrySmith photogrammetry scan + 2K Poly Haven fabrics into ./assets_aaa
python download_photoreal_human.py

# 2. Optional quick portrait lookdev check
blender --background --python test_photoreal_driver.py

# 3. Render 5-shot preview PNGs or all 192 Full-HD frames
blender --background --python build_gta6_scenery_cinema.py -- --mode preview
blender --background --python build_gta6_scenery_cinema.py -- --mode full
```
