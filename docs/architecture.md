# Arsitektur aplikasi anggaran sekolah

Draf teknis 1.0 • 1 Januari 2027 • Satu sekolah di bawah Yayasan

Acuan bisnis adalah [PRD 1.7](./prd.md), khususnya bagian 2.4, 4.5 dan 6.2. [Matriks hak akses](./menu-dan-hak-akses.md) menentukan siapa yang dapat menjalankan setiap tindakan. Struktur direktori, rute internal, nama status dan pembagian modul di bawah merupakan rancangan implementasi.

## 1. Bentuk aplikasi

Gunakan **monolit modular** dalam satu repositori dan satu proyek Vercel. React menyajikan antarmuka, Hono menjalankan aturan bisnis, dan PostgreSQL menyimpan keadaan resmi. Dengan satu basis data, pencadangan anggaran, pembaruan posisi kas, audit dan pencatatan tugas dapat berhasil atau dibatalkan bersama. Kegagalan Discord atau Web Push tidak menggagalkan pembayaran yang sudah dicatat.

```mermaid
flowchart TD
    User[Ponsel atau PC] --> UI[React PWA di Vercel]
    UI --> Auth[Supabase Auth]
    UI -->|Sesi pengguna| API[Hono pada Vercel Functions]
    Ext[Sistem lain] -->|API key terbatas| API
    API -->|Drizzle| DB[(Supabase PostgreSQL)]
    API -->|Otorisasi dan verifikasi aset| Media[Cloudinary]
    UI -->|Unggah bertanda tangan| Media
    DB --> RT[Supabase Realtime]
    RT -->|Pemberitahuan perubahan| UI
    Cron[Supabase Cron] -->|Permintaan terautentikasi| Jobs[Proses terjadwal Hono]
    Jobs --> DB
    Jobs --> Push[Web Push]
    Jobs --> Discord[Bot Discord satu arah]
    Push --> User
```

Komponen Hono dan proses terjadwal berbagi kode aplikasi. Setiap pemanggilan memproses pekerjaan terbatas. Simpan antrean, kunci pemrosesan dan hasil di PostgreSQL agar tetap tersedia setelah fungsi Vercel berhenti.

## 2. Struktur proyek yang diusulkan

```text
api/                       Titik masuk Hono untuk Vercel
src/
  web/
    app/                   Router, sesi, navigasi, penyedia data
    features/              Halaman dan formulir per modul
    components/            Komponen bersama dan aksesibilitas
    pwa/                   Service worker dan langganan push
  server/
    http/                  Rute pengguna, integrasi dan pekerjaan internal
    access/                Identitas, peran, penugasan dan delegasi
    modules/               Aturan dan operasi bisnis per modul
    db/                    Koneksi, transaksi dan skema Drizzle
    integrations/          Cloudinary, Supabase Auth, Discord, Web Push
    jobs/                  Pengiriman, pengingat dan pergantian periode
  shared/                  Skema Zod, tipe respons dan kode kesalahan publik
drizzle/                   Migrasi SQL yang ditinjau dan dilacak versinya
public/                    Ikon dan aset publik
tests/                     Unit, integrasi database dan alur lintas perangkat
```

Kode web dapat mengimpor `shared` tanpa dependensi server. Setiap modul server menyediakan operasi bisnis dan fungsi baca. Rute HTTP memvalidasi input, membangun konteks identitas dan memanggil operasi tersebut. Aturan persetujuan dan perhitungan dijalankan kembali di server meski formulir telah memvalidasinya.

## 3. Tanggung jawab modul

