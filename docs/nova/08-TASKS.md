# 08 — TASKS (backlog thực thi theo thứ tự)

Trạng thái lưu ở `harness/state/PROGRESS.md` (không sửa bảng này trừ khi thêm task qua ADR).
Mỗi task: **AC** = acceptance criteria; **Probe** = lệnh chứng minh. Một task ≈ 1 phiên agent.

## M1 — MVP

| ID | Task | Phụ thuộc | AC | Probe |
|---|---|---|---|---|
| P1-T01 | Scaffold monorepo (pnpm, turbo, tsconfig strict, eslint boundaries, prettier, vitest) | – | `pnpm i && pnpm build && pnpm lint && pnpm test` xanh với package rỗng; eslint chặn import sai ranh giới (có test fixture) | `probe -Scope all` |
| P1-T02 | `infra/docker-compose.dev.yml`: postgres, redis, minio (+ bucket init), mailpit | T01 | `docker compose up -d` healthy; `.env.example` đầy đủ | `probe -Scope infra` |
| P1-T03 | `packages/shared`: Zod schemas (auth, workspace, project, asset, node doc), Role, `can()`, errors | T01 | Unit test `can()` phủ 100% ma trận 07-SECURITY | `probe -Scope shared` |
| P1-T04 | `apps/api` khung NestJS: config, pino, Prisma schema 02-DATABASE, migrate, seed, `/health`, Zod pipe, error filter | T02,T03 | `/health` 200; seed tạo 3 user | `probe -Scope api` |
| P1-T05 | Auth (register/login/refresh rotate/logout/me), argon2, cookie | T04 | e2e: flow đầy đủ + reuse detection + rate limit | `probe -Scope api` |
| P1-T06 | Workspaces + Projects CRUD + PermissionService | T05 | e2e cho từng role theo ma trận (bảng test sinh từ `can()`) | `probe -Scope api` |
| P1-T07 | `editor-core` model + commands + scene diff (không UI) | T03 | Unit: mọi command; 2-doc convergence test cho bảng conflict 04-REALTIME | `probe -Scope editor-core` |
| P1-T08 | `editor-core` geometry, selection, tools state machine, history (UndoManager local) | T07 | Unit: resize/rotate/snap; undo chỉ thao tác của mình (2 doc) | `probe -Scope editor-core` |
| P1-T09 | `apps/realtime` Hocuspocus: ticket auth, readOnly viewer, Postgres persistence | T04,T07 | Test: 2 client sync; viewer update bị bỏ; restart server không mất data | `probe -Scope realtime` |
| P1-T10 | API `/realtime-ticket` | T06,T09 | e2e: ticket hợp lệ/hết hạn/sai project | `probe -Scope api` |
| P1-T11 | `packages/ui` tokens + shadcn base; `apps/web` khung Next: auth pages, API client (TanStack Query, refresh interceptor) | T05 | Playwright: đăng ký → vào dashboard | `probe -Scope web` |
| P1-T12 | Dashboard: workspace switcher, project grid, tạo/đổi tên/xoá | T06,T11 | Playwright CRUD + screenshot | `probe -Scope web` |
| P1-T13 | `editor-konva` renderer + Editor page layout (TopBar, Layers, Canvas, Properties, StatusBar) | T08,T11 | Vẽ đủ 5 loại node, transform handles, pan/zoom; 60fps @500 node (bench script) | `probe -Scope web` |
| P1-T14 | Kết nối realtime trên web: provider, presence cursors, remote selection, connection badge, y-indexeddb | T09,T10,T13 | **Eval E1–E4** PASS | `probe -Scope e2e` |
| P1-T15 | Assets: presigned upload, confirm, worker sharp (dimension+thumbnail), drag-drop ảnh vào canvas | T06,T13 | Eval E5 PASS; file 30MB bị từ chối | `probe -Scope e2e` |
| P1-T16 | Layers panel (reorder kéo thả, rename, hide, lock), properties panel đầy đủ, align/distribute, group, clipboard, phím tắt | T13 | Playwright cho từng thao tác | `probe -Scope web` |
| **M1-GATE** | Chạy `harness/evals` E1–E5 + QA M1 | T01–T16 | Tất cả PASS → ghi vào PROGRESS | `probe -Scope gate-m1` |

## M2 — Production-ready

