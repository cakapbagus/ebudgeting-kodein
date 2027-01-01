# Wireframe aplikasi anggaran sekolah

Draf 1.0 • [Sistem desain](./design-system.md) · [Navigasi dan izin](./menu-dan-hak-akses.md) · [PRD](./prd.md) · [Kontrak API](./api-specification.md)

Sketsa ini menunjukkan urutan baca, isi dan keputusan setiap layar. Semua ID, angka, waktu dan contoh kegiatan adalah data simulasi. Kurung siku menunjukkan kontrol. Urutan pada layar kecil mengikuti sketsa HP. Isi yang muncul bergantung pada identitas dan peran aktif.

## 1. Beranda dan navigasi

### PC • Finance • `/`

```text
Anggaran Sekolah    [Cari nomor, kegiatan atau vendor]     [Notifikasi 3] [Finance ▾]
─────────────────────────────────────────────────────────────────────────────────────
Beranda             Selasa, 12 Januari 2027                         [Buat pengajuan]
Tugas saya      3   Perlu tindakan hari ini
Pengajuan saya      1 transfer belum pasti. Periksa mutasi sebelum membayar lagi.
Penerimaan & LPJ
                    [Perlu tindakan 3]  [Tembusan 1]  [Riwayat]          [Filter ▾]
Anggaran            Pengajuan               Status                    Nilai   Aksi
Pembayaran          PJ-202701-018  Sewa     Perlu rekonsiliasi   Rp1.250.000 [Cek]
Rekening & kas      PJ-202701-014  Kertas   Siap dibayarkan        Rp950.000 [Buka]
Rekonsiliasi        PJ-202701-011  Kegiatan Verifikasi refund       Rp100.000 [Buka]
Laporan
                    Anggaran Januari 2027                         [Lihat rincian]
                    Sisa buku             Dicadangkan                Tersedia
                    Rp10.900.000          Rp2.200.000                Rp8.700.000
Akun                Saldo rekening ditampilkan terpisah di Rekening & kas.
```

Nilai Rp2.200.000 mencakup Rp1.250.000 yang hasil transfernya belum pasti dan Rp950.000 yang siap dibayar. Refund Rp100.000 masih menunggu verifikasi. Klik **Cek** membuka pasangan bukti dan mutasi. Ringkasan anggaran hanya tampil untuk pengguna berizin.

### HP • Pengaju • `/`

```text
Anggaran Sekolah           [Staf ▾]
Selasa, 12 Januari 2027

Tugas saya                      2
─────────────────────────────────
LPJ jatuh tempo hari ini
Kunjungan belajar · PJ-202701-008
12 Jan 2027        [Lengkapi LPJ]
─────────────────────────────────
Barang sudah tiba?
Kertas A4 · PJ-202701-014
                [Cek penerimaan]

Pengajuan terbaru     [Lihat semua]
Sewa alat · Menunggu anggaran
Sudah disetujui. Tidak perlu
mengajukan ulang.

Beranda   Tugas   Buat   Info   Lainnya
```

Gunakan label aksesibel **Notifikasi** untuk pintasan Info. Saat halaman berasal dari notifikasi, buka detail setelah pemeriksaan sesi. Kembali menuju daftar relevan jika tidak ada riwayat aplikasi.

### Variasi beranda berdasarkan peran (F01, F15–F17)

| Peran | Urutan informasi dari atas | Aksi utama |
|---|---|---|
| Staf | Revisi dan tenggat LPJ, penerimaan, pengajuan terakhir, templat favorit | Buat pengajuan atau lanjutkan tugas terdekat |
| Kabid Sarpras | Barang perlu diperiksa, tugas siap beli, serah terima, stok minimum | Periksa stok dan tetapkan jumlah beli |
| Finance | Transfer belum pasti, siap dibayarkan, verifikasi refund, ringkasan anggaran | Periksa mutasi atau mulai pembayaran |
| Kepsek | Keputusan operasional sampai Rp1 juta, pengecualian nota, pagu tersedia, tembusan | Tinjau pengajuan atau ajukan tambahan anggaran |
| Yayasan | Keputusan di atas Rp1 juta, CapEx semua nilai, tambahan pagu, histori penyesuaian | Tinjau kebutuhan dan dampak anggaran |
| PIC proyek | Hanya proyek yang ditugaskan, bukti kurang dan progres terakhir | Catat audit fisik |
| Administrator | Undangan, status akun, MFA dan konfigurasi kanal | Undang pengguna. Tidak ada data finansial otomatis |
| Pengelola integrasi | Masa berlaku kunci dan pemakaian sesuai izin | Rotasi atau cabut kunci |

