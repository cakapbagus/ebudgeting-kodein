# Struktur menu dan matriks hak akses

Rancangan teknis untuk [PRD 1.7](./prd.md) • Satu sekolah • 1 Januari 2027

Dokumen ini menerjemahkan F01–F17 ke navigasi, izin server dan pengujian. [Arsitektur aplikasi](./architecture.md) menjelaskan penerapan izin pada setiap jalur akses. Kode izin, rute, batas baca laporan dan hak administratif merupakan usulan implementasi. Keputusan bisnis D1–D19 tetap mengacu pada PRD.

## 1. Struktur menu

Tampilkan menu jika pengguna memiliki setidaknya satu aksi yang relevan. Gunakan satu halaman detail per pengajuan, termasuk ketika dibuka dari notifikasi, pencarian atau tugas. Tampilkan hanya tindakan yang saat itu sah. Pengguna dapat melihat riwayat pengajuan sendiri meski tahap pengerjaannya sudah berpindah.

| Menu dan rute | Isi dan tindakan utama | Akses | Acuan |
|---|---|---|---|
| Beranda `/` | Ringkasan tugas, urgensi, tenggat, pintasan sesuai peran aktif | Semua akun aktif | F17 |
| Tugas saya `/tugas` | Perlu tindakan, delegasi, tembusan, riwayat keputusan, persetujuan cepat dan massal | Penerima tugas atau tembusan | F02, F03, F04, F06, F07, F16, F17 |
| Pengajuan saya `/pengajuan` | Buat, draf otomatis, revisi, duplikasi, templat favorit dan pengajuan berulang | Pengaju sesuai jenis | F01, F07, F17 |
| Detail `/pengajuan/:id` | Rincian, lampiran, timeline, perbedaan revisi, keputusan dan tugas lanjutan | Pemilik atau pihak berwenang pada transaksi | F01–F06 |
| Penerimaan dan LPJ `/penerimaan` | Konfirmasi dana, unggah nota, penerimaan lengkap/parsial, hitung mundur dan refund | Pemilik atau pemeriksa fisik yang ditugaskan | F02, F03, F04, F05, F13 |
| Anggaran `/anggaran` | Pagu, cadangan, realisasi, ketersediaan, alokasi divisi, RAB dan histori. Tab tambahan anggaran dan penyesuaian sesuai izin | Finance, Kepsek, Yayasan | F06, F08, F12 |
| Pembayaran `/pembayaran` | Menunggu anggaran, siap dibayarkan, dalam proses, perlu rekonsiliasi, bukti transfer dan refund | Finance. Sarpras hanya pembelian operasional yang ditugaskan | F02–F05, F15 |
| Rekening dan kas `/kas` | Saldo awal, kas tunai, mutasi bank, impor CSV/Excel, pencocokan dan penyesuaian | Finance | F05, F14 |
| Inventori `/inventori` | Stok, lokasi, aset, alokasi, pembelian, mutasi, serah terima, kondisi, penanggung jawab dan stok opname | Sarpras. Finance mendapat pemilih stok dan target aset pada formulir CapEx | F02, F04, F13 |
| Rekonsiliasi `/rekonsiliasi` | Selisih, transaksi terbuka, jurnal koreksi dan tutup buku | Finance | F08, F12, F14 |
| Laporan `/laporan` | Realisasi per kegiatan, histori periode, stok, waktu proses dan ekspor PDF/Excel | Sesuai cakupan laporan pada bagian 3 | F08, F12, F13, F17 |
| Notifikasi `/notifikasi` | Pesan pribadi, status baca, tautan tugas | Pemilik akun | F11 |
| Akun `/akun` | Peran aktif, MFA, Google SSO, kata sandi, tautan Discord, Web Push, pemasangan PWA, delegasi dan pengaturan otomatisasi yang diizinkan | Pemilik akun | F07, F10, F11, F16 |
| Administrasi `/admin` | Undangan, akun, peran, izin serta konfigurasi kanal Discord | Administrator berizin | F11, F16 |
| Integrasi `/integrasi` | Dokumentasi, daftar sistem, cakupan kunci, rotasi, pencabutan dan penggunaan | Pengelola API berizin | F09 |
| Audit `/audit` | Penelusuran perubahan, pelaksana, keputusan otomatis dan kegagalan | Akses baca khusus sesuai domain | F07, F09, F15, F16 |

