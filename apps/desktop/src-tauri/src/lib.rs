use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use std::fs;
use std::process::Command;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalToolsStatus {
    desktop_runtime: bool,
    blender_installed: bool,
    blender_version: Option<String>,
    ffmpeg_installed: bool,
    ollama_reachable: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    saved: bool,
    bytes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadResult {
    content_base64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRenderResult {
    ok: bool,
    output_path: Option<String>,
    log: String,
}

#[tauri::command]
fn get_default_projects_dir() -> String {
    if let Ok(profile) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
        let dir = std::path::PathBuf::from(profile).join("Documents").join("NOVA Studio");
        let _ = fs::create_dir_all(&dir);
        return dir.to_string_lossy().to_string();
    }
    std::env::temp_dir().to_string_lossy().to_string()
}

fn resolve_blender_binary() -> Option<String> {
    if let Ok(out) = Command::new("blender").arg("--version").output() {
        if out.status.success() {
            return Some("blender".to_string());
        }
    }
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let base = std::path::PathBuf::from(local).join("Programs").join("Blender");
        candidates.push(base.join("blender.exe"));
        if let Ok(entries) = fs::read_dir(&base) {
            for entry in entries.flatten() {
                candidates.push(entry.path().join("blender.exe"));
            }
        }
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        let bf = std::path::PathBuf::from(pf).join("Blender Foundation");
        if let Ok(entries) = fs::read_dir(bf) {
            for entry in entries.flatten() {
                candidates.push(entry.path().join("blender.exe"));
            }
        }
    }
    for cand in candidates {
        if cand.is_file() {
            return Some(cand.to_string_lossy().to_string());
        }
    }
    None
}

#[tauri::command]
async fn detect_local_tools() -> LocalToolsStatus {
    let (blender_installed, blender_version) = match resolve_blender_binary() {
        Some(bin) => match Command::new(&bin).arg("--version").output() {
            Ok(out) if out.status.success() => {
                let line = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .next()
                    .map(|s| s.trim().to_string());
                (true, line)
            }
            _ => (false, None),
        },
        None => (false, None),
    };

    let ffmpeg_installed = Command::new("ffmpeg")
        .arg("-version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    let ollama_reachable = reqwest::get("http://127.0.0.1:11434/api/tags")
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false);

    LocalToolsStatus {
        desktop_runtime: true,
        blender_installed,
        blender_version,
        ffmpeg_installed,
        ollama_reachable,
    }
}

#[tauri::command]
async fn list_ollama_models(base_url: Option<String>) -> Result<Vec<String>, String> {
    let url = format!(
        "{}/api/tags",
        base_url
            .unwrap_or_else(|| "http://127.0.0.1:11434".to_string())
            .trim_end_matches('/')
    );
    let resp = reqwest::get(url).await.map_err(|e| e.to_string())?;
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let names = json["models"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m["name"].as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    Ok(names)
}

#[tauri::command]
fn save_nova_project_file(file_path: String, content_base64: String) -> Result<SaveResult, String> {
    let bytes = STANDARD
        .decode(content_base64)
        .map_err(|e| format!("Invalid base64 payload: {e}"))?;
    if let Some(parent) = std::path::Path::new(&file_path).parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&file_path, &bytes).map_err(|e| format!("Failed writing file: {e}"))?;
    Ok(SaveResult {
        saved: true,
        bytes: bytes.len(),
    })
}

#[tauri::command]
fn load_nova_project_file(file_path: String) -> Result<LoadResult, String> {
    let bytes = fs::read(&file_path).map_err(|e| format!("Failed reading file: {e}"))?;
    Ok(LoadResult {
        content_base64: STANDARD.encode(bytes),
    })
}