## 2. Akses dan pengajuan (F01–F07, F16)

### Masuk dan akun • `/akun`

Undangan sah → masuk dengan Google atau username/email dan kata sandi → MFA bila wajib → pilih peran aktif bila lebih dari satu → beranda. Tautan kedaluwarsa memberi petunjuk meminta undangan baru. Di Akun, pisahkan metode masuk, pengaitan Discord, perangkat Web Push, delegasi dan preferensi persetujuan rutin. Discord hanya untuk verifikasi tujuan pesan.

### Formulir HP • `/pengajuan`

```text
[Kembali]              Draf tersimpan
Pengajuan barang
1 Kebutuhan   2 Rincian   3 Periksa

Nama barang
[Kertas A4                         ]
Jumlah diminta       Satuan
[10             ]    [rim          ]
Lokasi penggunaan
[Ruang guru                        ]
Prioritas
(•) Normal   ( ) Mendesak
[ ] Gunakan sebagai pengajuan rutin

Pemeriksaan berikutnya
Kabid Sarpras akan memeriksa stok.
                         [Lanjutkan]
```

- **Staf atau Finance, barang operasional.** Kirim kebutuhan tanpa menebak nilai beli. Pada tahap teknis, Sarpras melihat `Diminta 10 − Gudang 4 = Beli 6`. Dengan harga Rp150.000, total keputusan Rp900.000 ke Kepsek. Jika stok penuh, tampilkan **Serahkan dari gudang** tanpa tahap pembayaran.
- **Kabid Sarpras mengajukan sendiri.** Gabungkan alokasi stok, vendor, harga dan target dalam formulir. Tombol **Kirim ke Kepsek** atau **Kirim ke Yayasan** mengikuti nilai beli. Riwayat menjelaskan persetujuan teknis otomatis D4.
- **Dana, uang muka dan reimburse.** Pilih tujuan, rincian, tanggal, nota dan rekening tersamarkan. Tampilkan label `Transfer internal · dampak pagu Rp0` untuk pemindahan Sarpras. Hitung batas klaim H+5 dari tanggal acuan. Unggah kamera atau berkas dengan pratinjau.
- **CapEx.** Hanya Finance. Untuk barang, masukkan data teknis dan target aset langsung. Jasa melewati pemeriksaan teknis. Keduanya menuju Yayasan. Pilihan sumber hanya Yayasan dan Sekolah Utama. Tampilkan kewajiban audit fisik.
- **Tambahan anggaran.** Hanya Kepsek. Tampilkan sisa saat draf dibuat dan saat ini. Minta nominal, urgensi, penyebab dan peruntukan. Jelaskan keputusan manual Yayasan. Persetujuan menambah pagu satu kali, transfer likuiditas tidak menambah lagi.
- **Rutin dan mendesak.** Mendesak membuka isian alasan. Rutin menampilkan versi templat dan tahap yang memenuhi syarat otomatis. Jika syarat berubah, tunjukkan perbedaan dan petugas manual. Duplikasi selalu menghasilkan draf baru tanpa bukti atau keputusan lama.

## 3. Tugas dan keputusan (F02, F04, F07, F17)

### PC • `/tugas` dan `/pengajuan/:id`

```text
Tugas saya   [Perlu tindakan 4] [Delegasi 1] [Tembusan] [Riwayat]
[Filter jenis ▾] [Urutkan ▾]                2 dipilih [Tinjau pilihan]
─────────────────────────────────┬─────────────────────────────────────
[ ] PJ-202701-022   Rp900.000     │ PJ-202701-022 · Barang operasional
    Kertas A4 · Menunggu 3 jam    │ Diminta 10 rim · Gudang 4 · Beli 6
[x] PJ-202701-023   Rp220.000     │ Harga per rim             Rp150.000
    Transportasi                 │ Total untuk keputusan     Rp900.000
[x] PJ-202701-024   Rp340.000     │ Target   Gudang utama
    Perlengkapan                 │ [Lihat penawaran] [Riwayat]
                                 │ Keputusan belum memotong pagu.
                                 │ [Tolak] [Minta revisi] [Setujui]
```

