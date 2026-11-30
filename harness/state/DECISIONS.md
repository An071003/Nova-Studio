# DECISIONS — Architecture Decision Records

Mẫu:
```
## ADR-NNN: <tiêu đề>  (YYYY-MM-DD, status: accepted|superseded by ADR-x)
Context: ...
Decision: ...
Consequences: ...
Alternatives considered: ...
```

## ADR-001: Yjs + Hocuspocus thay vì Liveblocks  (2026-11-14, accepted)
Context: Cần realtime canvas, tự host, không phụ thuộc vendor, chi phí thấp khi scale.
Decision: Yjs CRDT + Hocuspocus server tự host, persist Postgres.
Consequences: Tự làm presence UI, comments (Phase sau), version history. Có thể chuyển Liveblocks nếu cần tốc độ (doc model giữ Yjs).
Alternatives: Liveblocks (nhanh hơn, có comments/history sẵn, trả phí), Automerge.

## ADR-002: Konva cho renderer MVP, sau abstraction `Renderer`  (2026-11-14, accepted)
Context: Cần canvas 2D nhanh để ra MVP; tương lai có thể cần WebGL cho ảnh lớn/video.
Decision: Konva trong `packages/editor-konva`; editor-core headless.
Alternatives: Fabric.js (model object riêng khó bind CRDT), PixiJS (WebGL, text kém hơn), CanvasKit/Skia (nặng).

## ADR-003: Lưu node phẳng + fractional index  (2026-11-14, accepted)
Context: Reorder/move đồng thời bằng Y.Array dễ trùng/mất node.
Decision: `nodes: Y.Map<id, Y.Map>` + `parentId` + `index` (fractional-indexing).

## ADR-004: Phase 1 quy mô Production-ready chia M1 (MVP) / M2  (2026-11-14, accepted)
Context: Người dùng đưa 3 lựa chọn quy mô; Production-ready cân bằng giữa chạy thật và phạm vi.
Decision: M1 MVP có gate riêng, M2 bổ sung phân quyền, lịch sử, bảo mật, deploy. Advanced Studio → backlog.

## ADR-005: Phase 1.5 — Web Expansion (Frame/Export, Effects, Comments, Public Share/Templates, OAuth/Reset)  (2026-11-27, accepted)
Context: Phase 1 (M1+M2) đã hoàn thành 100%. Người dùng muốn mở rộng bản Web trước khi phát triển Desktop/Mobile app, tập trung vào 5 nhóm tính năng thiết kế & cộng tác cốt lõi.
Decision: Thêm milestone Phase 1.5 (`P1.5-T01` → `P1.5-T05`, `P1.5-GATE`) vào `docs/nova/08-TASKS.md`. Giữ nguyên monorepo TypeScript (`apps/api`, `apps/realtime`, `apps/worker`) để dùng chung `@nova/shared` và `@nova/editor-core`; mở rộng `CanvasNodeSchema` bằng các trường optional tương thích ngược `DOC_SCHEMA_VERSION = 1`. Cho phép `VIEWER` tạo/trả lời comment trên canvas, còn `OWNER`/`EDITOR` hoặc tác giả được resolve/xoá.
Consequences: Không phá vỡ các Y.Doc đã lưu từ Phase 1; PDF/JPG/WebP/SVG export dùng chung `renderCanvasNodesToSvg` + `sharp` (không thêm thư viện nặng ngoài kiến trúc); mở đường thuận lợi cho Desktop Tauri ở Phase sau.
Alternatives considered: Rewrite backend sang Rust trước khi mở rộng tính năng (từ chối vì p95 realtime đã đạt 1.1ms và rewrite làm mất dùng chung schema/RBAC).

