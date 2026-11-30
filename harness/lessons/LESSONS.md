# LESSONS — Improvement library (Harness² "harnessing-level learning")

Chỉ ghi bài học **tổng quát hoá được** và **có bằng chứng**. Đọc theo tag module ở bước LOAD.
Lesson `confidence: high` được dùng ≥ 3 lần → skill `nova-harness-evolve` promote thành rule/probe check.

## Template
```
### L-NNN <tiêu đề ngắn>  #<module> #<topic>
- Date / Task: 2026-11-14 / P1-T07
- Symptom: <lỗi quan sát được, trích log>
- Root cause: ...
- Fix / Pattern: ... (snippet ngắn nếu cần)
- Evidence: <probe trước FAIL → sau PASS>
- Confidence: low | medium | high · Uses: 0
```

## Seed lessons (kiến thức nền, confidence medium — cần xác nhận trong dự án)

### L-001 Y.Text phải gắn vào doc trước khi đọc  #editor-core #yjs
- Symptom: `Invalid access: Add Yjs type to a document before reading data.`
- Fix: tạo `new Y.Text()`, `nodeMap.set('text', ytext)` bên trong transact, sau đó mới `insert`.
- Confidence: medium · Uses: 0

### L-002 UndoManager cần trackedOrigins  #editor-core #history
- Symptom: Undo hoàn tác cả thay đổi của người khác hoặc không làm gì.
- Fix: `new Y.UndoManager(nodes, { trackedOrigins: new Set([LOCAL_ORIGIN]), captureTimeout: 500 })`; mọi command transact với `LOCAL_ORIGIN`.
- Confidence: medium · Uses: 0

### L-003 Playwright multiplayer flaky do chờ sai điều kiện  #web #e2e
- Fix: chờ `connection-status[data-state=connected]` và `expect.poll(scene)`; không dùng `waitForTimeout`.
- Confidence: medium · Uses: 0

### L-004 Konva re-render chậm khi đi qua React state  #editor-konva #perf
- Fix: cập nhật node Konva trực tiếp từ `SceneDiff` (`shape.setAttrs`, `layer.batchDraw()`); React chỉ dựng khung.
- Confidence: medium · Uses: 0

### L-005 MinIO presigned URL sai host trong Docker  #api #infra
- Symptom: Browser nhận URL `http://minio:9000/...` không truy cập được.
- Fix: dùng `S3_PUBLIC_ENDPOINT` riêng để ký URL cho browser; endpoint nội bộ cho server.
- Confidence: medium · Uses: 0

### L-006 Workspace dual ESM/CJS cần top-level `main`/`types` cho NestJS CJS  #monorepo #shared
- Date / Task: 2026-11-14 / P1-T01
- Symptom: `TS2307: Cannot find module '@nova/shared'` dưới `moduleResolution: Node10/Node` khi chỉ có `exports`.
- Root cause: `moduleResolution: Node10` không đọc `exports` của `package.json`.
- Fix / Pattern: Đặt `"main": "./dist/cjs/index.js"`, `"module": "./dist/esm/index.js"`, `"types": "./dist/cjs/index.d.ts"` cùng `exports`, compile dual ESM+CJS qua `packages/config/scripts/dual-build.mjs`.
- Evidence: `probe.ps1 -Scope all` trước FAIL (4 steps) → sau PASS (6/6 steps).
- Confidence: high · Uses: 1

### L-007 Windows Docker Desktop daemon & MinIO image  #infra
- Date / Task: 2026-11-14 / P1-T02
- Symptom: Non-daemon `run_command` kills Docker Desktop when command returns; `minio/minio:latest` returns `pull access denied`; `docker compose up --wait` fails on one-shot init containers (`exited (0)`).
- Fix / Pattern: Start Docker Desktop via `Start-Process "...\Docker Desktop.exe" -Wait` with `IsDaemon: true`. Use `pgsty/silo:latest` with inline `curl --aws-sigv4` bucket init + `HEAD` check in `minio` healthcheck.
- Evidence: `probe.ps1 -Scope infra` trước FAIL → sau PASS (`nova-postgres`, `nova-redis`, `nova-minio`, `nova-mailpit` Healthy).
- Confidence: high · Uses: 1

### L-008 NestJS DI trong Vitest cần `@Inject(...)` tường minh  #api #testing
- Date / Task: 2026-11-14 / P1-T04
- Symptom: Vitest (esbuild) không emit `design:paramtypes` cho constructor injection nên NestJS không resolve dependency nếu thiếu `@Inject`.
- Fix / Pattern: Luôn gắn `@Inject(DependencyClass)` trên mọi tham số constructor trong NestJS controller/service/guard.
- Evidence: `test/health.e2e-spec.ts` 2/2 PASS dưới Vitest không cần `unplugin-swc`.
- Confidence: high · Uses: 1

