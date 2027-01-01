# Review percepatan alur pengajuan anggaran

1 Januari 2027 • Pendamping [PRD website anggaran](./prd.md) • SOP-KEU-001/2026 v2.12

## Rekomendasi utama

Mulai dengan menghilangkan antrean yang tidak diwajibkan SOP. Pengajuan operasional di atas Rp1 juta langsung masuk ke Yayasan. Kepsek menerima tembusan. Pembelian barang dengan saldo Sarpras cukup langsung masuk ke daftar belanja Sarpras. Setelah penerimaan lengkap, sistem melakukan pembukuan tanpa tugas input ulang untuk Finance.

Review ini didasarkan pada matriks, langkah operasional tertulis dan lampiran PDF. Belum ada data waktu transaksi atau observasi kerja petugas. Temuan di bawah adalah risiko keterlambatan yang perlu diuji. Belum ada dasar untuk menyebut satu tahap sebagai yang paling lambat.

## Prioritas pelaksanaan

| Urutan | Potensi keterlambatan | Tindakan yang disarankan | Cara memeriksa hasil |
|---|---|---|---|
| 1 | Menunggu orang yang hanya menerima tembusan | Terapkan matriks F02–F04 di server. Pisahkan daftar Perlu tindakan dan Tembusan. Dana dan jasa langsung ke pemutus. | Nol tugas persetujuan untuk penerima CC. Nol pemeriksaan teknis jasa. |
| 2 | Pembelian tertahan di Finance | Perlihatkan stok, hitung kekurangan, pilih target dan harga dalam satu layar. Saat disetujui, periksa saldo terkini. Hubungi Finance hanya bila kurang. | Nol tugas transfer untuk pembelian bersaldo cukup. Ukur waktu persetujuan sampai siap beli. |
| 3 | Dokumen bolak-balik | Validasi per tahap. Minta nota dan foto pembelian ketika barang diterima. Untuk reimburse periksa tanggal, nominal dan nota sejak pengajuan. Gabungkan catatan revisi per kolom dalam satu pengembalian. | Ukur tingkat lolos pemeriksaan pertama dan jumlah revisi per transaksi. |
| 4 | Pengaju tidak tahu kapan harus bertindak | Berikan tautan langsung ke tugas aktif, pemilik, umur antrean dan bukti yang kurang. Ingatkan LPJ dan tawarkan formulir refund yang sudah terisi dari transaksi asal. | Pantau pembayaran sampai konfirmasi, LPJ terlambat dan refund menunggu verifikasi. |
| 5 | Pencatatan ulang saat integrasi gagal | Tampilkan status Finance dan inventori terpisah. Ulangi pengiriman yang gagal dengan ID sama. | Ukur waktu sinkronisasi dan jumlah catatan ganda. |
| 6 | Transaksi rutin menumpuk | Mulai dari templat terisi otomatis. Aktifkan persetujuan otomatis per akun setelah data stabil dan kontrol pemecahan transaksi diuji. | Bandingkan waktu dan tingkat koreksi transaksi rutin manual dengan otomatis. |

**Contoh jalur singkat** — Staf meminta 10 unit. Stok tersedia 4, maka pembelian 6 unit seharga Rp150.000 per unit bernilai Rp900.000. Kepsek memutuskan. Dengan saldo Sarpras cukup, Sarpras langsung membeli. Pengaju mengonfirmasi setelah nota dan foto lengkap. Finance menerima jurnal dan inventori menerima 6 unit baru. Nilai awal 10 unit tidak menentukan pemutus (hlm. 4, 10, 19).

## Keputusan produk per 1 Januari 2027

- **D1** Pengembalian dari transfer internal murni tetap netral. Finance memverifikasi mutasi dan hanya memulihkan beban asal yang belum dipulihkan. Tahan kasus ambigu untuk verifikasi.
- **D2** Pengajuan dan persetujuan tidak mengurangi pagu. Saat siap dibayar, cadangkan anggaran bulan berjalan. Saat pembayaran berhasil, ubah cadangan menjadi realisasi sekali sesuai tanggal pembayaran aktual.
- **D3** LPJ maksimal H+2 dan reimburse maksimal H+5. Mulai menghitung setelah H dan hanya hitung Senin–Jumat. Sabtu dan Minggu dilewati. Lihat F03 dan bagian 2.4 di [PRD](./prd.md) untuk asumsi tanggal acuan dan contoh lintas periode.

