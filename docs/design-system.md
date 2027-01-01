# Sistem desain anggaran sekolah

Draf 1.0 • [Konteks produk](../PRODUCT.md) · [Wireframe](./wireframes.md) · [PRD 1.7](./prd.md) · [Hak akses](./menu-dan-hak-akses.md)

## 1. Arah desain

Halaman kerja dimulai dengan tugas yang perlu ditangani peran aktif. Pada setiap pengajuan, tampilkan kebutuhan, nilai yang perlu diputuskan dan pemegang tugas berikutnya. Saat pengguna membuka detail dari daftar, pertahankan urutan, posisi gulir dan filter agar ia dapat kembali ke tugas berikutnya.

Rancangan awal memakai permukaan terang, garis pemisah tipis, angka rata kanan dan warna hijau kebiruan untuk tindakan utama. Tab **Perlu tindakan** selalu terpisah dari **Tembusan**. Pada desktop, daftar dan bukti dapat dibaca berdampingan. Pada ponsel, gunakan satu kolom dan satu tindakan utama dalam jangkauan ibu jari. Warna serta tipografi berikut merupakan usulan sampai tersedia identitas resmi sekolah.

## 2. Token visual

Gunakan variabel semantik di Tailwind CSS dan shadcn/ui. Setiap baris berikut adalah pasangan latar depan dan latar belakang yang harus diuji bersama. Target kontras teks minimal 4,5 banding 1 dan penanda kontrol minimal 3 banding 1.

| Token | Depan | Latar | Penggunaan |
|---|---|---|---|
| `foreground` | `#172D36` | `#FFFFFF` | Judul, label, angka utama |
| `muted-foreground` | `#475D68` | `#F4F7F8` | Metadata dan teks pengantar di latar halaman |
| `primary` | `#FFFFFF` | `#00645C` | Tindakan utama |
| `primary-hover` | `#FFFFFF` | `#004D47` | Penunjuk berada di tombol |
| `selected` | `#00564F` | `#DCF5F0` | Navigasi dan baris terpilih, tambah tanda centang |
| `info` | `#184B85` | `#EAF2FF` | Tugas aktif, pemeriksaan, siap dibayar |
| `warning` | `#784000` | `#FFF2D6` | Tenggat dekat, kurang anggaran, parsial |
| `success` | `#145B37` | `#E4F6E9` | Keberhasilan yang sudah dikonfirmasi |
| `error` | `#96252A` | `#FFF0EF` | Validasi gagal, ditolak, terlambat |
| `destructive` | `#FFFFFF` | `#A1252C` | Konfirmasi pembatalan atau pencabutan |
| `ring` | `#2055B2` | `#FFFFFF` | Garis fokus 3 px dengan sela putih 2 px |
| `input-border` | `#667D87` | `#FFFFFF` | Batas input tanpa fokus |

Pakai `#F4F7F8` untuk latar umum dan `#FFFFFF` untuk area baca. Garis `#D9E2E5` hanya pemisah dekoratif. Beri ikon dan kata kerja pada status penting. Jangan mengandalkan warna atau ikon saja untuk menjelaskan risiko.

### Tipografi, data dan jarak

- Gunakan `system-ui`, `Segoe UI`, sans-serif untuk menghindari unduhan font tambahan. Judul halaman 28/36 px pada PC dan 24/32 px pada HP, bobot 650. Judul bagian 18/26 px. Isi dan input 16/24 px. Tabel padat dan metadata 14/20 px. Izinkan pembesaran teks.
- Nominal utama 28/36 px, bobot 650. Aktifkan `tabular-nums` untuk kolom nilai. Tampilkan `Rp1.250.000` dan `1,25 kg`. Pertahankan nominal utuh tanpa singkatan pada semua layar keputusan. Bila tidak muat, pindahkan nilai ke baris berikutnya. Nol ditulis `Rp0`. Nilai belum tersedia ditulis `Belum diketahui`.
- Tanggal ringkas `31 Des 2026`, waktu `14.05 WIB`. Tampilkan tanggal lengkap bersama hitung mundur. Bedakan **Diajukan**, **Siap dibayar**, **Dibayar** dan **Uang kembali**. Jangan menyimpulkan bulan beban dari ID pengajuan.
- Skala jarak 4, 8, 12, 16, 24, 32 dan 48 px. Beri jarak 8 px antartarget sentuh. Radius 8 px untuk kontrol dan 12 px untuk dialog. Gunakan bayangan hanya pada lapisan yang menutupi konten. Ikon SVG garis 20 px dengan area tombol minimal 44 × 44 px.