## ADR-006: Phase 2 & 3 — AI-Driven 3D, Physics (Rapier3D), Video Timeline, MCP Bridge, Headless Blender & Tauri Desktop  (2026-11-27, accepted)
Context: Phase 1 + 1.5 (Collaborative 2D Canvas) đã hoàn thành. Người dùng muốn mở rộng NOVA STUDIO hỗ trợ dựng cảnh 3D, vật liệu PBR, mô phỏng vật lý, kết nối AI (Gemini, GPT, Claude, Ollama/LM Studio local) qua MCP/Tool API, xuất video 3D (nhanh & điện ảnh), và ứng dụng Desktop Tauri v2 (Rust).
Decision:
1. Thêm `ProjectKind` (`CANVAS_2D | STUDIO_3D`, mặc định `CANVAS_2D`) để giữ tương thích ngược 100% với Phase 1/1.5.
2. Thêm `packages/scene3d-core` (headless, chỉ phụ thuộc `@nova/shared` và `yjs`, cấm React/Three/DOM) và `packages/editor-three` (adapter `three` + `@dimforge/rapier3d-compat` WASM).
3. Thêm `apps/mcp` (MCP Server / Tool-Calling Bridge) + AI Studio Chat hỗ trợ OpenAI-compatible (GPT/Ollama/LM Studio) và Gemini API.
4. Thêm pipeline `apps/worker` cho AI 3D Gen (Tripo3D/Local HTTP adapter), FFmpeg fast MP4 export, và trình biên dịch `compileScene3DToBlenderPy` cho Headless Blender Cycles render.
5. Thêm `apps/desktop` (Tauri v2 + Rust) để kết nối trực tiếp Ollama/FFmpeg/Blender và GPU máy người dùng.
Consequences: Thêm dependency mới được kiểm soát rõ phạm vi (`three`, `@types/three`, `@dimforge/rapier3d-compat` chỉ ở `packages/editor-three`); không gửi binary `.glb`/video qua WebSocket/Yjs.
Alternatives considered: Tự viết lại toàn bộ nhân raytracing/fluid của Blender bằng TypeScript/WebGL (từ chối vì độ phức tạp quá lớn; dùng Rapier3D cho realtime preview + Headless Blender cho cinema render tối ưu hơn).

---

### ADR-007 · 2026-11-29 · Phase 4 — Pro 3D Film Studio, Live 2D↔3D Bridge & Multi-Step AI Director
Context: Sau Phase 2/3, 3D Studio mới dừng ở 1-frame capture, ánh sáng cơ bản, 4/9 tool cho LLM, chưa có cầu nối trực tiếp sang 2D Canvas, và thiếu Multi-Camera Cuts / Audio Track / Joints & Forces / 3D Spatial Comments.
Decision: Triển khai đồng thời cả 3 gói (A + B + C) theo kiến trúc modular hiện hữu:
1. Mở rộng `Scene3DNode` & `Scene3DEnvironment` trong `@nova/shared` và `@nova/scene3d-core` với `text3d` (bevel 3D text), `textureBinding` (2D Frame → PBR texture), `bezierHandles`, `PhysicsJoint`, `PhysicsForce`, `CameraCut`, `AudioTrack`, `PostProcessing`, cùng 3 3D Starter Templates.
2. Lưu trạng thái render/gen3d vào PostgreSQL (`Studio3DJob`) thay thế `jobStore` trong RAM và cấp presigned S3 GET URL; thêm `ALLOWED_AUDIO_MIME_TYPES`.
3. Nâng cấp `@nova/editor-three` với IBL (`PMREMGenerator` + `RoomEnvironment`), `EffectComposer` + `UnrealBloomPass`, Active Camera View, procedural beveled 3D vector text, `GLTFExporter` (.glb), full timeline frame capture, 3D awareness markers, và Rapier3D Joints/Forces/Collision events.
4. Mở toàn bộ 12 tools + multi-step agent loop (tối đa 5 vòng) + SSRF guard cho AI Director & đồng bộ `apps/mcp`; thêm endpoint cầu nối 2D↔3D (`2d-frames`, `texture.png`, `snapshot-to-2d`) bảo vệ bằng RBAC.
5. Nâng cấp `apps/worker` (`render3d-worker`) hỗ trợ FFmpeg mux Video + Audio (H.264 + AAC) và procedural Impact SFX WAV, plus tải `.glb` từ S3 đóng gói cho headless Blender.
Status: Accepted (Phase 4 implementation).

---

