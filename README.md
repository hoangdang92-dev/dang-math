# DangMath (Vite + TypeScript)

Ứng dụng web PWA dành cho giáo viên Toán: **Soạn thảo LaTeX (`ex_test`)**, **Ngân hàng câu hỏi ID6**, **Kiểm duyệt AI (Gemini) & Lọc trùng**, **Ma trận đề** và **Kho mẫu soạn**.

## Cấu trúc thư mục

```text
dangmath/
├── index.html                 # Khung HTML chính
├── package.json               # Cấu hình npm & dependencies (Vite, TypeScript, Tailwind v4, KaTeX, JSZip)
├── tsconfig.json              # Cấu hình TypeScript (strict mode)
├── vite.config.ts             # Cấu hình Vite build & tách chunk vendor
├── netlify.toml               # Cấu hình Netlify tự động build từ `dist/`
├── public/                    # Tài nguyên tĩnh (copy thẳng vào dist/)
│   ├── ex_test.sty            # Gói LaTeX ex_test đi kèm khi biên dịch PDF online
│   ├── icon.svg               # Icon ứng dụng PWA
│   ├── manifest.json          # Cấu hình cài đặt PWA
│   └── sw.js                  # Service Worker cache offline (kể cả KaTeX/JSZip/CSS)
└── src/
    ├── main.ts                # Điểm khởi chạy ứng dụng
    ├── styles.css             # Tailwind CSS v4 + KaTeX + giao diện Sáng/Tối
    ├── types.ts               # Định nghĩa kiểu dữ liệu TypeScript
    ├── state.ts               # Quản lý trạng thái tập trung & lưu debounce
    ├── storage.ts             # Lưu trữ IndexedDB (tự chuyển dữ liệu cũ từ localStorage)
    ├── utils.ts               # Hàm tiện ích, escape HTML/XSS an toàn, thu hồi Blob URL
    ├── data/
    │   ├── id6_catalog.json   # 1.295 mã ID6 (tải lazy khi cần)
    │   ├── id6_chapters.json  # Danh sách tên chương ID6
    │   └── templates.json     # Kho 6 mẫu soạn LaTeX
    └── modules/
        ├── id6.ts             # Phân tích ID6 & parser \begin{ex|bt|vd|cau}
        ├── ui.ts              # Điều hướng tab, toast nổi, banner, theme Sáng/Tối
        ├── latexPreview.ts    # Live Preview KaTeX (chống XSS, đồng bộ 2 chiều)
        ├── editor.ts          # Trình soạn thảo 3 cột, rAF highlight, Ctrl+Click \input, biên dịch PDF
        ├── bank.ts            # Quản lý Ngân hàng ID6 & dữ liệu mẫu
        ├── aiAudit.ts         # Kiểm duyệt ID6 bằng Gemini AI & lọc trùng có cache 3-gram
        ├── matrix.ts          # Nhận diện ma trận PDF/ảnh, bốc đề & biên dịch PDF online
        ├── similar.ts         # Tạo câu tương tự bằng AI & tìm câu tương tự trong ngân hàng
        ├── templates.ts       # Kho mẫu soạn LaTeX
        ├── drive.ts           # Đồng bộ Google Drive OAuth 2.0
        └── resizers.ts        # Thanh kéo giãn độ rộng 3 cột
```

## Chạy thử & Build

Yêu cầu máy đã cài **Node.js 20+**.

```bash
# 1. Cài đặt thư viện
npm install

# 2. Chạy môi trường phát triển (tự tải lại khi sửa code)
npm run dev

# 3. Kiểm tra kiểu TypeScript
npm run typecheck

# 4. Đóng gói bản production vào thư mục dist/
npm run build

# 5. Xem trước bản production cục bộ
npm run preview
```

## Chạy site trực tiếp trên GitHub Pages (Khuyên dùng)

Dự án đã cấu hình sẵn workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) và `base: './'` nên chạy thẳng được tại `https://<ten-github>.github.io/<ten-repo>/` mà không cần sửa đường dẫn.

1. Tạo một repository mới trên GitHub (ví dụ `dangmath`).
2. Đẩy code lên nhánh `main`:
   ```bash
   git remote add origin https://github.com/<ten-github>/<ten-repo>.git
   git push -u origin main
   ```
3. Vào repo trên GitHub → **Settings** → **Pages** → mục **Build and deployment** → **Source** chọn **GitHub Actions**.
4. Chờ ~1 phút ở tab **Actions** chạy xong là web online tại `https://<ten-github>.github.io/<ten-repo>/`.
   - *(Lưu ý đồng bộ Google Drive:)* Nếu dùng tính năng **☁ Drive**, hãy thêm origin `https://<ten-github>.github.io` vào mục **Authorized JavaScript origins** của OAuth Client ID trong Google Cloud Console.

## Đưa lên Netlify (tùy chọn dự phòng)

- **Cách 1:** Kết nối repo GitHub với Netlify. File `netlify.toml` đã cấu hình sẵn `command = "npm run build"` và `publish = "dist"`.
- **Cách 2:** Chạy `npm run build`, sau đó kéo thả thư mục `dist/` vào mục **Netlify → Deploys**.

## Các lỗi đã được sửa so với bản đơn file cũ

1. Khôi phục đầy đủ `main.tex` / dự án đã lưu trong trình soạn thảo khi mở lại web.
2. Sửa nút **Nạp dữ liệu mẫu** (bị lỗi ký tự escape `\b`, `\t`, `\f` khiến nạp ra 0 câu).
3. Sửa các chuỗi escape LaTeX bị mất `\` trong prompt tạo câu tương tự AI, gợi ý `\int\limits`, thông báo `\input{}` và comment CSS.
4. Chống lỗi XSS & nuốt công thức toán chứa `<`, `>` trong Live Preview KaTeX.
5. Bỏ dấu `{ }` thừa quanh tiêu đề `\Large\bfseries`, sửa rớt dòng header Live Preview, sửa căn chỉnh phương án A/B/C/D.
6. Chuyển toast thông báo xuống góc phải dưới màn hình để không cắt mất tab **📚 Kho mẫu soạn**.
7. Nâng cấp lưu trữ từ `localStorage` (~5 MB) lên **IndexedDB** (tự migrate dữ liệu cũ), debounce khi gõ & dùng `requestAnimationFrame` cho syntax highlight.
8. Cập nhật danh sách model Gemini (`gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.8-flash`), bỏ `gemini-2.5-flash` đã ngừng hỗ trợ.
9. Thu hồi `URL.revokeObjectURL()` tránh rò rỉ bộ nhớ, đóng gói sẵn KaTeX/JSZip/Tailwind vào `dist/` để PWA hoạt động tốt hơn khi mất mạng.