#[tauri::command]
fn run_local_ffmpeg_mp4(
    frames_base64: Vec<String>,
    fps: u32,
    frame_format: String,
    audio_wav_base64: Option<String>,
    output_path: String,
) -> LocalRenderResult {
    if frames_base64.is_empty() {
        return LocalRenderResult {
            ok: false,
            output_path: None,
            log: "No frames supplied for local MP4 encode".to_string(),
        };
    }

    let ext = if frame_format == "png" { "png" } else { "jpg" };
    let temp_dir = std::env::temp_dir().join(format!("nova_ffmpeg_{}", std::process::id()));
    if let Err(e) = fs::create_dir_all(&temp_dir) {
        return LocalRenderResult {
            ok: false,
            output_path: None,
            log: format!("Temp dir error: {e}"),
        };
    }

    for (idx, b64) in frames_base64.iter().enumerate() {
        let raw = match STANDARD.decode(b64) {
            Ok(b) => b,
            Err(e) => {
                let _ = fs::remove_dir_all(&temp_dir);
                return LocalRenderResult {
                    ok: false,
                    output_path: None,
                    log: format!("Frame decode error: {e}"),
                };
            }
        };
        let frame_path = temp_dir.join(format!("frame-{:05}.{}", idx + 1, ext));
        if let Err(e) = fs::write(&frame_path, raw) {
            let _ = fs::remove_dir_all(&temp_dir);
            return LocalRenderResult {
                ok: false,
                output_path: None,
                log: format!("Write frame error: {e}"),
            };
        }
    }

    if let Some(parent) = std::path::Path::new(&output_path).parent() {
        let _ = fs::create_dir_all(parent);
    }

    let pattern = temp_dir.join(format!("frame-%05d.{ext}"));
    let mut cmd = Command::new("ffmpeg");
    cmd.arg("-y")
        .arg("-framerate")
        .arg(fps.max(1).to_string())
        .arg("-i")
        .arg(&pattern);

    if let Some(wav_b64) = audio_wav_base64 {
        if let Ok(wav_bytes) = STANDARD.decode(wav_b64) {
            let audio_path = temp_dir.join("audio.wav");
            if fs::write(&audio_path, wav_bytes).is_ok() {
                cmd.arg("-i").arg(audio_path).arg("-c:a").arg("aac").arg("-shortest");
            }
        }
    }

    cmd.arg("-vf")
        .arg("pad=ceil(iw/2)*2:ceil(ih/2)*2")
        .arg("-c:v")
        .arg("libx264")
        .arg("-pix_fmt")
        .arg("yuv420p")
        .arg("-movflags")
        .arg("+faststart")
        .arg(&output_path);

    let result = match cmd.output() {
        Ok(out) => LocalRenderResult {
            ok: out.status.success(),
            output_path: if out.status.success() {
                Some(output_path)
            } else {
                None
            },
            log: format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            ),
        },
        Err(e) => LocalRenderResult {
            ok: false,
            output_path: None,
            log: format!("Failed to invoke ffmpeg CLI: {e}"),
        },
    };

    let _ = fs::remove_dir_all(&temp_dir);
    result
}

#[tauri::command]
fn run_local_blender_render(script: String, output_path: String) -> LocalRenderResult {
    let temp_dir = std::env::temp_dir().join(format!("nova_blender_{}", std::process::id()));
    if let Err(e) = fs::create_dir_all(&temp_dir) {
        return LocalRenderResult {
            ok: false,
            output_path: None,
            log: format!("Temp dir error: {e}"),
        };
    }
    let script_path = temp_dir.join("scene.py");
    let full_script = format!(
        "{script}\nimport bpy\nbpy.context.scene.render.filepath = {output_path:?}\nbpy.ops.render.render(animation=True)\n"
    );
    if let Err(e) = fs::write(&script_path, full_script) {
        return LocalRenderResult {
            ok: false,
            output_path: None,
            log: format!("Write script error: {e}"),
        };
    }

    let blender_bin = resolve_blender_binary().unwrap_or_else(|| "blender".to_string());
    match Command::new(&blender_bin)
        .arg("-b")
        .arg("-P")
        .arg(&script_path)
        .output()
    {
        Ok(out) => {
            let log = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            LocalRenderResult {
                ok: out.status.success(),
                output_path: if out.status.success() {
                    Some(output_path)
                } else {
                    None
                },
                log,
            }
        }
        Err(e) => LocalRenderResult {
            ok: false,
            output_path: None,
            log: format!("Failed to invoke blender CLI: {e}"),
        },
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_default_projects_dir,
            detect_local_tools,
            list_ollama_models,
            save_nova_project_file,
            load_nova_project_file,
            run_local_ffmpeg_mp4,
            run_local_blender_render
        ])
        .run(tauri::generate_context!())
        .expect("error while running NOVA STUDIO Desktop");
}
