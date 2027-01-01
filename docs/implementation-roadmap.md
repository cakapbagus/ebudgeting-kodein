# Roadmap implementasi aplikasi anggaran sekolah

Draf 1.0 • 1 Januari 2027 • [PRD 1.7](./prd.md) • Satu sekolah • Vercel Free (Hobby)

**Mulai dari P0.** Hasil pertama yang bisa diperagakan kepada sekolah adalah satu pengajuan dana dari draf hingga keputusan Kepsek pada P2. Pembayaran baru diaktifkan sesudah pengujian pagu, akses dan pencatatan. Seluruh kotak di bawah adalah pekerjaan yang belum dibuktikan. Urutan memakai dependensi teknis karena kapasitas tim dan tanggal rilis belum ditetapkan.

## 1. Urutan dan dependensi

| Fase | Prasyarat | Hasil yang dapat diperiksa | Pemeriksa yang diusulkan |
|---|---|---|---|
| P0 | Awal | Aplikasi lokal, migrasi awal dan pengujian otomatis | Pengembang |
| P1 | P0 | Login undangan, peran dan pembatasan akses | Administrator dan pengembang |
| P2 | P1 | Pengajuan dana sampai keputusan dengan jejak audit | Staf dan Kepsek |
| P3 | P2 | Anggaran, rekening dan pembayaran terkontrol | Finance dan Yayasan |
| P4 | P3 | Barang, CapEx, penerimaan parsial dan refund | Sarpras, PIC proyek dan Finance |
| P5 | P4 | Rekonsiliasi, laporan dan simulasi tutup bulan | Finance dan Yayasan |
| P6 | P2 | PWA, pusat notifikasi, Web Push dan Discord | Pengaju dan petugas |
| P7 | P4 | Integrasi API eksternal dan manajemen kunci | Pengelola integrasi |
| P8 | P5, P6, P7 | Uji terpadu dan keputusan rilis MVP terbatas | Sekolah dan Yayasan |
| P9 | P8 | Rilis 1.1 bertahap dan evaluasi rilis 2 | Pemilik proses |

P6 dapat dimulai begitu P2 menghasilkan kejadian status. Tambahkan kejadian pembayaran dan refund ketika P3–P4 tersedia. P5 dan P7 dapat dikerjakan paralel. P8 menguji semua jalur dengan implementasi asli pada lingkungan uji.

## 2. Daftar kerja per fase

### P0 — Fondasi lokal dan pengukuran awal

- [ ] Ikuti [arsitektur](./architecture.md). Siapkan satu repositori React, Vite, TypeScript, Hono dan Bun. Pisahkan `src/web`, `src/server`, `src/shared`, migrasi Drizzle dan pengujian. Simpan dokumentasi di `docs/`.
- [ ] Siapkan perintah pengembangan lokal, pemeriksaan tipe, lint, unit test dan build. Uji `GET /api/app/health` sebagai usulan pemeriksaan lokal tanpa data sensitif. Pastikan pengalihan aplikasi React tidak mengambil alih `/api/*`.
- [ ] Pisahkan konfigurasi lokal, preview dan produksi. Siapkan contoh variabel tanpa rahasia dan data uji sintetis. Gunakan PostgreSQL uji terisolasi. Tambahkan migrasi per fase sesuai [skema](./database-schema.md) dan [ERD](./erd.md).
- [ ] Mulai pengukuran empat minggu kondisi awal sesuai [review alur](./review-alur.md). Gunakan catatan manual jika aplikasi belum tersedia. Pekerjaan lokal dapat berjalan bersamaan.

**Lulus ketika** instalasi dari salinan bersih dapat menjalankan frontend dan API lokal, migrasi awal berhasil pada database kosong, dan build serta pengujian dasar lulus. Catat versi runtime dan hasilnya.

### P1 — Identitas, peran dan akses

