# NOVA STUDIO Desktop (Tauri v2 + Rust)

Ứng dụng Desktop đa nền tảng chạy song song với bản Web, dùng giao diện NOVA STUDIO (`apps/web`) kết hợp lõi **Rust (`src-tauri`)** cho các tác vụ hệ thống & offline:
- Lưu / mở file dự án `.nova` trực tiếp trên ổ cứng (`save_nova_project_file`, `load_nova_project_file`)
- Xuất video MP4 trực tiếp qua FFmpeg local từ Rust (`run_local_ffmpeg_mp4`)
- Render Blender Cycles local GPU (`run_local_blender_render`)
- Quét model **Ollama** local (`list_ollama_models`) và kiểm tra công cụ máy trạm (`detect_local_tools`)

## Cài đặt Rust để build file cài đặt `.exe` / `.msi`
1. Cài [Rust (`rustup`)](https://rustup.rs/) và Microsoft C++ Build Tools (Desktop development with C++).
2. Cài Tauri CLI: `cargo install tauri-cli@^2`
3. Chạy dev app desktop: `pnpm --filter desktop tauri:dev`
4. Đóng gói bản cài đặt: `pnpm --filter desktop tauri:build`