| Modul | Data yang dikelola | Batas dan hubungan | PRD |
|---|---|---|---|
| Identitas dan akses | Akun, undangan, peran, izin, delegasi dan identitas tertaut | Menentukan pelaku asli dan kewenangan saat tindakan dijalankan | F16 |
| Pengajuan dan tugas | Pengajuan, item, versi, templat, keputusan, penugasan dan timeline | Menghitung pemutus sesuai nominal final. Mengeluarkan keputusan yang dapat diperiksa modul pembayaran | F01, F02, F03, F04, F07, F17 |
| Anggaran | Periode, pagu, RAB, alokasi, cadangan dan pergerakan anggaran | Satu pemilik perhitungan pagu sekolah, termasuk tambahan dan rollover | F06, F08, F12 |
| Finance | Rekening, kas, pembayaran, refund, mutasi, jurnal dan rekonsiliasi | Menentukan hasil pembayaran dan bukti kas. Memanggil modul anggaran untuk dampak pagu | F05, F14, F15 |
| Inventori | Barang, lokasi, aset, alokasi stok, penerimaan dan serah terima | Mencatat pergerakan fisik dan selisih untuk refund | F02, F04, F13 |
| Lampiran | Referensi aset, pemilik, bukti dan status validasi | Memeriksa hak objek sebelum unggah dan unduh | F02, F03, F04, F05 |
| Integrasi | API key, lingkup, pemakaian dan idempotensi | Memanggil operasi yang sama dengan website sesuai batas API | F09 |
| Notifikasi | Kotak masuk, perangkat, antrean, tujuan, pesan utama dan thread | Mengirim sesudah transaksi berhasil. Tidak mengubah keputusan bisnis | F10, F11 |
| Laporan dan audit | Tampilan baca, riwayat perubahan dan ekspor | Terapkan batas data per pengguna pada pencarian, laporan dan unduhan | F08, F12, F17 |

Simpan nilai rupiah sebagai bilangan bulat dan waktu kejadian dalam UTC. Turunkan tanggal bisnis dalam `Asia/Jakarta`. Gunakan ID internal tetap untuk relasi, nomor pengajuan untuk tampilan, serta nomor versi untuk kendali perubahan bersamaan. Nomor pengajuan yang memuat bulan tidak menentukan periode beban.

## 4. Akses dan batas API

| Jalur | Identitas | Kewenangan |
|---|---|---|
| `/api/app/*` | Sesi pengguna Supabase Auth | Operasi web sesuai peran aktif, MFA, kepemilikan, penugasan dan status |
| `/api/v1/*` | API key per sistem | REST CRUD draf dan data induk yang diizinkan serta pembacaan sesuai F09. Spesifikasi OpenAPI memuat izin tiap operasi |
| `/api/internal/*` | Identitas layanan terjadwal | Hanya operasi internal yang ditentukan. Tolak token pengguna dan API key integrasi |

1. Verifikasi undangan sekali pakai dan status akun sekolah. Google SSO serta username/email dan kata sandi merujuk ID yang sama setelah penautan terverifikasi. Discord OAuth hanya membuktikan identitas penerima DM.
2. Validasi sesi dan MFA untuk Finance, Yayasan dan administrator. Periksa kembali keanggotaan, delegasi dan konflik terhadap ID orang yang sama di setiap operasi sensitif. Jangan menerima identitas pelaku, nominal final atau hasil keputusan dari klaim formulir tanpa verifikasi server.
3. Batasi akses tabel melalui hak PostgreSQL dan Row Level Security untuk jalur yang terekspos ke browser. Gunakan koneksi Drizzle berhak minimum. Terapkan otorisasi eksplisit untuk setiap kueri server karena koneksi backend tidak otomatis memiliki konteks pengguna Supabase. Batasi akses langsung ke tabel transaksi dan rahasia.
4. Simpan hash API key, lingkup, masa berlaku serta waktu pencabutan. Tampilkan rahasia hanya saat dibuat. Pisahkan validasi sesi, API key dan kredensial internal. Gunakan `401`, `403`, `409`, `422` dan `429` sesuai kontrak F09.
5. Catat pelaku, peran aktif, pemberi delegasi, waktu, alasan, ID transaksi dan perubahan relevan. Jangan catat token, kata sandi, rahasia push atau URL unduhan sementara.