### L-009: [realtime] @hocuspocus/provider shared websocketProvider requires attach() and minDelay <= delay
- **Rule**: When passing an explicit `HocuspocusProviderWebsocket` instance via `websocketProvider`, `HocuspocusProvider` sets `manageSocket = false` and skips `attach()`, so callers must set `autoConnect: false` on the socket, create `HocuspocusProvider`, call `provider.attach()`, and then call `socket.connect()`. When customizing retry delays on `HocuspocusProviderWebsocket`, always specify `minDelay <= delay` (default `minDelay` is `1000`, so overriding `delay` alone throws inside `@lifeomic/attempt` before attempting a WebSocket connection).
- **Proof**: Initial `apps/realtime/test/realtime.test.ts` runs timed out with `[opened=false statuses= maxErr=Error: delay cannot be less than minDelay]`; fixing `provider.attach()`, `autoConnect: false`, and `minDelay: 50` yielded `PROBE PASS: 5 step(s)` (`4/4` tests in 1.14s).

### L-010: [editor-konva] Konva 9.x requires `Bundler` moduleResolution and explicit Vitest browser alias `#testing #editor-konva`
- **Date / Task**: 2026-11-14 / P1-T13
- **Symptom**: `konva@9.3.22` exposes `"main": "./lib/index-node.js"` (which calls `require("canvas")`) and `"browser": "./lib/index.js"` without `"exports"`. `tsconfig` with `moduleResolution: "NodeNext"` breaks Konva/DOM typing, and Vitest SSR/Node transform resolves `"main"` (`index-node.js`) even with `conditions: ['browser']`, failing with `Cannot find module 'canvas'`. Next.js server/client bundling can also resolve `canvas` unless configured.
- **Fix / Pattern**: Extend `tsconfig.react.json` (`moduleResolution: "Bundler"`) in `@nova/editor-konva`; in `vitest.config.ts` of `@nova/editor-konva` and `apps/web`, alias `/^konva$/` to `createRequire(import.meta.url).resolve('konva/lib/index.js')`; set `webpack.resolve.alias.canvas = false` in `apps/web/next.config.ts` and dynamically `import('@nova/editor-konva')` inside `useEffect` on client canvas mount.
- **Evidence**: `pnpm --filter @nova/editor-konva test` 3/3 PASS (incl. 500-node `<16.6ms`/frame bench), `pnpm --filter web test` 3/3 PASS, `pnpm --filter web build` PASS, Playwright `editor.spec.ts` PASS.
- **Confidence**: high · Uses: 2

### L-011: [realtime] @hocuspocus/server `Connection.close()` sends Close message without closing the WebSocket `#realtime #hocuspocus`
- **Date / Task**: 2026-11-14 / P1-T17
- **Symptom**: Calling `conn.close({ code: 4403, reason: 'Role updated' })` on an active document connection removes the connection from `Document` and emits `MessageType.Close`, so `HocuspocusProviderWebsocket` never receives a TCP/WS close frame and never reconnects to fetch a refreshed ticket.
- **Root cause**: In `@hocuspocus/server` v4.8, `Connection.close(event)` only sends `OutgoingMessage.writeCloseMessage(...)` over the multiplexed socket; terminating the peer socket requires closing `conn.webSocket`.
- **Fix / Pattern**: Send any stateless notice (`conn.sendStateless(...)`), call `conn.close({ code, reason })` to run Hocuspocus cleanup hooks, and call `conn.webSocket.close(code, reason)` so `HocuspocusProviderWebsocket` fires `onClose` and reconnects via `token()` for a new RBAC ticket. Also avoid caching React Query modal member queries (`staleTime: 0` + `invalidateQueries` on dialog open).
- **Evidence**: `apps/realtime/test/realtime.test.ts` role-change close test timed out at 5000ms before fix → `5 passed (5)` (`probe -Scope realtime` PASS 5/5) + Playwright `E6` (`probe -Scope e2e` PASS 5/5) after fix.
- **Confidence**: high · Uses: 1