Panel kanan hanya berlaku untuk ID yang dibuka. **Tinjau pilihan** membuka daftar terpisah dengan ID, nilai dan alasan pengecualian. Jangan memilih seluruh hasil lintas halaman secara tersirat. Tampilkan hasil tiap ID dan sisakan kegagalan untuk ditinjau. Jika ada perubahan peran, bersihkan pilihan.

### HP • keputusan tunggal

```text
[‹ Tugas]                   Kepsek
PJ-202701-022          Versi 2
Kertas A4                Rp900.000

Diminta 10 · Gudang 4 · Beli 6
Harga per rim            Rp150.000
[Bandingkan versi]   [Buka bukti]

Setelah disetujui
Sistem memeriksa pagu dan saldo.

[Minta revisi]             [Tolak]
[       Setujui Rp900.000        ]
```

Pada tembusan, ganti seluruh tombol dengan `Tembusan · Keputusan ada pada Yayasan`. Jika nilai berubah menjadi Rp1.100.000, keputusan sebelumnya tidak cukup. Tampilkan perbedaan dan jalur Yayasan. Jika versi atau delegasi sudah berubah, blokir keputusan dan tawarkan **Muat versi terbaru**.

## 4. Pembayaran lintas bulan (F08, F12, F14, F15)

### Finance • `/pembayaran`

```text
[Menunggu anggaran] [Siap dibayarkan] [Dalam proses] [Perlu rekonsiliasi]
PJ-202612-041 · Sewa peralatan                         Rp950.000
Diajukan 31 Des 2026                         Disetujui 31 Des 2026

31 Des   Menunggu anggaran     Tersedia Rp900.000 · Kurang Rp50.000
01 Jan   Siap dibayarkan       Dicadangkan pada Januari 2027

Sisa buku Januari     Cadangan aktif        Tersedia setelah cadangan
Rp10.900.000           Rp950.000              Rp9.950.000

Sumber   Sekolah Utama            Tujuan   Vendor · •••• 2718
[Riwayat]                                       [Mulai pembayaran]
```

| Keadaan | Aksi yang ditampilkan | Umpan balik |
|---|---|---|
| Pagu kurang | Lihat rincian | Tidak perlu mengajukan ulang. Tidak ada cadangan |
| Pagu cukup, saldo Sarpras kurang | Finance mencatat transfer internal | Transfer netral. Periksa kembali sebelum pembelian vendor |
| Siap dibayar | Mulai pembayaran | Konfirmasi ID, sumber, tujuan dan nilai. Tegaskan transfer dilakukan oleh petugas di luar aplikasi |
| Pembayaran berlangsung | Catat hasil | Masukkan bukti dan tanggal. Sukses mengubah cadangan menjadi realisasi sekali |
| Hasil belum pasti | Periksa mutasi | Dana tetap ditahan. Sembunyikan tombol pembayaran baru |
| Harga naik atau rekening diganti | Ajukan persetujuan ulang | Tampilkan nilai lama dan baru. Harga lebih rendah hanya melepas selisih |
| Reimburse pribadi Finance | Tampilkan nama pelaksana yang sah | Bila Finance tunggal mengeksekusi sendiri, pemutus menerima tugas verifikasi bukti |

## 5. Penerimaan parsial dan refund (F02–F05, F13)

### HP • `/penerimaan`

```text
[‹ Penerimaan]       PJ-202701-031
Meja lipat · 10 unit telah dibayar
Harga per unit            Rp100.000
Diterima sebelumnya               0
Diterima sekarang           [ 7   ]
Masih kurang               3 unit

[Aktifkan kamera]   [Pilih berkas]
Nota.pdf      Terverifikasi
Foto.jpg      Terverifikasi

Stok masuk                 7 unit
Refund tertunda          Rp300.000
Pagu berubah setelah uang kembali
terverifikasi.
[     Simpan penerimaan 7 unit    ]
```

Setelah simpan, tampilkan status **Menunggu sisa barang**, ID refund tertaut, **Catat barang susulan** dan **Catat pengembalian** sesuai hak. Jika 2 unit menyusul, tampilkan perubahan `Rp300.000 → Rp100.000`. Serah terima pengguna mengurangi stok aktual dan memperbarui lokasi aset. Jangan menambahkan kembali stok lama.

