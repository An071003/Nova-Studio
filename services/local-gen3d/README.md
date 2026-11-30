# NOVA STUDIO — Local GPU 3D Server (`services/local-gen3d`)

FastAPI + PyTorch CUDA sidecar running on `http://127.0.0.1:8090` for local Image-to-3D (Depth-Anything-V2 CUDA volumetric PBR reconstruction) and Text-to-3D high-poly sculpting.

## Start locally

```powershell
python services/local-gen3d/server.py
```

Configure `LOCAL_GEN3D_URL=http://127.0.0.1:8090` in `.env` so `apps/api` and `apps/worker` detect your GPU automatically.

## Endpoints
- `GET /health` → returns `{ ok, cuda, gpu, engine }`.
- `POST /generate` → accepts `{ prompt, mode, style, quality, pbr, imageBase64 }` and returns binary glTF 2.0 (`model/gltf-binary`).