### L-012: [editor-core] Concurrent `Y.Map` key writes (`updatedAt`) alongside `Y.Text` edits cause `Y.UndoManager` to delete active keys to `undefined` `#realtime #yjs #editor-core`
- **Date / Task**: 2026-11-14 / P1-T20
- **Symptom**: When two peers concurrently execute `editText` on the same node, calling `undo()` on the peer with higher `clientID` deleted `nodeMap.get('updatedAt')` completely (`undefined`), causing Zod `CanvasNodeSchema.safeParse` in `readNodeFromMap` to return `null` and hide the entire node (`tA: undefined, tB: undefined`).
- **Root cause**: `handleEditText` wrote `nodeMap.set('updatedAt', Date.now())` inside the same `LOCAL_ORIGIN` transaction as `Y.Text.insert`. Yjs LWW ordered the remote `updatedAt` item alongside the local one; `Y.UndoManager` (`ignoreRemoteMapChanges = false`) then returned `null` from `redoItem` (refusing to restore the original `updatedAt` behind a concurrent peer key) yet still executed `itemsToDelete` on the active local `updatedAt` item.
- **Fix / Pattern**: Never touch LWW `Y.Map` metadata keys (`updatedAt`) during in-place `Y.Text` edits (`handleEditText` / `handleSetText` when `Y.Text` is already attached), guard `Y.UndoManager` `deleteFilter` so active `nodeMap` property items (`parent._map.get(parentSub) === item && item.left !== null`) are never deleted when `redoItem` skips restoration, and default missing `updatedAt` in `readNodeFromMap`.
- **Evidence**: Deterministic unit test `concurrent editText undo reverts only local insertion regardless of clientID order` (`[1, 2]` and `[2, 1]`) + `probe -Scope editor-core` PASS (`22/22`) + Playwright `E10` + `probe -Scope e2e` PASS (`10/10`).
- **Confidence**: high · Uses: 1

### L-013: [api] Auth refresh throttler and Redis rate-limit keys collide across sequential localhost E2E runs `#api #testing #security`
- **Date / Task**: 2026-11-14 / P1-T21
- **Symptom**: Running >10 Playwright specs against localhost within 60s tripped hardcoded `limit: 30` on `POST /auth/refresh`, producing `429 Too Many Requests` redirects to `/login` in later specs; Vitest API E2E runs also shared throttler counters in Redis.
- **Root cause**: All browser E2E runs share `127.0.0.1` IP and invoke `/auth/refresh` on page reloads/tabs, hitting the global strict throttle counter within a 60s window.
- **Fix / Pattern**: Keep strict production limits when `NODE_ENV === 'production'`, read `NOVA_E2E_THROTTLE_LIMIT` for non-production test runners (`playwright.config.ts`), and namespace `RedisThrottlerStorage` keys by UUID when `process.env.VITEST` is set.
- **Evidence**: `probe -Scope e2e` before (`E8` 429 redirect after `E11`) → after (`E1–E12` `12 passed` via `probe -Scope gate-m2` + `api test:e2e` `8/8` files / `13/13` tests).
- **Confidence**: high · Uses: 2

### L-014: [web] Deduplicate proactive token refresh before parallel cold-tab requests `#web #auth #perf`
- **Date / Task**: 2026-11-14 / P1-T23
- **Symptom**: Direct navigation to `/project/[id]` in a fresh tab fired `getMe()` and `getProject()` in parallel before `accessToken` existed in memory, emitting initial `401 Unauthorized` browser console errors even when the HttpOnly refresh cookie succeeded.
- **Root cause**: `NovaApiClient.authorizedFetch` only refreshed after catching a `401`, so concurrent cold-start calls hit the API unauthenticated first.
- **Fix / Pattern**: In `NovaApiClient.authorizedFetch`, when `!this.accessToken && !skipAuthRefresh`, await the deduplicated `refreshAccessToken()` promise before dispatching requests.
- **Evidence**: Eval `E12` (`1,000` nodes load `1662.3ms`, `3,000` ops `p95=1.1ms`, `0` browser/console/page errors).
- **Confidence**: high · Uses: 1

### L-015: [infra] Monorepo pnpm Dockerfiles and SigV4 compose healthchecks `#infra #security #deploy`
- **Date / Task**: 2026-11-14 / P1-T24
- **Symptom**: Package `tsc` builds inside multi-stage Dockerfiles failed looking for `/app/tsconfig.base.json`; `pnpm deploy` on pnpm v10 rejected workspace resolution without `--legacy`; `curl --user` in compose/docs triggered `gitleaks` `curl-auth-user`.
- **Root cause**: Workspace `tsconfig.json` extends root `../../tsconfig.base.json`, and `curl --user user:pass` on CLI/compose triggers secret scanners even with env substitution.
- **Fix / Pattern**: `COPY tsconfig.base.json ./` (and `apps/api/prisma` for `@prisma/client`) into monorepo Dockerfile builder stages; supply SigV4 credentials to `curl` via `printf 'user = "%s:%s"\n' ... | curl -K -` stdin config in compose (`pgsty/silo:latest`) and runbooks.
- **Evidence**: `probe -Scope deploy` PASS (8/8 prod Compose services healthy via Caddy `:80`) + `probe -Scope security` PASS (`pnpm audit` 0 high/crit, `gitleaks` 0 leaks).
- **Confidence**: high · Uses: 1