| ID | Task | Phụ thuộc | AC | Probe |
|---|---|---|---|---|
| P1-T17 | Members & Invites (API + UI), đổi role, LAST_OWNER, audit log | M1 | e2e + Playwright; Eval E6 | `probe -Scope e2e` |
| P1-T18 | Project-level role override + Viewer UX read-only | T17 | Eval E7 | `probe -Scope e2e` |
| P1-T19 | Version history: manual + auto (worker cron), preview, restore qua Redis pub/sub | M1 | Eval E8 | `probe -Scope e2e` |
| P1-T20 | Offline/reconnect hardening, ticket refresh, toast node bị xoá, follow user | T14 | Eval E9, E10 | `probe -Scope e2e` |
| P1-T21 | Export PNG (client + server worker), thumbnail project tự sinh | T15 | Eval E11 | `probe -Scope e2e` |
| P1-T22 | Security hardening theo checklist 07 (Helmet, CSP, CORS, throttler Redis, SVG sanitize, gitleaks) | T17 | Checklist 07 tất cả ✅ có evidence | `probe -Scope security` |
| P1-T23 | Performance: rbush hit-test, load 1.000 node ≤ 2s, latency p95 ≤ 150ms (load test 10 client) | T20 | Eval E12 | `probe -Scope perf` |
| P1-T24 | Dockerfile production cho 4 app, `docker-compose.prod.yml`, Caddy TLS, GitHub Actions CI (lint, test, e2e, build images) | T22 | Từ máy sạch: `docker compose -f infra/docker-compose.prod.yml up` chạy, CI xanh | `probe -Scope deploy` |
| P1-T25 | Docs người dùng + README + runbook vận hành | T24 | README đủ để dev mới chạy trong ≤ 15 phút | review |
| **M2-GATE** | E1–E12 + QA gate 09 đầy đủ | T17–T25 | PASS → Phase 1 DONE | `probe -Scope gate-m2` |

## Phase 1.5 — Web Expansion (ADR-005)

| ID | Task | Phụ thuộc | AC | Probe |
|---|---|---|---|---|
| P1.5-T01 | Frame / Artboard + Clipping & Export đa định dạng (PNG, SVG, PDF, JPG, WebP) | M2-GATE | Tạo Frame với preset, bật/tắt `clipContent`, kéo node vào/ra Frame tự gắn `parentId`, export SVG/PDF/JPG/WebP/PNG (toàn bộ, vùng chọn, hoặc theo Frame) | `probe -Scope shared`, `editor-core`, `api`, `web` |
| P1.5-T02 | Effects & Design Tools (Gradient fill, Drop Shadow, Blur, Smart Guides đo khoảng cách) | P1.5-T01 | Gradient linear/radial, drop shadow, blur đồng bộ Yjs + Konva + SVG export; giữ `Alt` hiện đường đo khoảng cách `px` | `probe -Scope editor-core`, `web` |
| P1.5-T03 | Comments & Review trực tiếp trên Canvas (Realtime) | P1.5-T02 | Ghim comment theo tọa độ/node, reply thread, resolve/reopen, Viewer được comment, cập nhật realtime 2 trình duyệt | `probe -Scope api`, `realtime`, `web` |
| P1.5-T04 | Public Share Link (Read-only) & Thư viện Templates | P1.5-T03 | Link `/share/[token]` xem realtime không cần login (read-only), tắt/hết hạn trả 404; tạo project từ starter templates | `probe -Scope api`, `web` |
| P1.5-T05 | OAuth (Google / GitHub) & Quên mật khẩu qua Email | P1.5-T04 | Flow quên mật khẩu gửi email qua Mailpit, reset revoke refresh token cũ; OAuth2 state/PKCE cho Google & GitHub | `probe -Scope api`, `web` |
| **P1.5-GATE** | Regression toàn bộ Phase 1 + Phase 1.5 & Security gate | P1.5-T01..T05 | `probe -Scope gate-m2` + `probe -Scope security` + toàn bộ test Phase 1.5 PASS | `probe -Scope gate-m2`, `security` |

## Phase 2 & 3 — AI-Driven 3D, Physics & Film Studio (ADR-006)