### Keputusan dan pengecualian

- **D4 dan D19** Kabid Sarpras yang mengajukan barang operasional serta Finance yang mengajukan barang modal mengisi pemeriksaan teknis dalam formulir masing-masing. Simpan pengajuan dan keputusan teknis bersama. Finance yang mengajukan barang operasional tetap melalui Sarpras. Audit fisik CapEx tetap menjadi tugas Sarpras atau PIC proyek.
- **D5 dan D18** Hitung nominal pembelian setelah alokasi stok. Sampai Rp1 juta ke Kepsek, di atasnya ke Yayasan dengan tembusan Kepsek. CapEx selalu ke Yayasan. Evaluasi otomatisasi per tahap berdasarkan templat, akun, data pembayaran, target, pagu dan pemeriksaan tujuh hari. Transaksi pribadi Finance dan tambahan pagu wajib mengikuti ketentuan manual PRD.
- **D14–D16** Delegasi berlaku selama periode yang sah. Urgensi mengubah prioritas dan pemberitahuan. Peran ganda tidak menghapus konflik. Validasi setiap item dalam persetujuan massal secara terpisah.
- **D19** Finance tunggal boleh mengeksekusi reimburse pribadi setelah keputusan manual. Pemutus memeriksa bukti. Untuk refund pribadi, Finance lain atau pejabat pengganti yang ditunjuk memverifikasi. Jika verifikator belum tersedia, pertahankan status menunggu verifikasi.

## 5. Transaksi dan konsistensi

### 5.1 Menyiapkan pembayaran

```mermaid
flowchart TD
    A[Disetujui] --> B{Beban operasional eksternal?}
    B -->|Tidak| C[Periksa sumber dan saldo tanpa cadangan pagu]
    B -->|Ya| D{Pagu bulan berjalan cukup?}
    D -->|Tidak| E[Menunggu anggaran]
    E -->|Top-up atau pagu berubah| D
    D -->|Ya| F{Saldo sumber cukup?}
    F -->|Tidak| G[Menunggu ketersediaan saldo]
    G -->|Saldo berubah| D
    F -->|Ya| H[Cadangkan pagu dan alokasi kas secara atomik]
    H --> I[Siap dibayarkan]
    C -->|Sumber sah dan saldo cukup| I
    I --> J[Petugas memulai pembayaran]
    J -->|Berhasil| K[Catat mutasi dan realisasi yang berlaku]
    J -->|Hasil belum pasti| L[Rekonsiliasi sebelum mencoba ulang]
    L -->|Terkonfirmasi berhasil| K
    J -->|Gagal pasti| M[Lepaskan alokasi dan cadangan terkait]
    L -->|Gagal pasti| M
```

**D2, D7 dan D10.** Saat pengajuan atau persetujuan, belum ada dana yang dicadangkan. Saat mempersiapkan pembayaran, buka transaksi PostgreSQL, kunci data terkait dengan urutan yang konsisten, baca ulang versi pengajuan, keputusan, periode terbuka, saldo serta cadangan. Cegah dua transaksi menggunakan dana yang sama. Untuk sumber yang netral terhadap pagu, tetap validasi dan alokasikan kas agar saldo tidak terpakai ganda.

Untuk barang operasional, saldo Sarpras yang kurang memicu tugas transfer internal Finance setelah pagu tersedia. Transfer tersebut memiliki dua sisi kas yang saling menyeimbangkan dan dampak pagu nol. Periksa kembali ketersediaan sebelum tugas pembelian vendor. Blokir penggunaan rekening Sarpras untuk CapEx.

Simpan cadangan, status, catatan audit dan tugas pengiriman dalam satu transaksi. Lepas kunci database sebelum petugas bekerja atau menghubungi layanan luar. Gunakan ID percobaan pembayaran untuk membedakan pengulangan permintaan teknis dari pembayaran baru. Aplikasi mencatat eksekusi petugas, tanpa otomatis mentransfer uang lewat bank.