**Navigasi cepat.** Ponsel menampilkan Beranda, Tugas, Buat, Notifikasi dan Lainnya. Sembunyikan Buat jika pengguna tidak mempunyai izin pengajuan. Di PC gunakan menu samping dengan pencarian lintas modul. Pencarian, jumlah tugas dan pratinjau mengikuti filter akses yang sama dengan halaman detail.

## 2. Matriks tindakan bisnis

Kolom di bawah mencantumkan seluruh pemberi hak untuk setiap tindakan. Tolak secara bawaan jika tidak ada izin yang cocok. Staf mencakup guru, mentor, PIC kegiatan, admin sekolah dan Kabid Sarpras sesuai PRD. Administrator aplikasi memiliki fungsi teknis tersendiri. PIC proyek hanya mendapat hak audit pada penugasan terkait. Kepsek atau Yayasan yang juga bertugas sebagai staf menggunakan peran Staf untuk mengajukan barang operasional.

| Kode izin | Pemegang | Batas penggunaan |
|---|---|---|
| `request.goods.create` | Staf, Finance | Barang operasional. Hanya Kabid Sarpras yang mengajukan sebagai Sarpras memakai formulir gabungan D4 |
| `request.funds.create` | Staf, Finance | Dana, uang muka, jasa, reimburse atau pemindahan ke Sarpras |
| `request.capex.create` | Finance | Barang modal dengan pemeriksaan teknis gabungan F04. Jasa langsung ke Yayasan |
| `budget.increase.request` | Kepsek | Bulan berjalan, alasan wajib |
| `request.own.manage` | Pengaju sesuai jenis | Baca, revisi saat diminta, kirim, duplikasi sesuai izin saat ini. Hanya draf boleh dihapus secara logis |
| `request.cancel` | Pengaju terkait | Sebelum pembayaran, alasan wajib. Jika transfer sudah dimulai, pastikan hasilnya melalui rekonsiliasi dahulu |
| `goods.technical.review` | Kabid Sarpras | Periksa stok, kuantitas, harga, vendor dan target barang operasional. Alasan perubahan kuantitas wajib |
| `operating.approve.school` | Kepsek | Rp1–Rp1.000.000 berdasarkan total final yang perlu dibeli atau dibayarkan |
| `operating.approve.foundation` | Yayasan | Mulai Rp1.000.001. Kepsek menerima tembusan tanpa hak keputusan |
| `receipt.exception.approve` | Kepsek | Hanya pengecualian nota mikro darurat F03. Keputusan nominal tetap terpisah |
| `capex.approve` | Yayasan | Semua nilai CapEx. Kepsek dapat menerima tembusan |
| `budget.increase.approve` | Yayasan | Keputusan manual. Jika ditolak, catatan wajib |
| `approval.automation.configure` | Kabid Sarpras, Kepsek, Yayasan | Hanya tahap sendiri yang memenuhi F07. Pemberian kuasa sementara tidak mengubah pengaturan pemilik |
| `payment.execute` | Finance | Transfer setelah validasi siap bayar. CapEx tidak boleh melalui rekening Sarpras. Periksa D19 |
| `purchase.execute` | Kabid Sarpras | Beli barang operasional dari rekening Sarpras setelah pemeriksaan dana. Unggah nota |
| `receipt.confirm` | Pengaju terkait | Barang operasional atau dana milik sendiri. Catat parsial sesuai D11 |
| `capex.physical.confirm` | Kabid Sarpras atau PIC proyek yang ditugaskan | Bukti fisik material/progres sebelum penyelesaian. Persetujuan teknis Finance tidak memberi hak audit fisik |
| `lpj.submit` | Pengaju dana terkait | Unggah bukti dan realisasi. Keterlambatan menimbulkan eskalasi D13 |
| `refund.submit` | Staf, Finance, Sarpras terkait | Terikat transaksi asal. Pengembalian tunai atau non-tunai. Sistem membuat refund parsial sesuai D11 |
| `refund.verify` | Finance yang berbeda dari pengembali atau pejabat pengganti yang ditunjuk sesuai D19 | Cocokkan mutasi atau kuitansi. Batasi pemulihan anggaran sesuai D1 dan bulan pengembalian |
| `payment.personal.verify` | Pemutus transaksi yang sah | Verifikasi bukti reimburse pribadi yang dieksekusi Finance tunggal |