- **D4** Saat Kabid Sarpras mengajukan barang operasional, satu formulir memuat kebutuhan dan pemeriksaan teknis. Pengiriman valid otomatis menyetujui tahap teknis dan mencatat jejak audit. Keputusan keuangan tetap mengikuti matriks. Ukur jumlah tugas pemeriksaan teknis kedua untuk jalur ini dengan target nol.
- **D5** Pengajuan berulang dapat disetujui otomatis per tahap jika templat sudah disahkan dan tetap sama, nominal, rekening, penerima dan target terkait tidak berubah, akun berwenang dan aktif untuk otomatisasi, pagu operasional cukup serta tidak ada indikasi pemecahan transaksi. Bila satu syarat gagal, arahkan tahap terkait ke pemeriksaan manual. D4 tetap berlaku khusus tahap teknis.
- **D6** Anggaran, Finance dan inventori Sarpras berada dalam satu aplikasi untuk satu sekolah. Sediakan endpoint CRUD dan manajemen API key bagi sistem eksternal. Uji izin per operasi, rotasi, pencabutan, audit dan perlindungan transaksi terkunci sesuai F09 di [PRD](./prd.md).
- **D7–D10** Bila pagu kurang, pertahankan pengajuan pada status Menunggu anggaran tanpa cadangan. Setelah rollover, top-up atau penambahan pagu, periksa ulang dana bulan berjalan dengan ID yang sama. Pengajuan Desember yang baru siap dibayar Januari memakai anggaran Januari. Harga turun melepas selisih, harga naik memerlukan persetujuan baru. Batalkan dengan alasan sebelum pembayaran, gunakan koreksi atau refund sesudahnya.
- **D11–D12** Penerimaan parsial langsung membuat refund atas selisih terbayar. Setelah verifikasi transfer/non-tunai atau kuitansi tunai, pulihkan beban yang memenuhi D1 di bulan tanggal pengembalian. Catat stok keluar saat serah terima. Rekonsiliasi barang susulan agar tidak sekaligus menerima refund untuk unit yang sama.
- **D13–D18** Ingatkan LPJ dan eskalasikan keterlambatan tanpa pemblokiran otomatis. Dukung delegasi sementara, prioritas mendesak dengan alasan, multi-peran, jurnal koreksi tertaut dan pemeriksaan pemecahan transaksi selama tujuh hari.
- **D19** Finance mengisi data teknis CapEx barang sekaligus saat mengajukan. Persetujuan teknis otomatis, keputusan tetap di Yayasan dan audit fisik oleh Sarpras/PIC. Finance tunggal dapat mengeksekusi reimburse dan refund pribadi. Bukti reimburse diperiksa approver, bukti refund diperiksa pejabat pengganti. Lihat matriks F15.

## Cakupan pelaksanaan

Gunakan F12–F17 untuk anggaran, inventori, rekonsiliasi rekening, kewenangan Finance, akun dan percepatan pengajuan. Ikuti T1–T15 di PRD. Registrasi memakai undangan dengan Google SSO yang ditautkan ke akun username/email dan kata sandi. Discord OAuth memverifikasi identitas penerima DM. Bot lama hanya mengirim satu pesan utama per pengajuan, pembaruan di thread yang sama dan DM personal.

**Risiko D1** — Sekolah memindahkan Rp1 juta ke Sarpras. Sarpras mengembalikan Rp300 ribu yang belum pernah dibelanjakan. Jika transfer pertama netral dan pengembalian menambah pagu, anggaran naik Rp300 ribu tanpa dana baru. Kasus ini perlu dipisahkan dari sisa uang muka eksternal yang sudah memotong anggaran.

## Rencana pengukuran dan tindak lanjut

1. Selama empat minggu awal, catat ID, jenis, rentang nilai, petugas, waktu masuk dan keluar tiap tahap, alasan revisi, serta status manual atau otomatis. Gunakan catatan yang tersedia atau pencatatan waktu sederhana jika website belum berjalan.
2. Ukur terpisah waktu draf ke kirim, pemeriksaan Sarpras, revisi pengaju, keputusan, transfer, pembelian/pengiriman, konfirmasi, LPJ, refund dan sinkronisasi. Untuk stok penuh ukur sampai serah terima. Untuk tambahan anggaran ukur sampai pagu diperbarui atau penolakan diterima. Pisahkan waktu tunggu vendor dari waktu internal.
3. Setiap minggu, tampilkan jumlah selesai, umur kasus terbuka, median dan P90 per tahap. Prioritaskan tahap dengan total waktu tunggu terbesar. Tinjau lima kasus tertua bersama pemilik tahap. Jangan menghapus waktu revisi dari durasi keseluruhan.
4. Uji pengingat setelah empat jam kerja dan pemberitahuan ke penanggung jawab setelah satu hari kerja untuk pemeriksaan serta keputusan manual. Ini usulan uji coba, bukan tenggat SOP. Keterlambatan tidak memberi persetujuan otomatis.
5. Setelah empat minggu uji coba, bandingkan kelompok sejenis dengan kondisi awal menggunakan KPI di PRD. Tunda perluasan bila ada selisih anggaran, pencatatan ganda atau persetujuan tanpa kewenangan.
