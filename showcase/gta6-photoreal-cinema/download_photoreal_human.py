from __future__ import annotations

import json
import subprocess
from pathlib import Path

ASSETS = Path(__file__).resolve().parent / "assets_aaa"
LPS_DIR = ASSETS / "lps"

LPS_BASE = "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/LeePerrySmith/"
LPS_FILES = [
    "LeePerrySmith.glb",
    "Map-COL.jpg",
    "Infinite-Level_02_Tangent_SmoothUV.jpg",
    "Infinite-Level_02_Disp_NoSmoothUV-4096.jpg",
    "Map-SPEC.jpg",
]


def curl_download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        print(f"CACHED {dest.name} ({dest.stat().st_size:,} bytes)")
        return
    subprocess.run(["curl.exe", "-fsSL", url, "-o", str(dest)], check=True)
    if not dest.exists() or dest.stat().st_size <= 0:
        raise RuntimeError(f"Empty download: {dest}")
    print(f"OK {dest.name} ({dest.stat().st_size:,} bytes)")


def main() -> None:
    LPS_DIR.mkdir(parents=True, exist_ok=True)
    for fname in LPS_FILES:
        curl_download(LPS_BASE + fname, LPS_DIR / fname)

    for tid in ("fabric_leather_02", "cotton_jersey"):
        raw = subprocess.check_output(
            ["curl.exe", "-fsSL", "-A", "NovaStudio/1.0", f"https://api.polyhaven.com/files/{tid}"],
            text=True,
        )
        info = json.loads(raw)
        for ch in ("Diffuse", "nor_gl", "Rough"):
            entry = info.get(ch, {}).get("2k", {}).get("jpg") or info.get(ch, {}).get("2k", {}).get("png")
            if entry:
                ext = Path(entry["url"]).suffix or ".jpg"
                curl_download(entry["url"], ASSETS / f"{tid}_{ch}_2k{ext}")

    print("ALL_PHOTOREAL_HUMAN_DOWNLOADS_OK")


if __name__ == "__main__":
    main()