- [ ] Buat profil, undangan sekali pakai, penautan Google SSO dan username/email dengan kata sandi melalui Supabase Auth. Terapkan MFA untuk Finance, Yayasan dan administrator.
- [ ] Terapkan 36 izin dari [matriks akses](./menu-dan-hak-akses.md) di server, multi-peran, delegasi terbatas waktu dan pemeriksaan konflik berdasarkan identitas. Aktifkan RLS untuk data terekspos. Pisahkan identitas migrasi dan aplikasi.
- [ ] Bangun navigasi sesuai peran dari [sistem desain](./design-system.md) dan [wireframe](./wireframes.md). Catat perubahan akses dan bersihkan data sesi saat akun berganti.

**Lulus ketika** dua metode login menuju satu profil, undangan bekas gagal, akun nonaktif ditolak dan peran admin teknis tidak membuka data keuangan. Uji pencabutan saat halaman masih terbuka melalui UI dan permintaan langsung.

### P2 — Alur pertama dari draf sampai keputusan

- [ ] Implementasikan versi pengajuan, draf otomatis, nomor saat kirim pertama, bukti privat Cloudinary, timeline, tugas, tembusan, revisi dan pembatalan dengan alasan. Batasi lampiran ke format PRD dan 10 MB per berkas.
- [ ] Terapkan aturan nominal, pengecualian nota, prioritas mendesak, deteksi pemecahan tujuh hari dan validasi versi. Simpan keputusan, audit, kejadian status dan antrean notifikasi dalam satu transaksi.
- [ ] Buat templat rutin, favorit, duplikasi dan konfigurasi per tahap. Bangun aturan otomatisasi F07 dengan pengaktifan bertahap. Selama uji awal tampilkan hasil evaluasi tanpa menjalankan keputusan otomatis berulang.

**Lulus ketika** staf mengirim Rp1.000.000 ke Kepsek, merevisi dengan ID sama menjadi Rp1.000.001 lalu pengajuan menuju Yayasan dengan CC Kepsek. Tugas lama tidak bisa dipakai. Persetujuan saja tidak mengurangi pagu. Pengguna lain tidak dapat mengakses lampiran.

### P3 — Anggaran dan pembayaran

- [ ] Siapkan saldo awal, rekening, kas, pagu, kategori, RAB, alokasi divisi, pengajuan tambahan oleh Kepsek dan penyesuaian Yayasan. Bedakan saldo kas, sisa buku, cadangan dan ketersediaan.
- [ ] Terapkan Menunggu anggaran, Menunggu saldo, Siap dibayarkan, percobaan pembayaran, hasil tidak pasti dan rekonsiliasi. Kunci periode, rekening dan pembayaran dalam urutan konsisten. Gunakan idempotensi untuk percobaan ulang.
- [ ] Cadangkan pagu operasional saat siap bayar. Saat sukses ubah cadangan menjadi realisasi satu kali. Implementasikan pembatalan, perubahan harga, perubahan tujuan dan pemisahan verifikasi reimburse pribadi Finance.

**Lulus ketika** dua pembayaran serentak yang berebut sisa pagu hanya menghasilkan satu cadangan yang sah. Transfer yang hasilnya belum pasti tetap menahan dana. Transfer internal tetap netral. Tidak ada transfer bank otomatis.

### P4 — Inventori, belanja modal dan penyelesaian

- [ ] Bangun master barang, aset, lokasi, alokasi, stok masuk/keluar, mutasi, stok opname dan penanggung jawab. Uji stok penuh, parsial dan kosong. Gunakan saldo Sarpras lebih dahulu untuk pembelian operasional.
- [ ] Gabungkan tahap teknis pada barang operasional yang diajukan Kabid Sarpras dan CapEx barang yang diajukan Finance. Pertahankan keputusan keuangan dan audit fisik sesuai PRD. Blokir rekening Sarpras untuk CapEx.
- [ ] Catat LPJ, pengeluaran aktual, penerimaan parsial, barang susulan, refund tunai/non-tunai dan verifikasi bukti. Kaitkan setiap pergerakan stok serta dana ke kejadian asal. Terapkan pemeriksaan independen untuk Finance tunggal sesuai F15.