**D8, D9 dan D17.** Harga lebih rendah melepas selisih. Harga naik atau tujuan berubah membatalkan kesiapan bayar, melepas cadangan yang belum dipakai dan mengembalikan tugas ke pemutus yang sesuai. Pembatalan sebelum pembayaran memerlukan alasan. Setelah pembayaran gunakan koreksi tertaut atau refund. Hasil transfer tidak pasti mempertahankan dana hingga rekonsiliasi selesai.

### 5.2 Lintas bulan dan pencatatan akhir

- Sisa buku mengikuti rumus PRD bagian 2.4. Anggaran tersedia adalah sisa buku dikurangi cadangan aktif. Saat pembayaran berhasil, kurangi sisa buku dan lepaskan cadangan dalam transaksi yang sama. Konfirmasi penerimaan melengkapi jurnal tanpa pembebanan kedua.
- Jalankan rollover dan top-up satu kali per periode dengan penanda unik. Setelah berhasil, evaluasi ulang antrean Menunggu anggaran. Transaksi yang diajukan Desember dan baru siap dibayar Januari menggunakan pagu Januari dengan ID pengajuan semula.
- Ikuti asumsi PRD untuk cadangan yang belum dieksekusi saat pergantian bulan. Lepas dan validasi ulang pada periode baru. Untuk transfer yang sudah dimulai, pertahankan cadangan sampai hasilnya jelas. Jika pergantian bulan belum selesai, tunda kesiapan bayar sampai periode baru siap.
- Gunakan tanggal pembayaran aktual dan tanggal pengembalian aktual secara terpisah. Untuk periode terkunci, tautkan jurnal penyesuaian ke periode terkait dan pertahankan laporan penutupan asli.

### 5.3 Penerimaan dan pengembalian

**D1, D11 dan D12.** Kunci baris item serta saldo stok terkait. Simpan ID bukti unik, jumlah diterima, jumlah diserahkan dan jumlah diselesaikan lewat refund. Bedakan stok lama dari pembelian baru. Tambahkan stok pembelian sesuai penerimaan aktual dan kurangi stok sesuai serah terima. Untuk aset tetap, simpan perubahan lokasi dan penanggung jawab.

Begitu penerimaan parsial dicatat, buat atau perbarui refund tertunda untuk selisih terbayar dalam transaksi yang sama. Barang susulan mengurangi selisih yang belum dikembalikan. Jangan menggandakan pemulihan untuk unit yang sudah selesai lewat refund. Verifikasi mutasi non-tunai atau kuitansi kas unik. Pulihkan pagu hanya sejauh pernah dibebankan, pada bulan uang diterima kembali. Setoran kas ke bank, transfer internal dan CapEx tetap netral.

**Contoh.** Pembayaran 10 unit senilai Rp1 juta pada Januari, penerimaan 7 unit, lalu 2 unit susulan menghasilkan refund tertunda berturut-turut Rp300 ribu dan Rp100 ribu. Uang diterima 28 Februari dan diverifikasi 1 Maret. Pemulihan Rp100 ribu menjadi hak Februari. Sembilan unit masuk ke inventori dan hanya jumlah yang diserahkan yang dicatat keluar.

### 5.4 Pengulangan dan kegagalan

Gunakan `Idempotency-Key` untuk operasi pembuatan yang dapat dicoba ulang. Ikat kunci ke identitas, jenis operasi dan isi permintaan. Kunci sama dengan isi sama mengembalikan hasil semula. Tolak penggunaan ulang dengan isi berbeda. Terapkan batas unik di database untuk pencatatan jurnal, pergerakan stok dan refund per kejadian.

Operasi inti yang konsisten harus selesai bersama. Jika pembuatan jurnal final atau pembaruan turunan masih tertunda, simpan status per tujuan dan ulangi hanya pekerjaan yang belum berhasil. Jangan meminta pengguna mengulang transfer, mengirim ulang penerimaan atau menambah stok secara manual.

