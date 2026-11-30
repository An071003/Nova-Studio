"""NOVA STUDIO Local GPU 3D Generation Sidecar (FastAPI + PyTorch CUDA)."""

from __future__ import annotations

import os
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from sculptor import get_device_info, image_to_3d_glb, text_to_3d_glb

app = FastAPI(title="NOVA STUDIO Local Gen3D Server", version="1.0.0")


class Generate3DRequest(BaseModel):
    prompt: str = Field(default="", max_length=1000)
    mode: str = Field(default="text-to-3d")
    style: str = Field(default="realistic")
    quality: str = Field(default="standard")
    pbr: bool = Field(default=True)
    imageBase64: Optional[str] = Field(default=None)
    format: str = Field(default="glb")


@app.get("/health")
def health() -> dict[str, object]:
    info = get_device_info()
    return {
        "ok": True,
        "cuda": info["cuda"],
        "gpu": info["gpu"],
        "engine": info["engine"],
    }


@app.post("/generate")
def generate(req: Generate3DRequest) -> Response:
    if req.imageBase64 and (req.mode == "image-to-3d" or not req.prompt.strip()):
        glb_bytes = image_to_3d_glb(req.imageBase64, quality=req.quality, pbr=req.pbr)
    elif req.imageBase64 and req.mode == "text-to-3d":
        glb_bytes = image_to_3d_glb(req.imageBase64, quality=req.quality, pbr=req.pbr)
    elif req.prompt.strip():
        glb_bytes = text_to_3d_glb(
            req.prompt,
            style=req.style,
            quality=req.quality,
            pbr=req.pbr,
        )
    else:
        raise HTTPException(status_code=400, detail="Provide prompt or imageBase64")

    return Response(content=glb_bytes, media_type="model/gltf-binary")


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8090"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")