**Lulus ketika** 10 unit seharga Rp100.000 yang dibayar penuh dan diterima 7 unit membuat refund tertunda Rp300.000. Dua unit susulan menyisakan Rp100.000. Pengulangan bukti tidak menggandakan catatan. Pemulihan pagu terjadi setelah verifikasi sesuai tanggal uang kembali.

### P5 — Tutup buku dan laporan

- [ ] Implementasikan impor mutasi CSV/Excel dengan pratinjau, pencocokan dan penanganan duplikat. Siapkan jurnal seimbang, koreksi tertaut, penguncian periode dan laporan asli beserta penyesuaian.
- [ ] Uji rollover dan top-up bawaan Rp10 juta satu kali per periode. Proses kembali antrean ketika pagu berubah. Pisahkan cadangan belum dieksekusi dari transfer yang hasilnya belum pasti.
- [ ] Lengkapi dashboard per peran, pencarian, ekspor PDF/Excel, persetujuan cepat dan massal dengan hasil per ID. Catat durasi per tahap termasuk revisi dan waktu vendor.

**Lulus ketika** Finance dapat mencocokkan saldo buku, rekening, kas, jurnal, stok dan cadangan. Ulangi tutup bulan dan pekerjaan pembukaan tanpa transaksi ganda. Pastikan data terlarang tidak tampil di ekspor.

### P6 — PWA dan notifikasi

- [ ] Siapkan manifest, Workbox, halaman luring, pemulihan sesi dan Realtime. Simpan hanya aset publik di cache PWA. Setelah tersambung kembali, ambil status terbaru sebelum mengaktifkan tindakan keuangan.
- [ ] Buat pusat notifikasi, izin Web Push per perangkat, tautan langsung, pengingat LPJ dan eskalasi. Gunakan WIB dan Senin–Jumat untuk LPJ H+2 serta reimburse H+5.
- [ ] Tautkan Discord melalui OAuth. Gunakan bot lama satu arah dengan satu pesan utama, satu thread status per pengajuan dan DM personal. Supabase Cron memicu pemrosesan antrean yang jatuh tempo dalam kelompok kecil.

**Lulus ketika** uji perangkat yang mendukung mencakup Android, iPhone/iPad melalui Layar Utama dan PC. Uji izin ditolak, pergantian akun, DM gagal serta pemrosesan ulang. Tidak ada kebocoran data atau duplikasi pesan utama. Gunakan penerima uji saja.

### P7 — Integrasi eksternal

- [ ] Cocokkan migrasi dengan [spesifikasi API](./api-specification.md), termasuk pemilik draf per klien, identitas pencipta eksternal dan penghitung laju. Catat perubahan di skema dan ERD.
- [ ] Implementasikan 38 operasi [OpenAPI](./openapi.yaml). Pisahkan autentikasi `/api/v1`, `/api/app` dan `/api/internal`. Tambahkan pembatasan per objek dan aksi, ETag, idempotensi, paginasi dan penanganan konflik.
- [ ] Sediakan penerbitan, rotasi dan pencabutan kunci per sistem. Simpan hash, tampilkan rahasia sekali, catat penggunaan dan batasi laju berdasarkan hasil pengukuran.

**Lulus ketika** uji kontrak dijalankan terhadap server nyata di lingkungan uji. Kunci integrasi tidak bisa mengirim draf sebagai pemilik, memberi persetujuan, memindahkan dana, mengubah stok langsung atau menghapus transaksi terkunci.

### P8 — Uji terpadu dan rilis terbatas