## 6. PWA, bukti dan notifikasi

**Frontend.** React, Vite, TypeScript, Tailwind CSS dan shadcn/ui memakai React Router, TanStack Query, React Hook Form dan Zod. Saat Realtime memberi sinyal perubahan, muat ulang data berizin dari server. Bersihkan cache aplikasi saat logout atau berganti akun. Vite PWA dan Workbox hanya menyimpan aset publik serta halaman luring. Semua tindakan finansial memerlukan koneksi dan validasi versi terbaru.

**Lampiran.** Hono memeriksa hak unggah, lalu memberi parameter bertanda tangan untuk unggah langsung ke Cloudinary. Batasi PDF, JPG/JPEG, PNG dan WebP hingga 10 MB per berkas. Verifikasi hasil dan isi sebelum menautkan aset `authenticated` ke transaksi. Periksa izin setiap kali menerbitkan akses sementara. Impor CSV/Excel melalui jalur rekonsiliasi terpisah dengan pratinjau dan deduplikasi.

**Pengiriman.** Simpan kejadian yang akan dikirim di tabel antrean dalam transaksi bisnis yang sama. Supabase Cron memicu pengambilan kelompok tugas dengan masa klaim terbatas. Pekerja lain dapat mengambil tugas setelah klaim kedaluwarsa. Simpan status, jumlah percobaan, waktu coba ulang dan ID pesan penyedia. Ulangi kesalahan sementara dengan jeda bertahap. Jika penyedia mungkin telah menerima pesan tetapi respons hilang, tandai untuk rekonsiliasi sebelum menerbitkan ulang pesan utama.

| Tujuan | Perilaku |
|---|---|
| Kotak masuk dan Web Push | Simpan notifikasi berdasarkan penerima. Kirim push melalui VAPID ke perangkat berizin. Hapus langganan tidak berlaku. Periksa hak kembali saat tautan dibuka |
| Discord grup | Satu pengumuman awal per pengajuan. Simpan ID pesan dan thread. Urutkan semua perubahan status dalam thread yang sama |
| Discord personal | Kirim DM ke akun tertaut untuk pembaruan dan tugas. Kegagalan DM tidak boleh meneruskan isi pribadi ke grup |
| Pengingat | D3 dan D13 menggunakan Senin–Jumat dalam WIB. LPJ H+2 dan reimburse H+5. Eskalasi keterlambatan LPJ ke Finance. Batalkan pengingat untuk tugas yang selesai atau berpindah |

Bot lama hanya mengirim pesan. Hilangkan nominal, identitas, rekening, catatan bebas dan lampiran pada Discord serta layar kunci. Kegagalan satu tujuan tidak mengulang pengiriman ke tujuan yang sudah berhasil.

## 7. Deployment dan operasi