### L-016: [editor-three] Never append cache-busting query params to S3 presigned URLs, and allow `blob:` in `connect-src` CSP for embedded GLB textures `#3d #security #web`
- **Date / Task**: 2026-11-29 / P5-GATE
- **Symptom**: (1) Reloading a `.glb` asset by appending `&v=N` triggered HTTP `403 SignatureDoesNotMatch` from MinIO/S3; (2) `THREE.GLTFLoader` parsed embedded binary PNG textures into `blob:` URLs which failed with CSP `"connect-src 'self' http: https: ws: wss:"` refusal, turning textured meshes white.
- **Root cause**: AWS SigV4 presigned URLs sign exact query string keys (`X-Amz-Signature`); any extra query param invalidates the signature, whereas re-calling `/assets/:id/url` already mints a unique fresh URL. Meanwhile `GLTFLoader` loads embedded `bufferView` images via `fetch(blob:...)`, governed by `connect-src` rather than `img-src`.
- **Fix / Pattern**: In `packages/editor-three/src/three-renderer.ts`, skip appending `?v=...` whenever `/[?&]X-Amz-Signature=/i.test(url)` matches; in `apps/web/next.config.ts`, include `blob: data:` inside `connect-src`.
- **Evidence**: Live browser E2E (`http://localhost:3000/project/cmx1a9euc0007vi38hkg7g1ez`): `.glb` fetch HTTP `200 OK`, `33,372 tris`, and embedded bronze/gold/crimson textures loaded cleanly.
- **Confidence**: high · Uses: 1

### L-017: [realtime] `reconcileDocToSnapshot` must include `scene3dNodes` & `scene3dEnv` so active 3D sessions sync AI/API edits instead of overwriting them `#realtime #3d #yjs`
- **Date / Task**: 2026-11-29 / P5-PATCH
- **Symptom**: API/Worker updates (`generate3DModel`, `executeTool`) saved new `scene3dNodes` to Postgres and published `nova:restore:<projectId>`, yet an already-open 3D browser tab kept old `scene3dNodes` and wrote them back over Postgres on reconnect/debounce.
- **Root cause**: `apps/realtime/src/restore.ts` (`reconcileDocToSnapshot`) only reconciled 2D Canvas roots (`meta`, `pages`, `nodes`, `assets`) and ignored `scene3dNodes` and `scene3dEnv`.
- **Fix / Pattern**: Reconcile `scene3dNodes` (`Y.Map<Y.Map<unknown>>`) and `scene3dEnv` inside `reconcileDocToSnapshot` under `RESTORE_ORIGIN` and add a unit test in `apps/realtime/src/index.test.ts`.
- **Evidence**: `apps/realtime` `6/6` PASS; live browser verification showed `61,370 tris` `TripoSRMesh3D` synced immediately across Postgres + Hocuspocus (`0` console/HTTP errors).
- **Confidence**: high · Uses: 1

### L-018: [web] Next.js 15 `/api/v1/:path*` rewrite proxy truncates POST bodies at `10 MB` unless `experimental.middlewareClientMaxBodySize` is raised `#web #api #3d`
- **Date / Task**: 2026-11-29 / P6-GATE
- **Symptom**: Uploading 181 captured `1280×720` JPEG frames (`~26.4 MB` JSON payload) to `POST /api/v1/projects/:id/3d/render` via `http://localhost:3000/api/v1/...` returned HTTP `500` while Express (`app.setup.ts` set to `80mb`) logged `BadRequestError: request aborted ... expected: 26407734, received: 10485760`.
- **Root cause**: Next.js 15 (`next-server.js` `getCloneableBody`) caps buffered/proxied request bodies via `experimental.middlewareClientMaxBodySize`, which defaults to `10485760` bytes (`10 MB`), aborting the stream mid-upload even when upstream Express allows `80mb`.
- **Fix / Pattern**: Keep `apps/web/next.config.ts` `experimental.middlewareClientMaxBodySize` (`'80mb'`) aligned with `apps/api/src/app.setup.ts` `express.json({ limit: '80mb' })` whenever increasing large API payload limits.
- **Evidence**: Rebuilt `apps/web`, re-ran browser `Render MP4` (`181` frames `1280×720`), verified HTTP `200`, `ffprobe` (`h264 1280x720 30/1`, `aac 44100Hz`, `6.000000s`), `pnpm build` 13/13 PASS, `pnpm test` 95/95 PASS, `probe -Scope security` 6/6 PASS.
- **Confidence**: high · Uses: 1