## 3. Tata letak responsif

| Lebar viewport | Navigasi | Daftar dan detail | Formulir |
|---|---|---|---|
| 320–767 px | Bawah, maksimum lima tujuan. Hilangkan Buat bila tidak berizin | Satu kolom. Detail menggantikan daftar. Kembali memulihkan posisi | Satu kolom, satu kelompok aktif, tombol lanjut di bawah isi |
| 768–1023 px | Menu dapat dibuka dari kepala halaman | Tabel ringkas dan detail layar penuh | Rincian singkat dua kolom. Bukti dan catatan selebar konten |
| ≥1024 px | Samping 232 px, dapat diringkas | Tabel dengan filter. Detail di halaman sendiri hingga tersedia ruang untuk panel | Kolom isian maksimal 720 px, ringkasan pada sisi kanan bila muat |
| ≥1280 px | Samping tetap dan pencarian global | Panel bukti minimal 360 px dan daftar minimal 560 px. Gunakan halaman penuh jika keduanya tidak muat | Total dan tindakan dapat mengikuti gulir tanpa menutupi fokus |

Area utama maksimal 1440 px. Gunakan tepi 16 px di HP dan 24–32 px di PC. Pada layar detail HP, ganti navigasi bawah dengan tindakan kontekstual dan tombol Kembali di atas. Perhitungkan safe area serta keyboard virtual. Jangan menumpuk navigasi, bilah tindakan dan pemberitahuan di tepi bawah yang sama.

## 4. Komponen dan perilaku

| Komponen | Isi dan perilaku | Batas akses atau kondisi khusus |
|---|---|---|
| `RoleSwitcher` | Nama peran aktif selalu terbaca. Saat berpindah, bersihkan pilihan, daftar dan detail peran sebelumnya | Validasi ulang izin, sesi dan MFA. Peran baru tidak menghapus konflik pengguna |
| `TaskList` | Nomor, judul, nominal, status, lama menunggu, tenggat dan aksi. Prioritaskan mendesak lalu terlama. Filter peran dan tanggal | Jumlah dan hasil pencarian hanya dari data berizin. CC tanpa tombol keputusan |
| `MoneyField` | Label mata uang, input digit, format ribuan lokal dan angka rata kanan. Simpan nilai sebagai string rupiah utuh sesuai [API](./api-specification.md) | Tolak pecahan rupiah. Hindari perubahan posisi kursor dan perubahan otomatis nominal |
| `BudgetSummary` | Urutan tetap untuk sisa buku, cadangan aktif dan tersedia. Tampilkan saldo kas terpisah beserta waktu pembaruan | Peran tanpa `budget.read` hanya melihat status kelayakan yang diperlukan pada tugas |
| `ItemAllocation` | Diminta, dari gudang, perlu beli, harga, target dan subtotal. Tampilkan perubahan nilai lama ke baru | Jika stok penuh, tawarkan serah terima. Perubahan jumlah membutuhkan alasan |
| `EvidenceViewer` | Nama, tipe, ukuran, pratinjau, kemajuan unggah dan Coba lagi per berkas. Sediakan input file selain kamera | PDF, JPG/JPEG, PNG, WebP hingga 10 MB. CSV/Excel hanya di impor mutasi. Tautan privat diperiksa ulang |
| `DecisionPanel` | Label tindakan menyebut objek atau nilai. Pisahkan Setujui, Minta revisi dan Tolak. Tampilkan alasan dan dampak sebelum konfirmasi | Bukti, konflik, delegasi kedaluwarsa dan perubahan versi diperiksa kembali saat simpan |
| `PaymentReview` | Nominal disetujui, aktual, tujuan tersamarkan, periode dan bukti. Bedakan Mulai pembayaran dan Catat hasil | Tidak ada transfer bank otomatis. Hasil belum pasti mengarahkan ke rekonsiliasi tanpa tombol bayar ulang |
| `ReceiptEditor` | Jumlah diterima sekarang, sebelumnya, sisa dan estimasi refund. Ringkas perubahan stok dan dana sebelum simpan | Tidak boleh menerima dua kali unit yang sama atau mengkredit pagu sebelum verifikasi |
| `EventTimeline` | Pelaku, waktu, peran, perubahan status serta tautan ke versi. Label Otomatis, Delegasi dan Manual | Bukti dan rincian keuangan mengikuti izin yang masih aktif |
| `BatchResult` | Jumlah dipilih dan daftar hasil per ID. Pertahankan item gagal beserta alasan | Hanya item yang dipilih eksplisit. Abaikan tembusan dan tindakan wajib individual |

