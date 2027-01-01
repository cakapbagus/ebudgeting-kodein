# Aplikasi Anggaran Sekolah (KODEIN)

Sistem pengelolaan anggaran, pengajuan barang/dana/reimburse, belanja modal (CapEx), rekonsiliasi Finance, dan inventori Sarpras terintegrasi untuk satu sekolah di bawah Yayasan.

- **Stack utama:** React + TypeScript + Vite (PWA), Hono + Bun, Drizzle ORM, Supabase (PostgreSQL, Auth, Realtime, Cron), Cloudinary, Web Push, dan Discord Bot (notifikasi satu arah).
- **Target deployment:** Vercel Free (Hobby).
- **Konteks produk:** [`PRODUCT.md`](./PRODUCT.md)

## Google SSO

Aktifkan provider Google di Supabase Auth dan tambahkan URL lengkap halaman `/akun` untuk setiap domain aplikasi ke daftar **Redirect URLs** di Supabase, bersama URL beranda untuk login Google.

Untuk akun yang sudah terdaftar, masuk terlebih dahulu lalu pilih **Tautkan Google** di **Akun Saya**. Email Google terverifikasi boleh berbeda dari email aplikasi. Satu identitas Google hanya dapat tertaut ke satu akun aplikasi. Pilih **Lepas tautan Google** untuk menonaktifkan login Google pada akun tersebut. Akun perlu memiliki kata sandi agar tautan dapat dilepas.

Jalankan migrasi `0005_google_identity` sebelum merilis perubahan. Tautan lama yang masih berbasis email tetap dapat digunakan.

## Dokumentasi (`docs/`)

Seluruh spesifikasi produk, arsitektur, basis data, API, desain, dan sumber SOP tersimpan di folder [`docs/`](./docs/).

| Dokumen | Kegunaan |
|---|---|
| [SOP v2.12 (PDF)](./docs/SOP_Alur_Pengajuan_Keuangan_dan_Belanja_Modal_v2.12.docx%20-%20Google%20Dokumen.pdf) | Acuan proses keuangan sekolah dan Yayasan |
| [PRD 1.7](./docs/prd.md) | Keputusan produk D1–D19, teknologi T1–T15 dan uji penerimaan |
| [Review alur](./docs/review-alur.md) | Prioritas percepatan dan pengukuran waktu tunggu |
| [Menu dan hak akses](./docs/menu-dan-hak-akses.md) | Navigasi, izin, penugasan dan konflik peran |
| [Konteks produk](./PRODUCT.md) | Pengguna, tujuan, batasan dan asumsi penggunaan (di root repositori) |
| [Sistem desain](./docs/design-system.md) | Warna, tipografi, komponen, status dan aksesibilitas |
| [Wireframe](./docs/wireframes.md) | Sketsa layar HP dan PC, tindakan setiap peran dan uji tugas |
| [Arsitektur](./docs/architecture.md) | Modul, deployment, konsistensi dan pemulihan |
| [Skema database](./docs/database-schema.md) dan [ERD](./docs/erd.md) | Tabel, relasi, transaksi dan batas akses data |
| [Spesifikasi API](./docs/api-specification.md) | Operasi pengguna, integrasi eksternal dan penjadwalan |
| [OpenAPI YAML](./docs/openapi.yaml) | Kontrak yang dapat diimpor untuk API eksternal `/api/v1` |
| [Roadmap implementasi](./docs/implementation-roadmap.md) | Urutan pengerjaan (`P0`–`P9`), dependensi, uji penerimaan dan kesiapan rilis Vercel Free |

Untuk implementasi, gunakan keputusan terbaru di [PRD](./docs/prd.md) bila ada perbedaan dengan SOP atau laporan review. Nama rute dan skema masih berupa rancangan; kode aplikasi belum diinisialisasi (dimulai pada fase `P0`).