**Target tetap proyek adalah Vercel Free (Hobby).** Periksa [kuota Hobby](https://vercel.com/docs/plans/hobby), [pedoman penggunaan](https://vercel.com/docs/limits/fair-use-guidelines) dan [ketentuan layanan](https://vercel.com/legal/terms) sebelum rilis untuk memastikan kelayakan penggunaan oleh sekolah. Jangan mengandalkan fitur Pro atau masa uji coba berbayar.

- Pantau jumlah pemanggilan fungsi, waktu CPU aktif, memori dan transfer data. Perhitungkan juga panggilan Supabase Cron, percobaan ulang dan penggunaan preview. Jika kuota terlampaui, layanan dapat dijeda.
- Pertahankan unggahan langsung ke Cloudinary, penjadwalan melalui Supabase Cron dan antrean persisten di PostgreSQL. Proses tugas dalam kelompok kecil dan hindari pemanggilan fungsi saat antrean kosong.
- Jika kebutuhan melampaui batas gratis, laporkan dampak dan pilihan penyesuaian sebelum mengubah paket. Evaluasi kuota layanan lain secara terpisah.

| Tahap | Langkah dan bukti kelulusan |
|---|---|
| Lokal | Gunakan Bun, data sintetis dan konfigurasi terpisah. Jalankan pemeriksaan tipe, unit test, build frontend dan migrasi ke database uji kosong |
| Preview | Arahkan `/api/*` ke Hono dan rute navigasi ke React. Uji akses langsung ke detail, manifest dan service worker. Bandingkan Bun dan Node.js dengan beban sama, termasuk Drizzle, Cloudinary dan Web Push. Gunakan kanal Discord uji |
| Produksi | Verifikasi HTTPS, callback login, wilayah fungsi dan database, konfigurasi PDF, izin bot dan rahasia server. Jalankan migrasi yang kompatibel dengan rilis lama sebelum mengalihkan lalu lintas. Pantau antrean dan kegagalan |
| Pemulihan | Cadangkan database dan aset setiap hari. Uji pemulihan terisolasi tanpa pengiriman notifikasi nyata. Cocokkan saldo, jurnal, jumlah stok serta referensi lampiran. Jika rilis gagal, kembalikan versi aplikasi kompatibel dan pertahankan transaksi sah |

Gunakan koneksi PostgreSQL yang sesuai dengan fungsi berumur pendek dan kapasitas Supabase. Pisahkan identitas migrasi dan aplikasi. Simpan rahasia basis data, token bot, rahasia Cloudinary, kunci privat VAPID dan autentikasi penjadwal hanya di server. Pisahkan seluruh kredensial per lingkungan. Catat ID permintaan, ID kejadian, durasi dan kode kesalahan tanpa isi dokumen sensitif.

Ukur latensi P95 daftar tugas dan detail terhadap target PRD maksimal dua detik untuk 10.000 pengajuan dan 30 pengguna serentak. Pantau umur tugas tertua, cadangan menggantung, jumlah refund belum diverifikasi, kegagalan per kanal dan selisih rekonsiliasi. Bedakan ukuran performa aplikasi dari waktu tunggu keputusan manusia.

## 8. Verifikasi sebelum rilis

| Tingkat | Skenario yang wajib dibuktikan |
|---|---|
| Unit | Batas Rp1 juta, perubahan harga, kalender akhir pekan, penghitungan refund, aturan otomatisasi dan peran ganda |
| Integrasi PostgreSQL | Dua pembayaran berebut pagu, dua alokasi stok terakhir, duplikasi bukti, rollover dua kali, pengembalian setelah tutup buku dan pembatalan saat transfer belum pasti |
| Otorisasi | Seluruh skenario di matriks akses melalui UI, tautan langsung dan API. Uji juga pencabutan kunci dan berakhirnya delegasi saat halaman masih terbuka |
| Lintas perangkat | PWA di ponsel dan PC, izin push ditolak, ganti akun, koneksi terputus, unggah foto dan pembukaan tugas melalui notifikasi |
| Pemulihan | Putuskan proses setelah commit, gagalkan satu kanal notifikasi dan simulasi respons transfer tidak pasti. Pastikan tidak ada pembayaran, jurnal, stok atau cadangan ganda |

**Rancangan data.** [Skema PostgreSQL](./database-schema.md) memuat kamus tabel, transaksi dan kebijakan akses. [ERD](./erd.md) memetakan relasi per modul.

**Kontrak layanan.** [Spesifikasi API](./api-specification.md) menjelaskan jalur aplikasi, integrasi dan penjadwal. [OpenAPI](./openapi.yaml) mendefinisikan operasi eksternal F09.

**Batas dokumen.** Migrasi Drizzle, interval penjadwal, retensi backup, pejabat pengganti dan batas ekspor membutuhkan perincian lanjutan. Pilihan Bun di Vercel tetap perlu pembuktian di preview sesuai T1. Skenario di atas adalah rencana pengujian untuk aplikasi yang akan dibangun.