## 5. Bahasa status dan tindakan

| Status server | Tampilan | Tindakan atau keterangan |
|---|---|---|
| `draft`, `submitted` | Draf, Terkirim | Lanjutkan draf atau lihat tujuan berikutnya |
| `technical`, `review` | Pemeriksaan teknis, Menunggu keputusan | Sebut petugas atau peran yang menangani |
| `revision`, `approved` | Perlu revisi, Disetujui | Perbaiki isian atau tunggu penyiapan pembayaran. Persetujuan belum mengurangi pagu |
| `waiting_budget` | Menunggu anggaran | Sistem memeriksa kembali saat pagu berubah. Pengaju tidak perlu mengirim ulang |
| `waiting_cash` | Menunggu saldo rekening | Finance memeriksa sumber dana. Hindari instruksi menaikkan pagu untuk masalah saldo |
| `ready`, `paying` | Siap dibayarkan, Pembayaran berlangsung | Tampilkan cadangan yang berlaku atau ID percobaan aktif |
| `reconciling` | Perlu rekonsiliasi | Hasil transfer belum pasti. Periksa mutasi sebelum melanjutkan |
| `awaiting_receipt`, `partial` | Menunggu penerimaan, Menunggu sisa barang | Konfirmasi penerimaan atau lihat sisa dan refund tertunda |
| `awaiting_report`, `awaiting_refund` | Menunggu LPJ, Menunggu pengembalian | Tampilkan jatuh tempo atau bukti yang diperlukan |
| `syncing`, `completed` | Menyelesaikan pencatatan, Selesai | Tampilkan hasil per modul. Hindari permintaan mengulang transaksi |
| `rejected`, `cancelled` | Ditolak, Dibatalkan | Tampilkan alasan dan riwayat. Tutup tindakan aktif |

## 6. Aksesibilitas, kegagalan dan PWA

- Gunakan `lang=id`, label permanen, urutan fokus mengikuti tampilan, judul bertingkat dan tautan lewati navigasi. Header tabel menjelaskan isi serta urutan sortir. Semua fungsi dapat dioperasikan dengan keyboard. Dialog memindahkan fokus ke judul dan mengembalikannya ke pemicu saat ditutup.
- Tampilkan kesalahan di samping isian dan ringkasan bertaut pada awal formulir. Pertahankan isian yang benar. Contoh pesan `Jumlah diterima maksimal 3 unit karena 7 unit sudah tercatat.` Sampaikan hasil simpan melalui `role=status` dan kesalahan penghalang melalui `role=alert`.
- Beri indikator proses pada tombol dan cegah kirim ganda. Perubahan finansial menunggu hasil server. Jika versi berubah, tampilkan perbandingan sebelum memutuskan ulang. Jika respons pembayaran hilang, tawarkan **Periksa status**. Hindari pengulangan transaksi tanpa kepastian hasil.
- Saat memuat, pertahankan lebar kolom dan label. Bedakan `Belum ada tugas`, `Tidak ada hasil untuk filter ini` dan `Data belum dapat dimuat`. Sediakan Hapus filter atau Coba lagi sesuai penyebab. Perubahan Realtime tidak boleh memindahkan baris yang sedang diperiksa.
- Transisi fokus dan panel 120–180 ms. Hormati `prefers-reduced-motion`. Layar luring hanya memuat aset publik dan pesan sambungkan kembali. Jangan menyimpan bukti dan respons keuangan di cache PWA. Saat daring lagi, ambil versi terbaru dan validasi hak sebelum mengaktifkan tindakan.
- Uji rancangan pada lebar 320, 390, 768, 1024 dan 1440 px, pembesaran 200%, navigasi keyboard, pembaca layar, serta teks Indonesia panjang. Targetkan WCAG 2.2 AA. Kepatuhan penuh memerlukan pengujian pada implementasi.