### Finance • verifikasi bukti

```text
Refund · Sisa 1 unit                              Rp100.000
Pengembalian   (•) Tunai   ( ) Transfer/non-tunai
Tanggal uang kembali      28 Feb 2027
Kuitansi                  KAS-0287         [Lihat bukti]
Tanggal verifikasi        01 Mar 2027
Dampak pagu Februari                             +Rp100.000
[Periksa selisih]                     [Verifikasi Rp100.000]
```

Transfer menampilkan mutasi pengganti kuitansi. CapEx dan pengembalian internal menampilkan `Dampak pagu Rp0`. Jika periode sudah terkunci, jelaskan jurnal penyesuaian untuk periode pengembalian. Untuk refund milik Finance tunggal, hanya pejabat pengganti dapat memverifikasi. LPJ di tab tersendiri menampilkan H+2 Senin–Jumat serta status terlambat tanpa menutup akses pengajuan baru.

## 6. Layar pendukung

| Rute | Susunan dan interaksi utama | Kondisi penting |
|---|---|---|
| `/anggaran` | Pilihan periode → sisa buku, cadangan dan tersedia → rincian pergerakan → divisi/kegiatan → RAB dan realisasi | Tampilkan nominal dan tabel sumber di samping grafik. Pisahkan alokasi dari tambahan pagu |
| `/kas` | Rekening → saldo buku vs mutasi terakhir → pratinjau impor → cocokkan selisih | Tampilkan potensi duplikat sebelum konfirmasi. Setoran tunai internal netral |
| `/inventori` | Cari SKU/lokasi → stok fisik, dicadangkan dan tersedia → riwayat → mutasi atau opname | Aset menampilkan lokasi, kondisi dan penanggung jawab. Cegah stok negatif |
| `/rekonsiliasi` | Periode → selisih dan transfer belum pasti → cadangan dan LPJ → tinjau tutup buku | Periode terkunci hanya menyediakan koreksi tertaut bagi petugas berizin |
| `/laporan` | Domain → filter → tabel → detail → ekspor Excel/PDF | Hilangkan kolom terlarang pada layar dan hasil ekspor |
| `/notifikasi` | Belum dibaca → ringkasan kejadian → buka detail setelah validasi sesi | Grup Discord menerima satu pesan utama dan thread status. DM pribadi tidak dialihkan ke grup |
| `/admin` | Undangan → akun → peran dan izin → konfigurasi kanal | Tanpa akses otomatis ke bukti keuangan. Tinjau dampak perubahan sebelum menyimpan |
| `/integrasi` | Sistem → cakupan operasi → masa berlaku → terbitkan, rotasi, cabut | Tampilkan kunci penuh sekali. Setelah ditutup hanya tampil awalan dan pemakaian terakhir |
| `/audit` | Filter tanggal, objek dan pelaku → kejadian → perbedaan sebelum/sesudah | Hanya baca. Rahasia dan data di luar izin tidak muncul |

## 7. PWA dan pengujian rancangan (F09–F11)

- **Pemasangan.** Di Akun tampilkan petunjuk perangkat. Pada iPhone/iPad arahkan ke Tambahkan ke Layar Utama lalu buka aplikasi terpasang. Tampilkan Aktifkan notifikasi hanya setelah dukungan diperiksa. Jika izin ditolak, pusat notifikasi tetap tersedia.
- **Koneksi putus.** Tampilkan `Koneksi terputus. Sambungkan kembali untuk memeriksa status.` Jangan mengirim ulang pembayaran. Setelah tersambung, periksa status server sebelum membuka kembali tindakan.
- **Uji tugas.** Minta pengaju membuat draf dari templat, Kepsek menilai revisi tanpa menyetujui tembusan, Finance membedakan kekurangan pagu dari saldo kas, dan Sarpras menyelesaikan penerimaan parsial. Catat kesalahan nominal, aksi ganda, waktu tugas dan langkah yang memerlukan bantuan.
- **Kriteria layar.** Pada 320 px serta pembesaran 200%, pengguna tetap dapat membaca ID, nilai utuh, tujuan dan dampak tindakan. Uji navigasi kembali, keyboard virtual, fokus setelah galat, pencabutan hak dari sesi lain serta klik notifikasi lama. Rancangan ini belum merupakan hasil uji aplikasi berjalan.