- [ ] Jalankan seluruh skenario PRD bagian 5 dan matriks akses bagian 5. Gunakan data sintetis untuk semua peran, termasuk satu dan dua Finance. Uji ulang skenario pada bagian 3 dokumen ini.
- [ ] Uji 16 rute di HP dan PC, navigasi keyboard, pembesaran 200%, pembaca layar, koneksi putus dan peran berubah. Ukur target P95 daftar tugas dan detail maksimal dua detik pada 10.000 pengajuan dan 30 pengguna serentak di lingkungan lokal atau lingkungan uji yang mengizinkan pengujian beban.
- [ ] Jalankan verifikasi Vercel Free dan latihan pemulihan pada bagian 4. Bandingkan Bun dengan Node.js untuk rute, Drizzle, Cloudinary dan Web Push di preview yang diizinkan.
- [ ] Sebelum data nyata masuk, tunjuk pemegang izin khusus, verifikator pengganti, batas ekspor, bukti jasa dan stok penuh, acuan tanggal LPJ serta retensi backup. Rekonsiliasi saldo awal, pagu, stok dan transaksi terbuka dengan Finance dan Sarpras.

**Lulus ketika** seluruh fungsi F01–F17 tersedia untuk uji terbatas, kegagalan kritis nol, satu simulasi pergantian bulan dan pemulihan berhasil serta pemilik proses menyetujui hasil. Aktifkan akun uji coba bertahap. Pertahankan kendali manual atas keputusan rutin sampai P9. Aturan teknis gabungan D4 dan D19 tetap berjalan sesuai PRD.

### P9 — Rilis 1.1 dan evaluasi rilis 2

- [ ] Aktifkan persetujuan otomatis rutin hanya pada akun dan templat yang disahkan. Uji kegagalan setiap syarat secara terpisah. Pantau penolakan, revisi dan dugaan pemecahan. Aktifkan pengingat antrean manual sesuai hasil uji sekolah.
- [ ] Tinjau lima kasus tertua setiap minggu. Setelah empat minggu uji coba dan satu siklus bulanan lengkap, bandingkan kelompok sejenis dengan kondisi awal. Pisahkan manual dari otomatis. Perpanjang pengamatan bila sampel kecil.
- [ ] Nilai target PRD berupa penurunan median waktu keputusan 30%, penurunan P90 waktu pencairan 20%, kelengkapan awal minimal 90%, sinkronisasi minimal 99% dalam lima menit dan nol selisih tidak terjelaskan. Catat hasil aktual dan persetujuan sekolah sebelum memperluas pemakaian. QR inventori dapat menyusul setelah data aset stabil.

## 3. Peta keputusan dan uji prioritas

| Keputusan | Fase | Bukti yang wajib dicatat |
|---|---|---|
| D1, D11, D12 | P4, P5 | Uang kembali 28 Februari, diverifikasi 1 Maret, kredit Februari sekali. Kas yang kemudian disetor ke bank tidak mengkredit ulang. Pembelian internal dari stok tidak menambah stok baru |
| D2, D7, D10 | P3, P5 | Pengajuan Rp950.000 pada Desember dengan pagu tersisa Rp900.000 tidak mencadangkan dana. Januari setelah rollover dan top-up Rp10 juta, dana tersedia menjadi Rp9.950.000 saat siap bayar dan tetap sama setelah pembayaran |
| D3, D13 | P4, P6 | Kegiatan selesai Jumat 8 Januari 2027. LPJ jatuh tempo Selasa 12 Januari dan reimburse Jumat 15 Januari. Keterlambatan LPJ memicu eskalasi tanpa memblokir pengajuan baru |
| D4, D19 | P3, P4 | Finance mengajukan barang operasional tetap diperiksa Sarpras. CapEx barang langsung ke Yayasan setelah validasi gabungan. Finance tunggal dapat mengeksekusi pribadi tetapi verifikasi bukti tetap independen |
| D5, D18 | P2, P9 | Dugaan pemecahan dalam tujuh hari memicu tinjauan. Perubahan penerima, nilai, izin atau target menghentikan otomatisasi terkait |
| D6 | P7 | Draf integrasi terlihat di aplikasi sesuai pemilik. Pencabutan kunci menghentikan akses berikutnya |
| D8, D9, D17 | P3, P5 | Harga Rp950.000 naik menjadi Rp1.100.000 memerlukan Yayasan. Harga turun melepas selisih. Pembatalan sebelum pembayaran melepaskan cadangan. Koreksi setelah tutup buku mempertahankan jurnal asli |
| D14, D15, D16 | P1, P2 | Pergantian peran dan status mendesak tidak melewati kewenangan. Delegasi habis saat halaman terbuka harus ditolak oleh server |