### ADR-008 · 2026-11-29 · Phase 5 — Tripo3D-Studio-Grade Neural 3D Generation, Local GPU Sidecar & Lookdev Viewport
Context: Model 3D dựng từ các khối cơ bản (`box`/`cylinder`/`sphere`/`cone`) trông thô, Bloom quá gắt làm lóa vật liệu, và `gen3d-worker` mới dừng ở bản stub procedural 1 tam giác chưa poll Tripo3D API v2 / Fal.ai / Meshy hay tận dụng GPU RTX 4050 local.
Decision: Nâng cấp toàn bộ chuỗi sinh & hiển thị 3D theo chuẩn Tripo3D Studio:
1. Mở rộng `@nova/shared` thêm multi-provider Gen3D (`tripo3d`, `fal-hunyuan`, `meshy`, `local-http`, `procedural`), chế độ Text-to-3D & Image-to-3D, `assetVersion` hot-reload, Lookdev env (`hdriRotation`, `exposure`, `studioBackdrop`), hiệu chỉnh Bloom mặc định (`bloomStrength: 0.28`, `bloomThreshold: 0.9`), và `Gen3DProvidersStatus`.
2. Nâng cấp `@nova/editor-three` thành sân khấu Lookdev chuẩn Studio (ánh sáng 3 điểm cân chỉnh, gradient backdrop, soft contact shadow, ACES Filmic exposure, HDRI rotation, chế độ soi `pbr | clay | wireframe | normals`, turntable 360°, `frameAll()`, đếm polygon `Tris/Verts`, auto-normalize/ground `.glb` & hot-reload theo `assetVersion`).
3. Hoàn thiện `apps/worker` & `apps/api`: pipeline bất đồng bộ thật cho Tripo3D v2, Fal.ai Hunyuan3D-2, Meshy v2, Local GPU HTTP; sculpted procedural `.glb` đa chi tiết mượt; ghi tiến độ vào Redis + cập nhật `Studio3DJob` & Y.Doc (`assetVersion`) để tự hot-reload viewport; thêm `GET /api/v1/3d/gen3d/providers`.
4. Thêm Python FastAPI CUDA sidecar `services/local-gen3d/` chạy trên RTX 4050 (Image-to-3D Depth-Anything-V2 / TripoSR optional + Text-to-3D high-poly sculptor trả về `.glb` nhúng texture PNG PBR).
5. Nâng cấp Web UI với `Gen3DStudioPanel` (Text/Image-to-3D, lấy Frame từ 2D Canvas, status provider live, progress bar, lịch sử `.glb`) và thanh công cụ Lookdev nổi trên viewport.
Consequences: Không thay đổi cấu trúc bảng DB hiện tại; API key người dùng nhập trên UI chỉ truyền qua job payload trong RAM/Redis, không bao giờ lưu Postgres hay log/repo.
Status: Accepted (Phase 5 implementation).

---

### ADR-009 · 2026-11-29 · Phase 6 — Cinematic Film Engine (Sky Dome, PMREM, Film Grading, 1280×720 180-Frame MP4, `lookAt` Tracking & `preserveScale`)
Context: Video trước đó bị gãy khung hình (giới hạn `maxFrames: 48` ở `30 FPS` chỉ dài 1.6s), xuất theo viewport vuông hẹp thay vì `1280×720` (16:9), thiếu bầu trời 3D (`Sky Dome` + sương mù `FogExp2`), thiếu camera `lookAt` tracking, và `loadGlbIntoGroup` co mọi `.glb` về `2.4` đơn vị khiến xe/thành phố theo tỷ lệ mét thật bị thu nhỏ bất thường.
Decision:
1. Thêm `KeyframeSchema.lookAt?: Vec3` và `Scene3DNodeSchema.preserveScale?: boolean` trong `@nova/shared`, nội suy `lookAt` trong `@nova/scene3d-core`.
2. Thêm `cinematic-sky.ts` (GLSL Sky Dome + PMREM Sunset/Night IBL), `cinematic-post.ts` (`ShaderPass` ACES/split-tone/vignette/letterbox `2.39:1`), ẩn camera helper khi đang ở `active-camera`, hỗ trợ `preserveScale` và xuất widescreen `1280×720` tạm thời trong `captureTimelineFrames` (`Export3DDialog.tsx` nâng lên tối đa `240` frames đầy đủ theo `durationFrames`, `apps/api` nâng `80mb`).
3. Nâng cấp `services/local-gen3d/glb_builder.py` hỗ trợ `emissiveTexture`, `metallicRoughnessTexture`, `alphaMode: BLEND` và `wrapMode` `REPEAT` cho vật liệu đường ướt, cửa sổ tòa nhà phát sáng, kính xe và luồng đèn pha.
Status: Accepted (Phase 6 implementation).
