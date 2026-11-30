# Hướng dẫn Deploy NOVA STUDIO miễn phí 0đ (không cần thẻ)

Kiến trúc **$0/tháng** (đăng nhập tất cả bằng tài khoản GitHub):
- **PostgreSQL + S3 Storage**: **Supabase** (Free 500 MB DB + 1 GB Storage)
- **Redis**: **Upstash Redis** (Free 500k lệnh/tháng)
- **Backend (`api` + `realtime` + `worker` gộp 1 container)**: **Render Free** (750 giờ/tháng, 512 MB RAM)
- **Frontend (`apps/web`)**: **Vercel Hobby** (Free)

> **Lưu ý gói Free:** Render Free tự ngủ sau 15 phút không có người truy cập (lần mở lại đầu tiên chậm ~30–50 giây). Tuyệt đối không gắn thẻ ngân hàng để đảm bảo chi phí luôn là `0đ`.

---

## Bước 1: Tạo Database & Storage trên Supabase (Free)

1. Vào https://supabase.com → **Start your project** → đăng nhập bằng **GitHub**.
2. Tạo Project mới (chọn Region **Singapore** cho nhanh, đặt Database Password và lưu lại).
3. Lấy **`DATABASE_URL`**:
   - Vào **Connect** (nút trên thanh trên cùng) → chọn **Session pooler** (hoặc Transaction pooler nếu cần IPv4) → copy chuỗi `postgresql://...` và thay `[YOUR-PASSWORD]` bằng mật khẩu DB vừa đặt.
4. Tạo S3 Bucket & lấy S3 Keys:
   - Vào **Storage** → **New bucket** → đặt tên `nova-assets` → bấm Create.
   - Vào **Project Settings → Storage → S3 Access Keys** → bấm **New access key** để lấy `Access Key ID` và `Secret Access Key`.
   - Endpoint S3 của Supabase có dạng:
     `https://<PROJECT_REF>.supabase.co/storage/v1/s3`
     và Region hiển thị ngay bên cạnh (vd `ap-southeast-1`).

---

## Bước 2: Tạo Redis trên Upstash (Free)

1. Vào https://upstash.com → đăng nhập bằng **GitHub**.
2. Bấm **Create Database** → chọn Type **Regional**, Region **ap-southeast-1 (Singapore)** → Plan **Free**.
3. Trong trang chi tiết database, copy mục **`REDIS_URL`** (dạng `rediss://default:...@...upstash.io:6379`).

---

## Bước 3: Deploy Backend lên Render Free

1. Vào https://dashboard.render.com → đăng nhập bằng **GitHub**.
2. Bấm **New + → Blueprint** → chọn repository `An071003/Nova-Studio` (Render tự đọc file `render.yaml` và `infra/Dockerfile.render-free`).
3. Điền các biến môi trường còn thiếu:
   - `DATABASE_URL`: chuỗi Postgres từ Bước 1
   - `REDIS_URL`: chuỗi Redis `rediss://...` từ Bước 2
   - `S3_ENDPOINT` và `S3_PUBLIC_ENDPOINT`: `https://<PROJECT_REF>.supabase.co/storage/v1/s3`
   - `S3_REGION`: region hiển thị trong Supabase Storage (vd `ap-southeast-1`)
   - `S3_ACCESS_KEY` và `S3_SECRET_KEY`: từ Bước 1
   - Tạm điền `WEB_URL` = `http://localhost:3000`, `CORS_ORIGINS` = `http://localhost:3000` (sẽ cập nhật bằng link Vercel ở Bước 4)
   - `API_URL` và `REALTIME_URL`: tạm để `http://localhost:10000` (sau khi Render tạo xong link `https://<ten-service>.onrender.com`, cập nhật `API_URL=https://<ten-service>.onrender.com` và `REALTIME_URL=wss://<ten-service>.onrender.com/ws`)
4. Bấm **Apply** và chờ ~5–8 phút để Docker build và chạy `prisma migrate deploy` tự động.
5. Kiểm tra link health: mở `https://<ten-service>.onrender.com/api/v1/health` thấy trả về `{"status":"ok"...}` là Backend đã sống.

*(Tùy chọn — nạp 3 tài khoản demo `owner@nova.dev` / `editor@nova.dev` / `viewer@nova.dev` pass `Passw0rd!`: mở **Shell** trên Render hoặc chạy tạm từ máy local `DATABASE_URL="<chuỗi Supabase>" pnpm db:seed`.)*

---

## Bước 4: Deploy Frontend (`apps/web`) lên Vercel

1. Vào https://vercel.com → đăng nhập bằng **GitHub**.
2. Bấm **Add New... → Project** → Import repo `An071003/Nova-Studio`.
3. Ở mục **Root Directory**: giữ nguyên root (hoặc chọn `apps/web`, nhưng lưu ý giữ nguyên root repo để `pnpm install` nhận workspace `@nova/*`, Vercel sẽ tự đọc `vercel.json`).
   - Nếu Vercel hỏi Build Settings:
     - **Install Command**: `pnpm install --frozen-lockfile`
     - **Build Command**: `pnpm --filter web build`
     - **Output Directory**: `apps/web/.next`
4. Thêm **Environment Variables** trên Vercel:
   - `API_URL` = `https://<ten-service>.onrender.com` *(không có `/api/v1` ở cuối)*
   - `NEXT_PUBLIC_API_URL` = `/api/v1` *(giữ nguyên `/api/v1` để Vercel rewrite proxy cookie đăng nhập cùng origin)*
   - `NEXT_PUBLIC_REALTIME_URL` = `wss://<ten-service>.onrender.com/ws`
5. Bấm **Deploy** để nhận domain `https://<ten-app>.vercel.app`.

---

## Bước 5: Nối link Vercel ngược lại vào Render

Quay lại Render Dashboard → **Environment** của `nova-studio-backend`, cập nhật 4 biến sau và bấm **Save Changes** (Render tự restart):
- `WEB_URL` = `https://<ten-app>.vercel.app`
- `CORS_ORIGINS` = `https://<ten-app>.vercel.app`
- `API_URL` = `https://<ten-service>.onrender.com`
- `REALTIME_URL` = `wss://<ten-service>.onrender.com/ws`

Xong! Mở `https://<ten-app>.vercel.app` là dùng được cả 2D Canvas, 3D Studio, lưu project và cộng tác realtime.