| ID | Task | Phụ thuộc | AC | Probe |
|---|---|---|---|---|
| P2-T01 | 3D Document Schema (`@nova/shared`) & Headless `packages/scene3d-core` + `Project.kind` & `.glb` upload | P1.5-GATE | Unit test `scene3d-core` 2-doc convergence + local undo + headless boundary; API hỗ trợ `kind: STUDIO_3D` và `.glb` asset | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T02 | Three.js Viewport (`packages/editor-three`) & 3D Studio UI + 3D Public Share | P2-T01 | Viewport 3D PBR + Orbit/Transform gizmo + Outliner/Properties + đồng bộ realtime Yjs + `/share/[token]` 3D | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T03 | Realtime Physics Engine (`Rapier3D` Rust/WASM) & Bake Physics to Keyframes | P2-T02 | Mô phỏng trọng lực/va chạm Rigid Body realtime + Play/Pause/Reset + Bake quỹ đạo vào `Y.Doc` keyframes | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T04 | NOVA MCP Server (`apps/mcp`) & AI Studio Chat (Gemini / GPT / Ollama Local) | P2-T03 | Bộ AI Tools (Zod-validated + RBAC) tạo vật thể/vật liệu/vật lý/camera; kết nối MCP ngoài + AI Chat Sidebar trong Web | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T05 | AI Text/Image-to-3D Pipeline (`apps/worker` Tripo3D + Local GPU HTTP adapter) | P2-T04 | Queue `gen3d-process` sinh `.glb` lưu S3 + tự chèn node vào scene 3D; unit test mock adapter + RBAC | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T06 | 3D Keyframe Timeline & Fast MP4 Video Export (WebCodecs / FFmpeg worker) | P2-T03 | Timeline đa track (Camera/Object/Physics) với nội suy mượt + job FFmpeg ghép khung hình thành MP4 | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T07 | Headless Blender Cinema Render & Advanced Simulation Adapter | P2-T06 | `compileScene3DToBlenderPy` an toàn chống injection + worker job `blender-render` (Cycles/EEVEE) | `pnpm build`, `test`, `lint`, `typecheck` |
| P2-T08 | Desktop App (`apps/desktop` — Tauri v2 + Rust Local AI/FFmpeg/Blender Bridge) | P2-T07 | Scaffold Tauri v2 Rust shell phát hiện Ollama/FFmpeg/Blender local + lưu/mở file `.nova` | `cargo check` (nếu có Rust), `pnpm build` |
| **P2-GATE** | Full regression Phase 1 + 1.5 + 2 & Security probe | P2-T01..T08 | `pnpm build`, toàn bộ unit tests, `probe -Scope security` PASS | `probe -Scope security`, `pnpm test` |

---

## Phase 4 — Pro 3D Film Studio, Live 2D↔3D Bridge & Multi-Step AI Director (`ADR-007`)

| ID | Task | Phụ thuộc | Acceptance Criteria | Probe |
|---|---|---|---|---|
| **P4-T01** | Schema 3D mở rộng, `@nova/scene3d-core`, 3D Templates & Prisma `Studio3DJob` | P2-GATE | `text3d`, `textureBinding`, `bezierHandles`, `joints`, `forces`, `cameraCuts`, `audioTracks`, `postProcessing`, `Studio3DJob` DB model + audio upload | `@nova/shared`, `@nova/scene3d-core`, `prisma` |
| **P4-T02** | Nâng cấp `@nova/editor-three` (IBL, Bloom, Active Camera, 3D Text, GLB Export, Joints/Forces/Collisions) | P4-T01 | `RoomEnvironment` IBL, `UnrealBloomPass`, `GLTFExporter`, timeline capture, Rapier3D joints/impulses/collision frames pass unit tests | `pnpm --filter @nova/editor-three test` |
| **P4-T03** | Multi-Step AI Director (12 tools, 5 rounds, SSRF guard) & MCP sync | P4-T01 | 12 tools cho LLM & `apps/mcp`, multi-turn agent loop, SSRF guard chặn private IP, VIEWER 403 | `api test`, `mcp test` |
| **P4-T04** | Cầu nối 2D↔3D API (Frame PNG texture, 3D snapshot → 2D asset) | P4-T01 | `GET 2d-frames`, `GET texture`, `POST snapshot-to-2d` kiểm tra RBAC 2 chiều | `api test` |
| **P4-T05** | Worker FFmpeg Video+Audio mux, Procedural Impact SFX WAV & Blender `.glb` bundler | P4-T01 | FFmpeg mux PNG frames + WAV/audio ra MP4 (H.264+AAC), cập nhật DB `Studio3DJob`, bundle `.glb` cho Blender | `worker test` |
| **P4-T06** | Pro Web UI (`Studio3DWorkspace`, `Timeline3DPanel`, `Export3DDialog`, `SpatialComments3D`, phím tắt, 3D Templates) | P4-T02..T05 | Timeline camera cuts + audio + bezier, Export MP4/GLB/PY/2D, 3D comments `(x,y,z)`, phím tắt `W/E/R/K/Space/C/F`, `next build` PASS | `web build`, `web typecheck`, `web lint` |
| **P4-T07** | Unit/Integration tests toàn diện cho Phase 4 | P4-T01..T06 | Tất cả package tests PASS không skip | `pnpm test` |
| **P4-GATE** | Migration PostgreSQL, Full Monorepo Build/Test & Security Probe | P4-T07 | `prisma migrate deploy`, `pnpm build` (13/13), `pnpm test` PASS, `probe -Scope security` 6/6 PASS | `probe -Scope security` |