Untuk keputusan di atas, tindakan menyetujui, menolak dan meminta revisi menggunakan batas kewenangan yang sama. Tembusan hanya membuka informasi yang relevan. Persetujuan massal mengevaluasi setiap ID dengan aturan yang sama seperti persetujuan individual. Lewati transaksi yang memerlukan tinjauan individual dan berikan alasan.

## 3. Pengelolaan data dan administrasi

| Kode izin | Pemegang atau cakupan | Pembatasan |
|---|---|---|
| `budget.read` | Finance, Kepsek, Yayasan | Ringkasan sekolah, histori dan realisasi. Rincian rekening mengikuti hak tersendiri |
| `budget.plan.manage` | Finance | Kategori, alokasi divisi dan RAB. Tidak menambah pagu utama |
| `budget.adjust` | Yayasan | Penyesuaian pagu dan top-up dengan audit sebelum/sesudah |
| `cash.manage` | Finance | Rekening sekolah, kas, impor, rekonsiliasi dan koreksi dengan bukti |
| `inventory.manage` | Kabid Sarpras | Master, lokasi, mutasi, stok opname, aset dan kondisi. Perubahan stok harus melalui pergerakan tercatat |
| `inventory.lookup` | Kabid Sarpras, Finance untuk F04 | Stok dan lokasi yang diperlukan pada pengajuan. Tanpa izin mutasi melalui pencarian |
| `period.close` | Finance | Rekonsiliasi dan penguncian periode. Simpan snapshot serta kewajiban terbuka |
| `journal.correct` | Finance | Jurnal koreksi tertaut dengan bukti. Tidak boleh menimpa transaksi terkunci |
| `report.read` | Finance untuk keuangan, Sarpras untuk inventori, Kepsek dan Yayasan untuk ringkasan sekolah | Cakupan per domain berlaku juga untuk agregasi dan pencarian |
| `report.export` | Pemegang izin ekspor sekaligus `report.read` | Terapkan batas baris dan kolom di server. Catat hasil ekspor |
| `delegation.manage` | Pemilik kewenangan yang dapat didelegasikan | Hanya tugas persetujuan dalam batas sendiri dan periode sah |
| `identity.manage` | Administrator | Undang, nonaktifkan dan kelola akses. Tidak otomatis berhak menyetujui transaksi atau membaca lampiran keuangan |
| `notification.configure` | Administrator berizin | Pemetaan kanal grup dan thread. Pengguna mengelola langganan perangkat dan tautan Discord sendiri |
| `api.keys.manage` | Pengelola integrasi dengan izin eksplisit | Kelola kunci per sistem dan cakupan. Jangan berikan izin finansial melalui kunci |
| `audit.read` | Petugas dengan izin audit per domain | Hanya baca. Samarkan rahasia dan informasi finansial di luar cakupan |

**Batas penerapan.** Pemeriksa menerima akses berbasis penugasan pada objek terkait. Lampiran memerlukan validasi hak objek dan jenis dokumen sebelum URL sementara diterbitkan. Pemegang izin admin, pengelola integrasi atau pejabat pengganti tidak otomatis mendapat semua hak Finance. Penunjukan pejabat pengganti dibatasi ke verifikasi refund yang ditugaskan dan dicatat dalam audit.

## 4. Pengambilan keputusan di server

1. Validasi sesi aktif, peran aktif, MFA sesuai F16 dan izin tindakan. Untuk akses eksternal, validasi kunci, lingkup data dan operasi F09 secara terpisah. Kunci integrasi hanya dapat mengelola draf dan data induk sesuai kontrak serta membaca data yang diizinkan. Bot Discord hanya mengirim notifikasi.
2. Tentukan pemilik, penerima manfaat, pemeriksa dan penerima tugas dari data server. Periksa konflik berdasarkan ID orang lintas peran. Pergantian peran atau delegasi tidak membolehkan persetujuan pengeluaran sendiri. Jika tidak ada pemutus yang sah, tahan tugas dan tampilkan konflik kepada pengelola akses.
3. Bedakan tiga mekanisme. Formulir gabungan D4 dan F04 menyelesaikan tahap teknis saja. Persetujuan otomatis rutin F07 memerlukan seluruh syarat D5 dan pemeriksaan D18. Delegasi D14 memerlukan kewenangan aktif dan tidak memperluas batas pemberi. Catat alasan, identitas dan versi yang digunakan.
4. Validasi status dan versi terkini sebelum perubahan. Saat terjadi kenaikan harga atau perubahan penerima, hentikan pembayaran dan minta keputusan baru menurut matriks. Penurunan harga aktual mengikuti D8. Tugas yang sudah selesai tidak dapat dieksekusi ulang.
5. Saat masuk Siap Dibayarkan, periksa pagu bulan berjalan dan saldo rekening dalam transaksi yang mencegah pencadangan ganda. Pengajuan dan persetujuan saja tidak memotong pagu. Saat dana kurang, pertahankan keputusan sah dan periksa ulang setelah perubahan pagu atau pergantian bulan sesuai PRD bagian 2.4. Hanya pelaksana terkait yang dapat memulai pembayaran. Transfer internal dan CapEx tetap netral.
6. Simpan perubahan, pencatatan audit dan antrean notifikasi bersama. Gunakan ID kejadian yang sama saat mencoba ulang. Pembaruan status dikirim ke thread yang sesuai dan secara personal. Klik tautan selalu memeriksa ulang akses.