| Fase | Fungsi PRD yang diperiksa | Teknologi yang diperiksa |
|---|---|---|
| P0 | Fondasi | T1, T2, T6, T12, T15 |
| P1 | F16 | T3, T4, T5, T14 |
| P2 | F01, F03, F07 | T8, T9, T10 |
| P3 | F06, F12, F14, F15 | T2, T8 |
| P4 | F02, F03, F04, F05, F13, F15 | T9, T10 |
| P5 | F08, F12, F14, F17 | T2, T8 |
| P6 | F10, F11 | T7, T8 |
| P7 | F09 | T5, T13 |
| P8 | Regresi keseluruhan | T1, T11, T12, T15 |
| P9 | F07, F11, F17 | T15 |

## 4. Produksi, kuota dan pemulihan

**Vercel Free (Hobby) adalah batas tetap.** Sebelum menggunakan layanan untuk sekolah, pastikan penggunaan memenuhi [ketentuan Vercel](https://vercel.com/legal/terms) untuk keperluan pribadi atau nonkomersial. Periksa [kuota Hobby](https://vercel.com/docs/plans/hobby) saat rilis. Jika kelayakan belum jelas, lanjutkan pekerjaan dan pengujian lokal dengan data sintetis. Tidak ada persetujuan untuk upgrade otomatis.

- [ ] Hitung kebutuhan bulanan dari trafik aplikasi, panggilan integrasi, tugas terjadwal, retry dan preview. Bandingkan pemanggilan fungsi, CPU, memori dan transfer data dengan kuota yang tersedia. Periksa kapasitas Supabase dan Cloudinary secara terpisah.
- [ ] Kurangi panggilan kosong melalui pemeriksaan antrean di Supabase. Batasi ukuran pekerjaan, gunakan paginasi dan arahkan unggahan langsung ke Cloudinary. Bila kuota terancam habis, tunda pekerjaan nonkritis dan pertahankan antrean serta jejak audit.
- [ ] Pisahkan rahasia dan tujuan pesan per lingkungan. Verifikasi HTTPS, callback OAuth, akses PDF privat, migrasi kompatibel dengan versi sebelumnya dan data awal sebelum membuka akses.
- [ ] Cadangkan database, aset Cloudinary dan pemetaan ID setiap hari. Uji pemulihan terisolasi tanpa pesan nyata. Cocokkan jumlah pengajuan, saldo, debit/kredit, stok, bukti dan status transaksi belum pasti.
- [ ] Hentikan perluasan bila ditemukan pembayaran ganda, akses lintas pengguna, selisih anggaran atau kehilangan bukti. Hentikan mutasi terdampak, pertahankan data dan antrean, kembali ke versi aplikasi kompatibel, rekonsiliasi dengan sumber asli lalu jalankan kembali uji terkait. Jangan memulihkan seluruh database secara membabi buta setelah ada transaksi baru.

## 5. Pencatatan kemajuan

Untuk setiap fase simpan tanggal, versi kode, lingkungan, skenario, hasil aktual, tautan bukti tanpa rahasia, masalah tersisa dan penanggung jawab. Tandai selesai hanya setelah bukti diperiksa. Validasi dokumen, hasil pengujian perangkat lunak dan persetujuan rilis dicatat terpisah.