### Pengecualian Finance

| Transaksi | Eksekutor | Pemeriksaan tambahan |
|---|---|---|
| Pembayaran vendor, CapEx, pemindahan kas ke Sarpras | Finance pengaju boleh mengeksekusi | Tetap melalui keputusan yang sah dan bukti sesuai jenis |
| Reimburse pribadi dengan Finance lain | Finance lain | Persetujuan manual menurut nominal |
| Reimburse pribadi saat Finance tunggal | Pengaju boleh membayar sendiri setelah persetujuan manual | Pemutus memverifikasi bukti sebelum selesai |
| Refund sendiri | Pengaju boleh mengembalikan sendiri | Finance lain memverifikasi. Saat Finance tunggal, pejabat pengganti memverifikasi |

## 5. Skenario uji otorisasi

Uji pada menu, tautan langsung dan API. Untuk setiap penolakan, pastikan saldo, stok, keputusan dan antrean notifikasi tidak berubah.

| Kasus | Hasil yang diharapkan |
|---|---|
| Staf membuka pengajuan atau lampiran milik staf lain tanpa tugas | Akses ditolak, termasuk pratinjau pencarian |
| Kepsek memutuskan Rp1 juta lalu mencoba Rp1.000.001 | Pertama diizinkan, kedua hanya tembusan. Yayasan menerima tugas kedua |
| Kabid Sarpras mengajukan barang sendiri dan Finance mengajukan barang operasional | Hanya pengajuan pertama mendapat persetujuan teknis gabungan |
| Finance mengajukan CapEx barang lalu mencoba mengesahkan audit fisik dengan peran Finance | Tahap teknis otomatis. Audit ditolak untuk Finance, diterima dari pemeriksa fisik yang ditugaskan |
| Pengaju berganti peran menjadi pemutus atau memakai delegasi untuk pengajuan sendiri | Keputusan ditolak. Delegasi yang habis saat halaman terbuka juga ditolak |
| Persetujuan massal berisi tugas sah, tembusan dan tugas kedaluwarsa | Hanya tugas sah diproses, hasil diberikan per ID |
| Dana Desember kurang, tersedia Januari | Tidak ada reservasi Desember. Januari mencadangkan sekali saat siap bayar tanpa pengajuan ulang |
| Finance tunggal mencoba menandai sendiri bukti reimburse sebagai terverifikasi | Eksekusi pribadi diizinkan. Verifikasi sendiri ditolak. Pemutus dapat memverifikasi |
| Finance tunggal mengajukan refund tunai Januari, diverifikasi Februari | Pengganti sah memeriksa kuitansi. Pagu yang memenuhi D1 dipulihkan sekali pada Januari bila uang diterima Januari |
| Penerimaan parsial dikirim dua kali dengan ID kejadian sama | Pergerakan stok dan refund tidak terduplikasi |
| Administrator tanpa peran bisnis atau API key CRUD mencoba menyetujui transaksi | Ditolak meskipun dapat membuka menu administrasi atau membuat draf |
| Hak pengguna dicabut setelah pesan Discord diterima | Tautan tidak memberikan akses ke detail atau lampiran |

## 6. Rincian yang perlu dikonfirmasi sebelum produksi

- Siapa yang menunjuk pejabat pengganti verifikasi refund, pengelola kunci dan pembaca audit. Sampai ditetapkan, izin khusus memerlukan penugasan eksplisit.
- Batas ekspor laporan per peran dan kolom sensitif yang dapat dibuka.
- Format bukti serah terima stok penuh dan pekerjaan jasa tanpa surat jalan sesuai PRD bagian 6.2.
