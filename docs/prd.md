# PRD Website Anggaran Sekolah dan Yayasan

Draf 1.7 • 1 Januari 2027 • Satu sekolah di bawah Yayasan • Untuk validasi Kepala Sekolah, Finance, Kabid Sarpras dan Yayasan

**Batasan deployment** Gunakan Vercel Free (Hobby) untuk proyek ini. Evaluasi setiap pilihan teknologi, fitur dan konfigurasi terhadap batas paket gratis. Hindari ketergantungan pada fitur berbayar atau peningkatan paket otomatis.

Untuk rancangan antarmuka, lihat [sistem desain](./design-system.md) dan [wireframe](./wireframes.md).

Dokumen pendamping untuk implementasi mencakup [struktur menu dan matriks hak akses](./menu-dan-hak-akses.md), [arsitektur aplikasi](./architecture.md), [skema basis data](./database-schema.md), [ERD](./erd.md), [spesifikasi API](./api-specification.md) dan [OpenAPI eksternal](./openapi.yaml).

Aplikasi berjalan di Vercel dengan frontend React, TypeScript dan Vite, backend Hono, Supabase untuk data serta Cloudinary untuk PDF dan gambar. PWA mendukung notifikasi di ponsel dan PC. Bot Discord yang sudah ada mengirim pemberitahuan satu arah ke grup untuk pengajuan baru dan perubahan status. Pengaju juga menerima pembaruan status secara pribadi.

Acuan utama adalah [SOP-KEU-001/2026 versi 2.12, efektif Desember 2026](./SOP_Alur_Pengajuan_Keuangan_dan_Belanja_Modal_v2.12.docx%20-%20Google%20Dokumen.pdf). Nomor halaman merujuk ke PDF. Keputusan produk D1–D19 di bagian 6.2 dan teknologi T1–T15 di bagian 4.5 berlaku untuk website. Penyesuaian terhadap SOP meliputi tenggat, pemeriksaan teknis gabungan, penerimaan parsial serta refund tunai. Anggaran, Finance dan inventori Sarpras berada dalam satu aplikasi untuk satu sekolah. Sistem lain dapat mengakses data melalui API CRUD dengan API key. Konsolidasi lintas sekolah di luar cakupan saat ini.

## 1. Ringkasan eksekutif

Pengajuan melibatkan beberapa pemegang kewenangan. Kesalahan memilih jalur, bukti yang kurang dan pencatatan ganda berpotensi menunda pencairan atau mengubah sisa anggaran. Durasi aktual belum diukur.

Website menyatukan lima jenis pengajuan, menentukan petugas berikutnya dari jenis dan nilai transaksi, serta memperlihatkan bukti dan tindakan yang masih diperlukan. Pengguna dapat melacak pengajuan sampai pembukuan dan inventori selesai disinkronkan.

### Ukuran keberhasilan yang diusulkan

Bandingkan empat minggu awal dengan empat minggu sesudah uji coba pada kelompok transaksi sejenis. Pisahkan manual dan otomatis. Laporkan jumlah sampel, median dan persentil ke-90 (P90). Jika volume rendah, perpanjang pengamatan.

| Indikator | Definisi | Target uji coba |
|---|---|---|
| Waktu keputusan | Kirim pertama sampai keputusan final termasuk waktu revisi | Median turun 30% |
| Waktu pencairan | Persetujuan sampai pembayaran eksternal terkonfirmasi untuk transaksi yang dibayar | P90 turun 20% |
| Kelengkapan awal | Pengajuan tanpa pengembalian karena berkas kurang dibagi semua pengajuan yang diperiksa | ≥90% |
| Sinkronisasi | Konfirmasi lengkap sampai semua sistem terkait mengakui pencatatan | ≥99% dalam 5 menit |
| Integritas | Selisih anggaran yang tidak terjelaskan, jurnal ganda atau stok ganda saat rekonsiliasi | 0 kasus |

## 2. Pengalaman pengguna dan fungsi

### 2.1 Pengguna dan kewenangan (hlm. 2–5)

| Peran | Kebutuhan dan batas akses |
|---|---|
| Staf termasuk guru, mentor, PIC, admin sekolah dan Kabid Sarpras | Ajukan barang, dana, pemindahan ke Sarpras atau refund. Pantau dan konfirmasi penerimaan sendiri. |
| Finance | Hak pengajuan operasional dan refund sesuai matriks. Satu-satunya pengaju CapEx. Eksekusi transfer, verifikasi mutasi dan rekonsiliasi. |
| Kabid Sarpras | Periksa barang, alokasikan stok, tentukan target inventori, beli barang operasional dan audit fisik CapEx. |
| Kepala Sekolah (Kepsek) | Putuskan operasional sampai Rp1 juta, terima tembusan di atasnya, ajukan tambahan anggaran. |
| Yayasan | Putuskan operasional di atas Rp1 juta, seluruh CapEx dan tambahan anggaran. Pantau dan sesuaikan pagu. |
| PIC proyek | Konfirmasi audit fisik CapEx yang ditugaskan sesuai skenario 3. |

### 2.2 Aturan penentuan jalur (hlm. 4–5, 10–18)

Untuk operasional, nilai final Rp1–Rp1.000.000 diputuskan Kepsek. Mulai Rp1.000.001 langsung ke Yayasan dengan tembusan Kepsek. Tembusan tidak menahan proses. Untuk barang gunakan total pembelian setelah alokasi stok.

| Jenis | Pemeriksaan | Keputusan | Pelaksana dan dampak anggaran |
|---|---|---|---|
| Barang operasional | Sarpras | Sesuai nilai final jika membeli | Sarpras membayar vendor dari rekening Sarpras, mengurangi anggaran |
| Dana, uang muka, jasa, reimburse | Tanpa pemeriksaan teknis | Sesuai nilai final | Finance dari Sekolah ke eksternal, mengurangi anggaran |
| Pemindahan ke Sarpras | Tanpa pemeriksaan teknis | Sesuai nilai final | Finance dari Sekolah Utama ke Sarpras, netral |
| CapEx barang | Finance mengisi pemeriksaan teknis bersama pengajuan, otomatis disetujui secara teknis | Yayasan semua nilai, tembusan Kepsek opsional | Finance dari Yayasan atau Sekolah Utama ke eksternal, netral. Audit fisik oleh Sarpras/PIC |
| CapEx jasa | Tanpa pemeriksaan teknis | Yayasan semua nilai, tembusan Kepsek opsional | Finance dari Yayasan atau Sekolah Utama ke eksternal, netral |
| Refund | Verifikasi mutasi atau tanda terima kas sesuai F05 dan D19 | Tanpa jalur nominal | Masuk ke rekening atau kas sekolah. Pemulihan sesuai D1 dan bulan tanggal pengembalian D11 |
| Tambah anggaran | Tanpa pemeriksaan teknis | Yayasan secara manual | Tambah pagu periode berjalan, transfer kas bila perlu |

### 2.3 Cerita pengguna dan kriteria penerimaan

#### F01 — Formulir dan pelacakan (hlm. 19–21)

Sebagai pengaju, saya ingin melihat persyaratan sesuai transaksi agar dapat mengirim sekali dengan lengkap.

- Sistem mengisi nama, peran, tanggal dan ID unik `PJ-YYYYMM-XXX` atau `TB-YYYYMM-XXX` untuk tambahan anggaran. Refund mengacu ke ID asal.
- Formulir menampilkan tipe, kategori, sifat sekali atau berulang, dan isian sesuai F02–F06. Sistem menolak pengiriman dengan isian wajib kosong dan menunjukkan kolom yang perlu diperbaiki.
- Simpan draf otomatis dan tampilkan jalur keputusan serta estimasi dampak anggaran. Setelah kirim, tampilkan status, waktu masuk tahap, penanggung jawab, riwayat dan tindakan berikutnya. Revisi menyimpan versi lama dan alasan. Untuk prioritas mendesak, wajibkan alasan dan segera beri tahu petugas sesuai D15.

#### F02 — Barang operasional (hlm. 4, 10, 19–20)

Sebagai Kabid Sarpras, saya ingin memakai stok yang ada agar sekolah hanya membeli kekurangannya.

- Pengaju mengisi barang, jumlah, lokasi dan urgensi. Sarpras melihat stok penuh, parsial atau kosong. Stok penuh langsung diambil dari inventori tanpa pembayaran atau penambahan stok baru.
- Untuk kekurangan, tampilkan jumlah diminta, alokasi gudang dan jumlah beli. Sarpras dapat mengubah jumlah beli dengan alasan, melengkapi spesifikasi, vendor/tautan, harga satuan dan target gudang, ruang atau kategori. Total adalah jumlah seluruh subtotal pembelian.
- **D4** Jika Kabid Sarpras sendiri mengajukan barang operasional, gabungkan isian pengajuan dan pemeriksaan teknis dalam satu formulir. Saat dikirim, validasi peran dan seluruh data teknis yang relevan. Jika lengkap, simpan pengajuan dan persetujuan teknis otomatis dalam satu transaksi tanpa tugas pemeriksaan kedua. Catat identitas, waktu, versi data dan alasan otomatisasi.
- D4 berlaku untuk pengajuan sekali jalan maupun berulang tanpa memerlukan templat atau pengaturan F07. Jika perlu membeli, teruskan ke jalur keputusan keuangan sesuai nominal. Otomatisasi keuangan hanya berlaku jika F07 terpenuhi. Kewajiban bukti dan konfirmasi penerimaan tetap berlaku.
- Setelah disetujui, periksa pagu operasional dan saldo Sarpras secara terpisah. Bila pagu kurang, tunggu sesuai bagian 2.4. Bila saldo Sarpras kurang dan pagu tersedia, Finance mentransfer dari Sekolah Utama ke Sarpras dan melampirkan bukti. Transfer internal tetap netral. Saat pagu dan saldo cukup, sistem mencadangkan anggaran untuk pembayaran vendor dan mengirim tugas beli langsung ke Sarpras. Validasi kembali sebelum membeli.
- Sarpras membeli dan mengunggah nota. Setelah nota dan foto tersedia, pengaju memilih penerimaan lengkap atau parsial per item. Kunci setiap bukti penerimaan dan catat hanya kuantitas pembelian yang benar-benar diterima ke target inventori. Saat serah terima, catat stok keluar sesuai D12. Teruskan selisih parsial ke F05 dan F13. Tutup transaksi saat semua kuantitas, pembayaran dan refund telah direkonsiliasi. Tidak ada input ulang jurnal oleh Finance.

#### F03 — Dana, pembiayaan dan reimburse (hlm. 12, 20)

Sebagai pengaju, saya ingin memilih rekening dan melampirkan bukti agar Finance dapat membayar tanpa meminta data ulang.

- Masukkan kegiatan, rincian biaya, total, RAB/invoice/struk sesuai jenis dan rekening tersimpan atau manual. Tujuan hanya eksternal atau Sarpras. Teruskan langsung ke pemutus sesuai nominal.
- Finance mencatat transfer dan bukti. Pengaju mengonfirmasi dana masuk. Untuk uang muka, minta nota LPJ maksimal **H+2**. Jika ada sisa, tautkan F05 dan pantau sampai terverifikasi. Tanpa sisa dan setelah kewajiban lengkap, catat otomatis di Finance. Tidak ada penambahan stok.
- Batas klaim reimburse **H+5** sejak tanggal transaksi atau akhir kegiatan. Nota harus memuat tanggal, item dan nilai. Nota tulisan tangan tanpa stempel hanya untuk kebutuhan mikro darurat dengan persetujuan Kepsek. Persetujuan pengecualian tidak menggantikan jalur nominal.
- **D3** Hitung mulai hari setelah H. Hanya Senin–Jumat yang dihitung. Lewati Sabtu dan Minggu. Pengiriman pada tanggal jatuh tempo masih tepat waktu. Gunakan perhitungan yang sama untuk pengaju, pemeriksa, pengingat dan laporan. **Asumsi** H untuk LPJ adalah tanggal kegiatan selesai. Untuk reimburse terkait kegiatan gunakan tanggal akhir kegiatan, selain itu gunakan tanggal transaksi.

#### F04 — Belanja modal atau CapEx (hlm. 5, 14, 19)

Sebagai Finance, saya ingin membayar proyek sesuai sumber dana agar belanja modal terpisah dari anggaran operasional.

- Hanya Finance dapat mengajukan berdasarkan RAB proyek atau penawaran vendor. Untuk CapEx barang/material, gabungkan pengecekan stok, jumlah, vendor, harga, nilai dan target inventori/aset ke dalam formulir Finance. Setelah data valid, simpan pengajuan dan persetujuan teknis otomatis dalam satu transaksi dengan jejak audit seperti D4. Langsung teruskan ke Yayasan tanpa antrean teknis Sarpras. Jasa/termin langsung ke Yayasan tanpa pemeriksaan teknis.
- Blokir rekening Sarpras sebagai sumber maupun perantara. Finance membayar langsung ke eksternal dan menyertakan bukti. Tandai `CapEx-Exempt` termasuk saat memakai Sekolah Utama.
- Kabid Sarpras atau PIC proyek mengaudit material/progres dengan surat jalan dan foto sebelum konfirmasi fisik. Catat realisasi Finance otomatis. Inventori hanya menerima material/aset sesuai target. Untuk CapEx jasa murni (tanpa surat jalan), wajibkan lampiran Berita Acara Serah Terima (BAST) atau laporan progres beserta foto hasil pekerjaan yang dikonfirmasi oleh PIC proyek atau Kabid Sarpras.

#### F05 — Pengembalian dana (hlm. 16, 21)

Sebagai Finance, saya ingin mencocokkan refund ke transaksi asal agar hanya dana yang benar-benar kembali yang menambah anggaran.

- Tautkan ID asal, pengembali, nilai diterima, realisasi, sisa, nota dan tanggal pengembalian aktual. Untuk transfer/non-tunai, catat sumber, rekening sekolah tujuan, bukti dan mutasi masuk. Untuk tunai, catat penerima kas sekolah, nomor kuitansi unik dan tanda terima. Setoran kas tersebut ke bank adalah perpindahan internal netral.
- **D1 dan D11** Verifikator sesuai D19 mencocokkan mutasi atau kuitansi dengan beban asal. Pulihkan anggaran pada bulan dan tahun tanggal uang benar-benar dikembalikan, meskipun verifikasi dilakukan bulan berikutnya. Pembuatan formulir belum menambah pagu. Periode terkunci memakai jurnal penyesuaian D17 dengan referensi periode refund.
- Batasi pemulihan sebesar beban yang belum dipulihkan. Pengembalian transfer internal murni dan CapEx tetap netral terhadap pagu operasional. Catat semua pergerakan kas. Tolak penggunaan ulang bukti dan pengembalian kumulatif melebihi sisa. Tahan kasus ambigu untuk verifikasi.

#### F06 — Penambahan anggaran (hlm. 18–21)

Sebagai Kepsek, saya ingin menjelaskan kekurangan anggaran agar Yayasan dapat memutuskan dengan data terbaru.

- Hanya Kepsek dapat mengisi periode berjalan, nominal positif, urgensi, penyebab kekurangan dan peruntukan. Tolak alasan kosong termasuk spasi. Lampiran opsional. Simpan sisa saat dibuat dan tampilkan sisa terkini saat ditinjau.
- Yayasan wajib meninjau manual. Jika ditolak, sampaikan catatan ke Kepsek tanpa perubahan pagu. Jika disetujui, tambah nilai yang disetujui sekali dan beri tahu Kepsek. Finance dapat mentransfer dari Yayasan ke Sekolah untuk likuiditas dengan bukti tanpa menambah pagu lagi.

#### F07 — Pengajuan berulang dan kontrol (hlm. 5, 10, 14, 19–20)

Sebagai pemeriksa atau pemutus, saya ingin mengatur persetujuan otomatis untuk pengajuan berulang agar transaksi rutin tidak selalu menunggu.

- **D5** Simpan versi templat yang telah disetujui dan frekuensi mingguan/bulanan. Evaluasi setiap tahap yang diizinkan matriks secara terpisah. Akun petugas harus masih berwenang dan mengaktifkan persetujuan otomatis untuk tahap tersebut.
- Semua syarat berikut harus terpenuhi sekaligus. Templat telah disetujui dan tidak berubah, nominal sama, rekening serta penerima tetap, target inventori tetap dan valid bila diperlukan, pagu cukup untuk beban operasional dan tidak ada indikasi pemecahan transaksi.
- Jika satu syarat gagal, arahkan tahap terkait ke petugas manual dengan alasan dan rincian perbedaan. Perubahan nominal yang diajukan atau tujuan pembayaran memerlukan keputusan baru. Harga aktual lebih rendah ditangani sebagai realisasi D8. Pengecualian teknis D4 dan F04 tetap berlaku. Transaksi pribadi Finance selalu memerlukan persetujuan manual bila melalui jalur nominal (D19).
- Larang pemecahan transaksi untuk menghindari ambang persetujuan. Kelompokkan pengajuan berdasarkan kegiatan, kebutuhan atau vendor dalam jendela tujuh hari sesuai D18. Tampilkan transaksi terkait untuk ditinjau. Kesamaan vendor saja belum membuktikan pelanggaran.
- Catat akun, versi templat, waktu, hasil pemeriksaan syarat dan alasan keputusan. Otomatisasi ini tidak berlaku untuk verifikasi refund, tambahan anggaran, bukti transfer atau konfirmasi penerimaan.

#### F08 — Rekonsiliasi bulanan (hlm. 16, 21–22)

Sebagai Yayasan, saya ingin melihat asal sisa pagu dan menelusuri transaksi pembentuknya agar dapat menyesuaikan anggaran.

- Awal bulan, bawa seluruh sisa sebelumnya dan tambahkan Rp10.000.000 secara otomatis sebagai nilai bawaan. Beri tahu Yayasan tentang rinciannya. Catat penyesuaian manual pagu atau top-up oleh Yayasan beserta nilai sebelum dan sesudah.
- Laporan bulanan mengikuti Lampiran D dengan tautan ke ID tambahan, mutasi refund, pemindahan internal, CapEx Sekolah Utama dan pengeluaran eksternal operasional. Tampilkan transaksi belum selesai secara terpisah.

### 2.4 Periode pembebanan dan perhitungan anggaran

**D2, D7 dan D10** Anggaran operasional mulai terpakai saat transaksi masuk tahap **Siap Dibayarkan** atau siap dibeli oleh Sarpras. Tanggal pengajuan dan tanggal persetujuan hanya menjadi riwayat proses. Keduanya tidak menetapkan periode beban dan tidak mengurangi pagu. Simpan waktu pengajuan, persetujuan, pencadangan dan pembayaran aktual secara terpisah. Gunakan kalender WIB sesuai T8.

| Tahap | Perlakuan anggaran |
|---|---|
| Draf, dikirim, revisi atau persetujuan | Belum ada cadangan atau realisasi. Pengecekan pagu untuk persetujuan otomatis F07 tetap berlaku. |
| Menunggu anggaran | Jika pagu tidak cukup, simpan pengajuan dan keputusan yang masih sah. Tanpa cadangan parsial, pembayaran atau penetapan periode beban. |
| Siap Dibayarkan | Setelah keputusan sah dan dana siap, periksa kembali nominal, rekening, saldo serta pagu bulan berjalan. Cadangkan nilai penuh secara atomik. Anggaran tersedia langsung berkurang. |
| Pembayaran berhasil | Konversi cadangan menjadi realisasi satu kali sesuai tanggal pembayaran aktual. Lepaskan selisih harga yang lebih rendah. Konfirmasi penerimaan dan pembukuan tidak memotong pagu lagi. |
| Dibatalkan atau pembayaran dipastikan gagal | Lepaskan cadangan. Periksa ulang sebelum mencoba pembayaran baru. Jika hasil transfer belum pasti, tahan transaksi untuk rekonsiliasi agar tidak dibayar dua kali. |

`Sisa buku = saldo bawaan + top-up efektif + penyesuaian pagu bersih + tambahan disetujui + refund pemulih pagu sesuai D1 dan D11 − pengeluaran operasional bruto ke eksternal yang dibayar pada periode tersebut`.

`Anggaran tersedia = sisa buku − cadangan aktif`.

**Pergantian bulan** Setelah rollover, top-up, atau penambahan anggaran, periksa ulang pengajuan berstatus Menunggu anggaran. Gunakan pagu periode berjalan. Pertahankan ID serta persetujuan yang masih berlaku jika data tidak berubah. Beri tahu pelaksana saat siap dibayar. Jika dana tetap kurang, pertahankan status menunggu. Sistem tidak melakukan transfer otomatis.

**Asumsi untuk transaksi yang sudah siap tetapi belum dibayar saat tutup bulan** Jika pembayaran belum dimulai, lepaskan cadangan lama dan validasi ulang terhadap pagu bulan baru sebelum membayar. Untuk transfer yang sudah dimulai tetapi belum terkonfirmasi, pertahankan dana sebagai cadangan sampai rekonsiliasi memastikan tanggal dan hasil pembayaran. Catat penyesuaian periode terkunci melalui D17. Refund tetap mengikuti bulan pengembalian aktual sesuai D11. Transfer internal dan CapEx tetap netral.

Contoh uji dalam juta rupiah, sisa 2 ditambah top-up 10, tambahan 1 dan refund 0,2 lalu dikurangi pengeluaran bruto 3 menghasilkan **10,2**. Transfer internal 1 dan CapEx 5 tidak mengubah hasil.

Alur tugas yang diusulkan untuk pembelian dan pembayaran memakai tahap yang relevan saja.

```mermaid
flowchart TD
    A[Draf dikirim] --> B{Barang atau material?}
    B -->|Ya| S{Barang operasional oleh Kabid Sarpras atau CapEx barang oleh Finance?}
    S -->|Ya| T[Validasi formulir gabungan dan setujui teknis otomatis]
    S -->|Tidak| U[Pemeriksaan Sarpras atau otomatis sesuai F07]
    T --> C{Hasil alokasi stok}
    U --> C
    C -->|Stok penuh operasional| D[Serah terima stok]
    C -->|Perlu beli| E[Putusan sesuai matriks]
    B -->|Tidak| E
    E -->|Tolak| F[Ditolak dengan catatan]
    E -->|Disetujui| R{Periksa jenis dan pagu saat siap bayar}
    R -->|Pagu kurang| M[Menunggu anggaran]
    M -->|Pagu diperbarui atau bulan berganti| R
    R -->|Operasional dan dana tersedia| V[Cadangkan pagu bulan berjalan]
    R -->|CapEx atau transfer internal| G[Eksekusi sesuai jenis dan saldo]
    V --> G
    G --> H[Konfirmasi dan bukti sesuai jenis]
    H -->|Parsial| P[Catat jumlah diterima dan langsung buat refund selisih]
    P --> Q{Penyelesaian sisa}
    Q -->|Barang susulan| H
    Q -->|Uang dikembalikan| I[Verifikasi refund]
    H -->|Ada sisa dana| I
    I --> J[Rekonsiliasi dan sinkronisasi]
    H -->|Lengkap tanpa sisa| J
    J -->|Semua berhasil| K[Selesai]
    J -->|Sebagian gagal| L[Ulangi bagian gagal]
    L --> J
```

### 2.5 Integrasi sistem lain (F09, D6)

Sebagai pengelola integrasi, saya ingin menerbitkan dan mengelola API key per sistem agar sistem lain dapat membuat, membaca, mengubah dan menghapus data sesuai izin melalui endpoint aplikasi.

- Sediakan halaman manajemen API key dan dokumentasi endpoint CRUD. Pengelola dapat membatasi akses setiap sistem menurut modul dan operasi, meninjau penggunaan, mengganti kunci dan mencabut akses.
- Operasi API mengikuti aturan yang sama dengan antarmuka website. Sistem eksternal tidak perlu mengakses basis data secara langsung. Aplikasi tetap berfungsi tanpa koneksi ke sistem eksternal.

### 2.6 PWA dan notifikasi

#### F10 — Aplikasi di ponsel dan PC

Sebagai pengguna, saya ingin memasang aplikasi dan membuka tugas dari notifikasi perangkat agar dapat segera menindaklanjuti pengajuan.

- Sediakan pengalaman responsif, manifest dengan ikon, mode `standalone`, HTTPS, service worker dan petunjuk pemasangan sesuai dukungan perangkat. Aplikasi tetap dapat digunakan melalui browser tanpa instalasi.
- Simpan hanya aset statis publik dan halaman luring dalam cache PWA. Ketika luring, tampilkan status koneksi dan nonaktifkan pengiriman, keputusan serta pembayaran. Saat kembali daring, muat ulang status sebelum tindakan. Jangan menyimpan lampiran, data keuangan atau respons API privat dalam cache service worker.
- Sediakan tombol **Aktifkan notifikasi** dan **Nonaktifkan notifikasi** per perangkat. Minta izin setelah tindakan pengguna. Pada iPhone dan iPad yang mendukung Web Push, arahkan pengguna menambahkan aplikasi ke Layar Utama dan membukanya dari sana sebelum meminta izin.

#### F11 — Pusat notifikasi, Web Push dan Discord

Sebagai petugas, saya ingin mengetahui tugas yang perlu ditangani tanpa membuka dashboard secara berkala.

- Pusat notifikasi menyimpan riwayat, jumlah belum dibaca, status baca dan tautan tugas per pengguna. Web Push dapat memberi tahu pengguna saat tab aplikasi ditutup pada perangkat yang mendukung dan mengizinkannya. Jika izin ditolak, pusat notifikasi tetap berfungsi.
- **Satu pesan utama dan satu thread per pengajuan.** Saat pengiriman pertama berhasil, bot membuat satu pengumuman di grup Discord dan membuka thread pada pesan itu. Semua perubahan status, termasuk revisi dan pengajuan ulang, masuk ke thread yang sama secara berurutan. Draf dan perubahan tanpa pergantian status tidak memicu pesan grup.
- **Pemberitahuan personal tetap aktif.** Setiap perubahan status juga dikirim ke pengaju melalui pusat notifikasi, Web Push pada perangkat yang diizinkan dan DM bot Discord ke akun tertaut. Tugas dan tembusan petugas dikirim terpisah secara pribadi.
- Bot Discord yang sudah ada hanya mengirim pemberitahuan satu arah. Tidak ada perintah, pembacaan balasan, persetujuan, penolakan, perubahan data atau akses CRUD melalui bot. Semua tindakan dilakukan di aplikasi setelah pemeriksaan sesi, izin dan status terkini.
- Pesan Discord dan layar kunci hanya menampilkan jenis kejadian, referensi seperlunya dan tautan aplikasi. Jangan sertakan nominal, rekening, identitas pribadi, catatan bebas, lampiran atau tautan langsung Cloudinary.

| Kejadian | Penerima aplikasi dan Web Push bila aktif | Tujuan Discord |
|---|---|---|
| Pengajuan baru pertama kali dikirim | Petugas awal sesuai matriks menerima tugas jika diperlukan | Satu pesan utama di grup dan DM petugas bila ada tugas |
| Perubahan status, termasuk perlu revisi, diajukan ulang, disetujui, ditolak, dicairkan, menunggu konfirmasi atau selesai | Pengaju | Thread pengajuan di grup dan DM pengaju |
| Tugas pemeriksaan, keputusan atau tembusan | Petugas atau penerima tembusan yang berwenang. Lewati tugas otomatis D4/D5 | DM masing-masing penerima |
| Dana Sarpras kurang atau refund perlu diverifikasi | Petugas Finance yang ditugaskan | DM petugas |
| LPJ mendekati tenggat atau terlambat | Pengaju, serta petugas Finance jika terlambat | DM terpisah |
| Pembaruan pagu atau kegagalan sinkronisasi | Yayasan atau petugas penanganan sesuai kejadian | DM penerima terkait |

Jadwalkan pengingat mengikuti D3 dan zona waktu sekolah. Batalkan pengingat untuk tugas yang selesai atau berpindah petugas. Tembusan tidak menjadi tugas persetujuan.

### 2.7 Pengelolaan satu sekolah

#### F12 — Anggaran dan tutup buku

- Finance mengelola master kategori pengeluaran, pagu utama sekolah, alokasi opsional per divisi, RAB kegiatan dan perbandingan rencana dengan realisasi. Alokasi divisi dan kegiatan merinci pagu sekolah. Satu pengeluaran yang memiliki kedua label tetap dihitung satu kali.
- Dashboard menampilkan pagu, realisasi, cadangan, anggaran tersedia, persentase penggunaan dan peringatan pada ambang yang dapat diatur. Tampilkan histori bulanan dan tahunan hingga bukti sumber, termasuk penyesuaian Yayasan.
- Finance merekonsiliasi kas, bank, LPJ, refund, cadangan dan selisih sebelum mengunci periode. Simpan daftar transaksi terbuka dan saldo penutup. Transaksi terlambat masuk melalui jurnal penyesuaian yang menunjuk periode asal dan menghitung ulang dampak saldo bawaan. Pertahankan laporan penutupan asli dan tampilkan penyesuaian secara terpisah.

#### F13 — Penerimaan, inventori dan aset

- Sarpras mengelola master barang, kategori, satuan, barang habis pakai dan aset tetap, beberapa gudang/ruang, kondisi, penanggung jawab, batas minimum stok dan peringatan stok menipis. Catat stok masuk, keluar, mutasi antarlokasi, hasil stock opname dan alasan koreksi. Tambahkan QR code inventori pada tahap lanjutan.
- Alokasi gudang mengunci jumlah tersedia. Saat serah terima, catat otomatis stok keluar dan lepaskan alokasi terkait. Untuk barang baru, catat penerimaan aktual lebih dahulu. Jika langsung diserahkan, tautkan pergerakan masuk dan keluar. Aset tetap tetap terdaftar pada lokasi dan penanggung jawab baru. Cegah stok negatif dan pencatatan ganda dengan ID bukti per item.
- **D11** Saat penerimaan parsial, simpan bukti, jumlah diterima per item, sisa, nilai dan status **Menunggu sisa barang**. Langsung buat pengembalian dana tertaut untuk selisih yang sudah dibayar. Hitung dari pembayaran teralokasi dikurangi nilai kumulatif yang diterima dan dana yang sudah dikembalikan. Perbarui sisa refund yang masih tertunda setiap kali ada penerimaan berikutnya. Selisih yang belum pernah dibayar hanya menyesuaikan kewajiban atau cadangan.
- Jika barang susulan tiba sebelum pengembalian, kurangi nilai refund tertunda sesuai barang yang diterima dan tutup dengan alasan saat selisih nol. Jika dana sudah dikembalikan, tandai jumlah terkait sebagai diselesaikan dengan refund. Jangan menerima barang susulan untuk jumlah yang sama tanpa koreksi D17. Selesaikan transaksi hanya setelah semua unit dan dana cocok. Refund tunai maupun non-tunai mengikuti F05.

#### F14 — Rekening, kas dan rekonsiliasi

- Finance menetapkan saldo awal per rekening dan kas sekolah. Hitung saldo internal otomatis dari saldo awal ditambah penerimaan dikurangi pengeluaran serta penyesuaian bertanda. Catat dua sisi transfer internal dalam satu transaksi. Bedakan saldo buku, saldo aktual bank terakhir beserta tanggalnya, dan pagu.
- Impor mutasi CSV atau Excel dengan pratinjau, validasi tanggal, rekening, debit, kredit dan referensi. Deteksi impor berulang. Cocokkan dengan transaksi internal dan tampilkan selisih untuk ditinjau. Mutasi yang sudah cocok tidak membentuk transaksi baru. Penyesuaian manual membutuhkan alasan, bukti, pelaku dan nilai sebelum/sesudah.
- Gunakan saldo internal terkini dikurangi alokasi aktif untuk pengecekan Sarpras. Sediakan rekonsiliasi terhadap mutasi bank. Integrasi langsung dengan bank belum termasuk cakupan.

#### F15 — Eksekusi oleh Finance dan kontrol transaksi pribadi

| Kondisi | Jalur wajib |
|---|---|
| Finance mengajukan barang operasional | Sarpras memeriksa dan membeli sesuai F02. Hak Finance tidak memicu D4 |
| Finance membayar vendor, CapEx atau memindahkan kas ke Sarpras | Pengaju Finance boleh mengeksekusi setelah keputusan sah. Untuk barang modal gunakan formulir gabungan F04 |
| Reimburse pribadi atau pembayaran ke rekening pengaju Finance | Persetujuan manual sesuai nominal. Finance lain mengeksekusi jika tersedia. Jika tidak ada Finance lain, pengaju boleh mengeksekusi sendiri dan approver memverifikasi bukti transfer sebelum selesai |
| Finance mengembalikan dana sendiri | Pengaju boleh melakukan transfer atau menyerahkan uang tunai sendiri termasuk saat menjadi satu-satunya Finance. Finance lain memverifikasi bila ada. Jika tidak ada (Finance tunggal), Kepsek atau Yayasan sebagai pejabat pengganti memverifikasi mutasi atau kuitansi sesuai F05 |

- Identifikasi transaksi pribadi dari penerima manfaat dan kepemilikan rekening. Nonaktifkan persetujuan otomatis transaksi pribadi Finance termasuk yang berulang. Eksekusi pribadi tidak memberikan hak menyetujui pengeluaran sendiri. Catat kondisi Finance tunggal, pelaksana, pemeriksa dan bukti berdasarkan identitas pengguna meskipun peran berganti.
- Setelah persetujuan dan pengecekan dana, masukkan ke **Siap Dibayarkan** milik pelaksana tanpa konfirmasi tugas tambahan. Tampilkan **Eksekusi Pembayaran** dengan nominal dan rekening terkunci. Rekam bukti pembayaran. Perubahan instruksi pembayaran memerlukan persetujuan baru. Harga beli aktual lebih rendah mengikuti D8 tanpa mengubah nilai persetujuan asli. Pembukuan berjalan otomatis setelah kewajiban terpenuhi.

#### F16 — Akses, delegasi dan identitas

- Pengguna baru dapat mendaftar mandiri (*self-register*) melalui email dan kata sandi atau Google SSO (Gmail) dengan status menunggu persetujuan (`pending`). Administrator meninjau, menyetujui atau menolak pendaftaran, serta menetapkan satu atau beberapa peran dan izin akun. Akun yang belum disetujui tidak dapat mengakses fitur operasional sekolah. Setelah diaktifkan, satu akun dapat masuk melalui Google atau username/email dan kata sandi.
- Tautkan identitas Google terverifikasi ke ID pengguna yang sama dengan autentikasi ulang. Pengguna yang memulai dari Google dapat menetapkan username unik dan kata sandi melalui sesi terverifikasi. Cegah pengambilalihan dengan melarang penggabungan hanya berdasarkan teks email. Pencarian username untuk login berlangsung di server tanpa mengungkap email. Penautan tidak memberi peran tambahan.
- Wajibkan MFA untuk Finance, Kepsek, Yayasan dan administrator, termasuk melalui SSO. Catat peran aktif, identitas asli dan izin yang dipakai per tindakan. Pindah peran tidak boleh melewati pembatasan persetujuan sendiri.
- Delegasi saat cuti memuat pemberi, penerima berwenang, jenis tugas, batas kewenangan, alasan, tanggal mulai/akhir dan pencabutan. Validasi saat keputusan dibuat. Catat kedua identitas, alihkan notifikasi tugas dan akhiri akses otomatis ketika periode selesai.

#### F17 — Percepatan alur pengajuan

| Fitur | Kriteria penerimaan |
|---|---|
| Persetujuan cepat dan massal | Tampilkan ringkasan, bukti, penerima, nilai dan sisa pagu dari daftar tugas. Validasi setiap item pada server termasuk kewenangan, status, konflik, kelengkapan dan sisa pagu terbaru. Tampilkan hasil berhasil/gagal per ID. Persetujuan yang wajib ditinjau individual tetap dibuka satu per satu |
| Duplikasi, templat favorit dan simpan otomatis | Salin rincian yang dapat digunakan ulang ke draf baru tanpa keputusan, bukti lama, status atau referensi pembayaran. Tandai templat favorit dan simpan draf otomatis saat daring dengan indikator waktu simpan |
| Kamera dan lampiran | Ambil foto nota langsung dari kamera ponsel atau pilih berkas. Tampilkan pratinjau, validasi dan opsi unggah ulang |
| Timeline dan hitung mundur | Tampilkan pelaku, waktu, status, alasan, penanggung jawab dan sisa waktu LPJ/reimburse sesuai D3 |
| Pencarian dan ekspor | Cari pengajuan, barang, vendor dan transaksi. Ekspor hasil berfilter ke Excel atau PDF sesuai izin, catat aktivitas ekspor |
| Dashboard per peran dan pengingat | Pisahkan tugas aktif dari tembusan, tampilkan urgensi, tenggat dan lama menunggu. Ingatkan approver selama tugas masih aktif. Gunakan F11 untuk perubahan petugas dan eskalasi |

### 2.8 Di luar cakupan awal

Penyusunan RKAS tahunan, penggajian, tender vendor, transfer bank otomatis, konsolidasi beberapa sekolah dan konektor khusus lain di luar integrasi yang disebutkan.

## 3. Kebutuhan AI

Tidak diperlukan. Keputusan mengikuti aturan eksplisit yang dapat diuji dan diaudit.

## 4. Spesifikasi teknis

| Komponen | Pilihan dan tanggung jawab |
|---|---|
| Frontend | React + TypeScript + Vite untuk aplikasi internal satu halaman. Formulir dinamis dan daftar tugas berbagi komponen dan tipe data dengan API Hono. React Router menangani tautan langsung dan TanStack Query mengelola pembaruan data saat daring. |
| Deployment | Vercel menyajikan aset statis dan menjalankan Hono melalui Vercel Functions pada domain yang sama. Arahkan `/api/*` ke Hono. Kecualikan API, manifest, service worker dan berkas statis dari pengalihan navigasi ke aplikasi React. |
| Backend | Hono + TypeScript pada Bun dengan kompatibilitas Node.js menangani validasi, hak akses, alur pengajuan, API CRUD F09 dan pengiriman notifikasi. |
| Data dan autentikasi | Supabase PostgreSQL dan Supabase Auth. Hono memvalidasi sesi pengguna dan hak peran. Gunakan Row Level Security pada tabel yang terekspos. Batasi perubahan data keuangan melalui operasi bisnis terotorisasi dan transaksi basis data. |
| Lampiran | Cloudinary menyimpan PDF serta gambar. Supabase menyimpan referensi aset, tipe, ukuran, pemilik dan ID pengajuan. |
| Notifikasi | Pusat notifikasi di Supabase, Web Push dengan VAPID dan pengiriman pesan melalui bot Discord yang sudah ada. |

- **Komponen** Website responsif mengirim tindakan ke layanan aplikasi. Layanan memvalidasi peran, versi, nominal dan status dalam transaksi basis data. Antrean mengirim tugas, notifikasi dan sinkronisasi setelah perubahan tersimpan.
- **Data** Simpan pengguna dan peran, pengajuan beserta versi dan item, rekening dan subtipe, lampiran, templat, keputusan, alokasi, transfer, konfirmasi, refund, pergerakan anggaran per periode, target stok, status sinkronisasi dan log audit. Gunakan rupiah bulat serta ID unik per kejadian keuangan.
- **D6** Satu aplikasi modular mengelola identitas dan peran, pengajuan, anggaran, Finance, inventori Sarpras, notifikasi, audit dan akses API. Finance mengelola saldo, mutasi dan jurnal. Inventori mengelola stok, lokasi dan pergerakan barang. Modul saling menggunakan ID transaksi yang sama. Sinkronisasi internal tidak memerlukan API key eksternal. Jika saldo gagal dibaca, periksa ulang tanpa mengasumsikan saldo nol atau cukup. Biaya dan tenggat rilis belum ditentukan.
- **Konsistensi** Cegah dua alokasi memakai saldo yang sama. Simpan tugas sinkronisasi bersamaan dengan konfirmasi. Gunakan kunci unik per transaksi, kejadian dan tujuan. Saat satu tujuan gagal, pertahankan kunci transaksi, ulangi hanya tujuan gagal, tampilkan galat untuk rekonsiliasi. Proses pergantian bulan aman dijalankan ulang.
- **Keamanan** Periksa izin dan kepemilikan di server untuk setiap aksi dan unduhan. Samarkan rekening di daftar, lindungi lampiran dengan akses terbatas dan enkripsi, serta catat pelaku, waktu, versi, alasan dan perubahan termasuk input rekening manual Finance. Batasi akses log dan larang pengubahan riwayat dari aplikasi. Tetapkan retensi dan uji pemulihan sebelum produksi.
- **Kinerja** Usulan uji daftar tugas dan detail dengan 10.000 pengajuan dan 30 pengguna serentak, P95 maksimal 2 detik tanpa waktu unggah. Notifikasi gagal tidak membatalkan keputusan yang tersimpan.

### 4.1 Kontrak API CRUD yang diusulkan (F09)

Gunakan HTTPS dan JSON dengan jalur `/api/v1/{resource}`. Sediakan dokumentasi OpenAPI berisi skema, kolom wajib, izin, contoh permintaan dan respons, filter, paginasi serta kesalahan.

| Operasi | Endpoint | Hasil |
|---|---|---|
| Buat | `POST /api/v1/{resource}` | `201` dan ID baru. Gunakan `Idempotency-Key` untuk mencegah duplikasi saat permintaan diulang. |
| Baca | `GET /api/v1/{resource}` atau `GET /api/v1/{resource}/{id}` | `200` untuk daftar atau detail sesuai lingkup akses |
| Ubah | `PATCH /api/v1/{resource}/{id}` | `200` setelah validasi kolom, versi dan status |
| Hapus | `DELETE /api/v1/{resource}/{id}` | `204` untuk penghapusan logis data yang boleh dihapus |

- Sediakan CRUD untuk `pengajuan`, `refund`, `tambahan-anggaran`, `rekening`, `barang` dan `lokasi`. Pengajuan transaksi hanya dapat diubah atau dihapus sebagai draf. Arsipkan data induk dengan tetap menjaga referensi historis.
- Sediakan pembacaan `anggaran`, `saldo`, `jurnal` dan `stok`. Perubahan nilai berasal dari transaksi sah yang tercatat. Cegah penulisan langsung atas total, status persetujuan, identitas petugas dan riwayat audit. API key sendiri tidak memberi kewenangan Kabid Sarpras pada D4.
- Kembalikan `401` untuk kunci tidak sah, `403` untuk izin tidak cukup, `409` untuk konflik versi atau status, `422` untuk data tidak valid dan `429` jika kuota terlampaui. Sertakan ID permintaan untuk penelusuran.

### 4.2 Manajemen API key yang diusulkan

- Hanya pengelola berizin dapat membuat kunci per sistem, memberi nama, memilih lingkup data dan operasi, menetapkan kedaluwarsa, mengubah izin, merotasi serta mencabut kunci. Terapkan izin minimum dan batas permintaan per kunci.
- Tampilkan rahasia lengkap hanya saat diterbitkan. Simpan hash kunci, tampilkan hanya identitas atau awalan kunci pada daftar, dan terima kunci lewat header `Authorization: Bearer <api_key>`. Jangan mencatat rahasia di URL atau log.
- Tampilkan status, tanggal kedaluwarsa dan waktu pemakaian terakhir. Saat rotasi, terbitkan pengganti dan nonaktifkan kunci lama saat peralihan selesai. Tolak kunci yang dicabut atau kedaluwarsa pada permintaan berikutnya.
- Audit perubahan izin dan akses API dengan ID kunci, ID permintaan, waktu, operasi, objek dan hasil. Gunakan validasi per objek dan per kolom yang sama dengan website.

### 4.3 Lampiran dan konfigurasi deployment

- Hono memeriksa izin lalu menandatangani parameter unggah langsung ke Cloudinary. Gunakan akses `authenticated` untuk PDF dan gambar. Verifikasi hasil unggah, jenis, ukuran dan keterkaitan aset sebelum menerima bukti. Periksa izin unduhan setiap kali menerbitkan tautan sementara. Uji pengaturan pengiriman PDF di akun Cloudinary sebelum rilis.
- Pisahkan konfigurasi pengembangan, preview dan produksi. Simpan kunci privat VAPID, rahasia Cloudinary, kredensial Supabase berhak tinggi, token bot dan rahasia penjadwal hanya di sisi server. Jangan sertakan dalam variabel frontend atau log. Lingkungan preview tidak mengirim notifikasi ke penerima produksi.

### 4.4 Pengiriman notifikasi

1. Simpan perubahan bisnis, notifikasi pengguna dan antrean pengiriman dalam satu transaksi PostgreSQL. Bedakan kejadian, tujuan dan kanal dengan kunci unik. Kegagalan pengiriman tidak membatalkan transaksi.
2. Gunakan Supabase Cron untuk memanggil endpoint internal Hono terautentikasi secara berkala. Proses antrean dalam kelompok terbatas, periksa kembali penerima dan status tugas, lalu catat hasil per kanal. Ulangi kegagalan sementara dengan jeda bertahap dan hormati batas laju penyedia.
3. Simpan langganan Web Push per pengguna dan perangkat dengan akses terbatas. Cabut kaitan saat keluar atau berganti akun dan bersihkan langganan kedaluwarsa. Service worker menampilkan pemberitahuan dan membuka halaman terkait setelah diklik.
4. Gunakan bot yang sudah ada melalui Discord REST API dari server. Simpan ID kanal, pesan utama dan thread per pengajuan. Pastikan bot berizin mengirim pesan, membuat thread dan menulis di dalamnya. Kirim pembaruan ke thread sesuai urutan kejadian. Jika pembuatan thread gagal, simpan antrean dan lanjutkan dari pesan utama yang ada. Gunakan kunci unik ID kejadian, kanal dan tujuan. Ulangi hanya tujuan gagal. Nonaktifkan penyebutan massal dan pratinjau tautan.
5. Pengguna menautkan identitas Discord melalui Discord OAuth dari sesi aplikasi untuk verifikasi tujuan DM. Login aplikasi tetap melalui Supabase Auth. Izinkan pemutusan tautan. Jika akun belum tertaut, DM diblokir atau gagal, pertahankan pusat notifikasi dan Web Push sesuai izin. Ringkasan thread tetap berjalan sendiri tanpa isi DM. Bot hanya mengirim notifikasi satu arah.

Rujukan implementasi meliputi [Hono di Vercel](https://hono.dev/docs/getting-started/vercel), [Supabase Cron](https://supabase.com/docs/guides/cron), [kontrol akses Cloudinary](https://cloudinary.com/documentation/control_access_to_media), [Web Push di iOS dan iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) dan [pesan Discord](https://docs.discord.com/developers/resources/message#create-message).

### 4.5 Keputusan teknologi T1–T15

| ID | Pilihan | Penerapan |
|---|---|---|
| T1 | Hono + Bun | TypeScript di Vercel Functions. Gunakan Bun sebagai runtime dan pengelola paket. Pertahankan kompatibilitas Node.js. Uji kedua runtime di preview termasuk koneksi database, unggahan dan Web Push sebelum produksi |
| T2 | Drizzle ORM | Skema, migrasi dan transaksi PostgreSQL Supabase. Lindungi operasi saldo dan stok dari perubahan bersamaan |
| T3 | Supabase Auth | Google OAuth untuk SSO Gmail, tertaut dengan login username/email dan kata sandi sesuai F16 |
| T4 | Registrasi mandiri dengan persetujuan admin | Pendaftaran melalui email/kata sandi atau Google SSO berstatus `pending` hingga disetujui administrator dan diberi peran aktif. Akun `pending`/ditolak tidak membuka akses sekolah |
| T5 | RBAC | Permission per fitur dan aksi, beberapa peran per akun, validasi di server dan audit |
| T6 | Tailwind CSS + shadcn/ui | Komponen responsif React + Vite. Gunakan React Hook Form dan Zod untuk formulir serta validasi |
| T7 | Supabase Realtime | Perbarui tugas, status dan notifikasi sesuai akses. Muat ulang data resmi saat koneksi pulih |
| T8 | Asia/Jakarta (WIB) | Zona waktu sekolah untuk tenggat, periode, pengingat dan laporan. Simpan waktu kejadian dalam UTC dan tanggal bisnis sesuai kalender sekolah |
| T9 | Maksimal 10 MB per berkas | Validasi di perangkat, saat unggah dan sebelum lampiran ditautkan |
| T10 | PDF, JPG, JPEG, PNG, WebP | Validasi format dan isi lampiran keuangan. CSV dan Excel hanya melalui alur impor mutasi F14 |
| T11 | Backup harian | Cadangkan basis data dan aset Cloudinary beserta pemetaannya. Uji pemulihan terisolasi dan cocokkan jurnal, saldo, stok serta lampiran |
| T12 | Development, staging/preview, production | Pisahkan data, rahasia, callback OAuth dan tujuan notifikasi |
| T13 | REST API + OpenAPI | Versi `/api/v1` dan dokumentasi izin serta kontrak sesuai F09 |
| T14 | MFA | Wajib untuk Finance, Kepsek, Yayasan dan administrator pada semua metode login |
| T15 | Unit, integration dan end-to-end test | Uji perhitungan, transaksi lintas modul, hak akses serta alur pengguna di ponsel dan PC |

Gunakan Vite PWA dengan Workbox untuk F10. Periksa dukungan runtime Bun pada [Vercel](https://vercel.com/docs/functions/runtimes/bun) dan hasil uji kompatibilitas sebelum rilis. Biaya, tenggat rilis serta retensi backup perlu ditetapkan terpisah.

## 5. Risiko dan rencana rilis

[Roadmap implementasi](./implementation-roadmap.md) merinci urutan pengerjaan, dependensi, bukti pengujian dan persiapan operasional setiap tahap.

| Tahap | Hasil | Syarat lanjut |
|---|---|---|
| Persiapan | Petakan D1–D19 dan T1–T15 ke pengujian. Validasi acuan tanggal, izin, akses PDF, undangan, kanal dan thread bot. Ukur waktu awal | Aturan akuntansi disepakati dan contoh transaksi cocok dengan Finance |
| MVP terbatas | F01–F17 untuk satu sekolah termasuk refund parsial, kontrol Finance, modul pengelolaan, API, PWA, Web Push dan Discord satu arah | Uji penerimaan, izin, notifikasi lintas perangkat, pemulihan dan satu simulasi pergantian bulan lulus tanpa selisih |
| Rilis 1.1 | Aktifkan persetujuan otomatis F07 secara bertahap, pengingat dan pemantauan waktu tunggu | Templat disahkan, risiko pemecahan diuji, setiap keputusan dapat ditelusuri |
| Rilis 2 | Perluas penggunaan setelah evaluasi satu siklus bulanan | Pemilik proses menyetujui hasil KPI dan rekonsiliasi |

Risiko utama adalah ketidaksesuaian data bank, stok ganda dan salah kewenangan. Jika integrasi bermasalah, hentikan otomatisasi terkait, simpan antrean dan cocokkan dengan sumber sebelum melanjutkan. Jangan meminta pengaju mengulang transfer atau konfirmasi.

### Uji penerimaan lintas fungsi

| Uji | Hasil wajib |
|---|---|
| D2, D7 dan D10 • Diajukan dan disetujui 31 Desember senilai Rp950 ribu, pagu tersedia Rp900 ribu | Menunggu anggaran dengan cadangan dan realisasi Desember Rp0. Setelah top-up Januari mencukupi, ID tetap dan Rp950 ribu dicadangkan pada Januari saat siap bayar. Pembayaran Januari tidak memotong dua kali |
| Pagu tetap kurang setelah top-up | Status tetap Menunggu anggaran tanpa pencadangan atau transfer. Penambahan pagu berikutnya memicu validasi ulang |
| Siap dibayar 31 Desember, pembayaran belum dimulai hingga Januari | Cadangan Desember dilepas dan pagu Januari divalidasi ulang. Hanya pembayaran berhasil yang menjadi realisasi Januari |
| D8–D9 • Nilai disetujui Rp950 ribu, uji tiga hasil terpisah | Harga Rp900 ribu melepas Rp50 ribu. Harga Rp1,1 juta memerlukan approval Yayasan sebelum pembelian. Pembatalan sebelum pembayaran memulihkan seluruh cadangan dengan alasan |
| D11–D12 • Dibayar 10 unit × Rp100 ribu pada Januari, diterima dan diserahkan 7 unit | Catat 7 masuk dan 7 keluar, langsung buat refund Rp300 ribu. Pagu belum bertambah. Dua unit susulan sebelum pengembalian menurunkan sisa refund menjadi Rp100 ribu |
| D11 • Sisa Rp100 ribu kembali 28 Februari, verifikasi 1 Maret, uji terpisah tunai dan transfer | Pagu Februari bertambah Rp100 ribu sekali untuk masing-masing skenario. Januari dan Maret tidak menerima kredit baru. Impor ulang mutasi atau penyetoran kas tidak menambah pagu |
| D13–D15 • LPJ lewat jatuh tempo, petugas cuti dan pengajuan mendesak | Finance menerima eskalasi dan pengajuan baru tetap tersedia. Alasan mendesak wajib. Hanya delegasi aktif yang sah mendapat kewenangan sesuai batas. Hak berakhir saat delegasi selesai |
| D16–D18 • Pengguna berganti peran, transaksi dikoreksi setelah tutup buku, dua pengajuan terkait dalam tujuh hari | Peran dan identitas dapat ditelusuri. Jurnal asli tetap utuh dan koreksi tertaut. Indikasi pemecahan menghentikan auto-approve |
| D19 • Finance mengajukan CapEx barang Rp800 ribu | Pemeriksaan teknis menyatu, target aset wajib, langsung ke Yayasan. Setelah pembayaran, audit fisik Sarpras/PIC tetap wajib |
| D19 • Reimburse pribadi berulang dengan dua Finance lalu dengan satu Finance | Persetujuan manual untuk kedua kasus. Finance lain membayar bila tersedia. Finance tunggal boleh membayar sendiri, approver memeriksa bukti sebelum selesai |
| D19 • Refund sendiri oleh Finance tunggal | Eksekusi sendiri diizinkan. Pejabat pengganti memverifikasi bukti, pagu mengikuti D1 dan D11 |
| F14 • Impor mutasi yang sudah dibukukan melalui CSV lalu Excel | Saldo tidak terduplikasi. Selisih yang belum cocok muncul di daftar rekonsiliasi |
| F16 • Undangan Gmail ditautkan ke akun dengan username dan kata sandi | Login Google, username dan email menuju satu ID dengan izin identik. Pengguna tanpa undangan atau hak aktif ditolak. Akun istimewa tetap memerlukan MFA |
| F17 • Persetujuan massal lalu dua transaksi masuk tahap siap bayar bersamaan dengan pagu cukup untuk satu transaksi | Persetujuan tidak mencadangkan dana. Hanya satu transaksi berhasil mencadangkan pagu saat siap bayar. Transaksi lain menunggu anggaran |
| T9–T12 • Uji batas 10 MB, format terlarang dan pemulihan backup | Lampiran valid tepat batas diterima, berkas berlebih atau format palsu ditolak. Data dan aset hasil pemulihan cocok tanpa notifikasi produksi |
| Minta 10 unit, stok 4, harga Rp150.000 | Beli 6, nilai Rp900.000 ke Kepsek, stok baru hanya 6 |
| Rp1.000.000 dan Rp1.000.001 operasional | Masing-masing ke Kepsek dan Yayasan, tanpa menunggu CC |
| Saldo Sarpras sama dengan kebutuhan, lalu kurang Rp1 | Pertama langsung beli, kedua ke Finance, transfer internal netral |
| CapEx jasa Rp500.000 | Langsung ke Yayasan, sumber Sarpras ditolak juga melalui API, tanpa penambahan stok |
| Uang muka Rp1 juta terpakai Rp800 ribu | Refund eksternal Rp200 ribu menambah pagu sekali setelah mutasi terverifikasi, biaya bersih Rp800 ribu |
| Tambah anggaran dengan alasan spasi atau mode otomatis | Keduanya ditolak. Penolakan Yayasan tidak mengubah pagu |
| Nota atau foto barang kurang | Konfirmasi diblokir. Setelah lengkap, klik ganda dan kegagalan inventori tidak menggandakan jurnal |
| Dua pembelian berebut saldo dan proses awal bulan dijalankan dua kali | Alokasi tidak melebihi saldo, rollover dan top-up masing-masing sekali |
| Templat berulang dengan pemeriksa aktif dan pemutus nonaktif | Pemeriksaan otomatis tercatat, keputusan final tetap manual |
| Transfer internal Rp1 juta, belanja Rp700 ribu, sisa Rp300 ribu dikembalikan | Hanya belanja Rp700 ribu mengurangi anggaran. Pengembalian internal berdampak Rp0 |
| Diajukan 31 Desember 2026, disetujui dan dibayar Januari 2027, penerimaan dikonfirmasi Februari | Pagu Desember tidak berubah. Beban dan mutasi bank tercatat sekali pada Januari 2027. Konfirmasi Februari tidak menambah beban |
| Kegiatan selesai Jumat 8 Januari 2027 | LPJ paling lambat Selasa 12 Januari dan reimburse Jumat 15 Januari. LPJ tanggal 13 dan reimburse tanggal 16 sudah terlambat |
| H jatuh Sabtu 9 Januari 2027 | Senin 11 Januari dihitung sebagai hari pertama. LPJ jatuh tempo 12 Januari dan reimburse 15 Januari |
| Kabid Sarpras mengajukan pembelian sekali jalan Rp1.200.000 | Satu formulir, satu persetujuan teknis otomatis tercatat, langsung ke Yayasan dengan CC Kepsek. Tanpa target inventori wajib, pengiriman ditolak |
| Staf biasa mengajukan barang sekali jalan | Tugas pemeriksaan teknis tetap dikirim ke Sarpras |
| Pengajuan berulang memenuhi seluruh syarat D5, lalu diuji ulang dengan satu syarat gagal per kasus | Tahap yang memenuhi syarat disetujui otomatis. Setiap kegagalan memicu tinjauan manual dengan alasan |
| Sistem lain membuat, membaca, mengubah dan menghapus draf pengajuan | Semua operasi sesuai izin, perubahan terlihat di website, pengulangan POST dengan kunci idempotensi sama tidak membuat duplikat |
| Kunci baca mencoba menulis, kunci dicabut mencoba membaca, kunci CRUD mencoba menghapus transaksi terkunci | Berturut-turut `403`, `401`, `409`. Data tetap utuh dan percobaan tercatat tanpa rahasia |
| Tanpa integrasi CRUD eksternal aktif, pengaju mengonfirmasi barang lengkap | Finance mencatat jurnal dan inventori menambah stok sekali dalam aplikasi |
| Pasang PWA pada Android, iPhone/iPad dan PC yang mendukung, lalu tutup tab | Dengan izin aktif, Web Push muncul dan membuka tugas yang benar setelah pemeriksaan akses |
| Izin ditolak, perangkat berganti akun atau koneksi terputus | Riwayat tetap tersedia saat daring, akun baru tidak menerima pesan akun lama dan tindakan keuangan luring tidak dijalankan |
| Draf dikirim, diminta revisi, dikirim ulang dan disetujui | Satu pesan utama di grup, tiga pembaruan berurutan di thread yang sama dan tiga pembaruan pribadi. Balasan tidak memicu tindakan |
| Dua pengaju berbeda menerima pembaruan | Setiap DM hanya memuat status milik penerimanya. Grup menerima ringkasan tanpa data pribadi. Petugas menerima tugas pribadi sesuai wewenang |
| DM gagal setelah pesan grup terkirim | Keputusan tetap tersimpan. Pusat notifikasi dan Web Push tetap diproses sesuai izin. Percobaan ulang DM tidak menggandakan pesan grup atau meneruskan isi DM |
| Unggah PDF dan gambar lalu coba akses dari akun tanpa hak | Pemilik berizin dapat membuka lampiran, pengguna lain tidak dapat meminta tautan dan akses publik tanpa otorisasi ditolak |

## 6. Rekomendasi percepatan alur pengajuan

Dahulukan penghapusan antrean yang tidak diwajibkan SOP. Pengajuan operasional di atas Rp1 juta langsung ke Yayasan dengan tembusan Kepsek. Saat saldo Sarpras cukup, pembelian langsung masuk ke daftar tugas Sarpras. Setelah penerimaan lengkap, sistem mencatat realisasi tanpa meminta Finance memasukkan ulang data.

Urutan berikut didasarkan pada telaah SOP. Waktu transaksi aktual dan cara kerja petugas belum diamati. Gunakan hasil pengukuran di bagian 6.3 untuk menyesuaikan prioritas.

### 6.1 Prioritas implementasi dan ukuran hasil

| Urutan | Rekomendasi | Perilaku website yang diusulkan | Ukuran hasil |
|---|---|---|---|
| 1 | Arahkan tugas ke pemutus yang berwenang (F02–F04) | Terapkan matriks di server. Pisahkan daftar **Perlu tindakan** dan **Tembusan**. Dana dan jasa langsung ke pemutus sesuai jenis dan nominal. | Nol tugas persetujuan untuk penerima tembusan dan nol pemeriksaan teknis jasa. |
| 2 | Percepat pembelian barang (F02) | Tampilkan stok, kekurangan, harga dan target inventori dalam satu layar. Periksa saldo terkini saat disetujui. Libatkan Finance hanya bila saldo kurang. | Nol tugas transfer saat saldo cukup. Ukur waktu dari persetujuan sampai Sarpras siap membeli. |
| 3 | Kurangi revisi berulang (F01–F04) | Validasi berkas sesuai tahap. Periksa tanggal, nominal dan nota reimburse saat pengajuan. Pastikan nota dan foto pembelian lengkap saat penerimaan. Gabungkan seluruh catatan per kolom dalam satu permintaan revisi. | Persentase lolos pemeriksaan pertama dan jumlah revisi per transaksi. |
| 4 | Tampilkan tugas aktif dan tenggat (F01, F03, F05) | Sediakan tautan langsung ke tugas, penanggung jawab, lama menunggu dan bukti yang kurang. Ingatkan tenggat LPJ. Isi formulir refund dari transaksi asal agar pengaju cukup memeriksa dan melengkapi bukti. | Waktu pembayaran hingga konfirmasi, jumlah LPJ terlambat dan refund menunggu verifikasi. |
| 5 | Pulihkan sinkronisasi tanpa input ulang (F02–F04, F08) | Tampilkan status Finance dan inventori secara terpisah. Ulangi hanya pengiriman yang gagal dengan ID kejadian yang sama. | Waktu sinkronisasi tiap tujuan dan jumlah jurnal atau stok ganda. |
| 6 | Percepat transaksi rutin (F07) | Mulai dengan templat yang mengisi formulir otomatis. Aktifkan persetujuan otomatis per akun setelah data stabil dan kontrol pemecahan transaksi lulus uji. | Bandingkan waktu penyelesaian dan tingkat koreksi jalur manual dan otomatis untuk transaksi rutin sejenis. |

**Contoh penerapan** — Staf meminta 10 unit. Gudang menyediakan 4 unit sehingga Sarpras perlu membeli 6 unit seharga Rp150.000 per unit. Kepsek memutuskan berdasarkan total pembelian Rp900.000. Jika saldo cukup, Sarpras langsung membeli. Setelah nota dan foto lengkap, pengaju mengonfirmasi penerimaan. Sistem mengirim jurnal ke Finance dan mencatat 6 unit baru di inventori (hlm. 4, 10, 19).

### 6.2 Keputusan produk D1–D19

**Ditetapkan 1 Januari 2027**

| ID dan rujukan SOP | Keputusan produk | Rincian |
|---|---|---|
| D1 • hlm. 3–5, 16, 19, 21 | Refund internal netral. Pemulihan pagu terbatas pada beban asal yang belum dipulihkan. | F05 |
| D2 • hlm. 4, 10, 12, 19, 22 | Cadangkan pagu bulan berjalan saat siap dibayar. Konversi ke realisasi saat pembayaran berhasil. Tanggal pengajuan hanya untuk riwayat. | Bagian 2.4 |
| D3 • hlm. 12 | LPJ H+2 dan reimburse H+5. Hanya Senin–Jumat yang dihitung. | F03 |
| D4 • hlm. 1, 10, 14, 19 | Kabid Sarpras sebagai pengaju barang mengisi satu formulir. Persetujuan teknis otomatis saat pengiriman valid. Jalur keuangan tetap berlaku. | F02 |
| D5 • hlm. 5, 14, 19 | Persetujuan otomatis berulang mengikuti seluruh syarat per tahap. Jika ada syarat gagal, lakukan tinjauan manual. | F07 |
| D6 • hlm. 4, 19–22 | Satu aplikasi terintegrasi dengan endpoint CRUD dan manajemen API key untuk sistem lain. | F09 dan bagian 4 |
| D7 | Pengajuan tertunda dapat dilanjutkan lintas bulan dengan ID yang sama. Periksa ulang pagu bulan berjalan setelah rollover dan top-up sebelum mencadangkan dana. | Bagian 2.4 |
| D8 | Harga beli aktual lebih rendah otomatis menyesuaikan realisasi dan melepas selisih cadangan. Jika lebih tinggi, tahan pembelian dan hitung ulang jalur persetujuan berdasarkan nilai baru sebelum membeli. | F02, F04, F15 |
| D9 | Sebelum pembayaran, pembatalan memerlukan alasan, pelepasan cadangan dan alokasi stok serta penghentian tugas. Setelah pembayaran gunakan koreksi atau refund. | F05, F12 |
| D10 | Pagu kurang tidak menghalangi pengajuan. Tahan eksekusi sampai pagu mencukupi dan validasi ulang saat dana tersedia. | F06, bagian 2.4 |
| D11 | Terima parsial dan langsung buat refund terkait. Terima transfer/non-tunai atau tunai. Pemulihan yang memenuhi D1 masuk bulan tanggal pengembalian. | F05, F13 |
| D12 | Stok keluar otomatis sebesar barang yang diserahkan ke pengaju. | F13 |
| D13 | Ingatkan LPJ otomatis sebelum dan saat jatuh tempo. Setelah terlambat eskalasikan ke Finance tanpa otomatis memblokir pengajuan baru. | F11 |
| D14 | Delegasi sementara saat cuti dengan periode, batas kewenangan, pencabutan dan audit. | F16 |
| D15 | Pengajuan mendesak memerlukan alasan, prioritas khusus dan notifikasi segera. Jalur kepatuhan, anggaran dan kewenangan tetap berlaku. | F01, F11 |
| D16 | Satu akun dapat memiliki beberapa peran. Rekam peran aktif pada setiap tindakan. | F16 |
| D17 | Koreksi transaksi selesai memakai jurnal koreksi tertaut dengan nilai sebelum/sesudah, alasan, bukti, pelaku dan waktu. Riwayat asli tidak dapat dihapus atau ditimpa. | F12, F14 |
| D18 | Periksa pengajuan terkait dalam jendela tujuh hari berdasarkan kegiatan, kebutuhan atau vendor. Indikasi pemecahan memicu tinjauan manual. | F07 |
| D19 | Finance dapat mengajukan dan mengeksekusi sesuai F15. CapEx barang memakai formulir teknis gabungan. Finance tunggal boleh mengeksekusi reimburse pribadi dan refund sendiri. | F04, F15 |

**Detail yang telah ditetapkan** mencakup: (1) bukti serah terima stok penuh mewajibkan foto atau berita acara serah terima sebelum stok keluar otomatis (D12); (2) bukti CapEx jasa murni mewajibkan BAST/laporan progres + foto hasil pekerjaan dikonfirmasi oleh PIC proyek atau Kabid Sarpras (F04); (3) pejabat pengganti verifikasi refund Finance tunggal adalah Kepsek atau Yayasan (F15/D19). Detail lanjutan yang masih dapat disempurnakan mencakup izin granular per sumber daya API. Audit fisik CapEx tetap mengikuti F04.

**Contoh risiko D1** — Sekolah memindahkan Rp1 juta ke Sarpras. Sarpras mengembalikan Rp300 ribu yang belum dibelanjakan. Jika perpindahan pertama netral tetapi pengembalian menaikkan pagu, anggaran bertambah Rp300 ribu tanpa dana baru. Telusuri transaksi asal untuk membedakannya dari sisa uang muka eksternal yang sudah mengurangi anggaran.

### 6.3 Rencana pengukuran dan tindak lanjut

1. **Catat kondisi awal selama empat minggu.** Gunakan catatan yang tersedia atau pencatatan waktu sederhana jika website belum berjalan. Rekam ID, jenis, rentang nilai, petugas, waktu masuk dan keluar setiap tahap, alasan revisi serta jalur manual atau otomatis.
2. **Ukur durasi setiap tahap.** Pisahkan waktu draf sampai kirim, pemeriksaan Sarpras, revisi pengaju, keputusan, transfer, pembelian, pengiriman, konfirmasi, LPJ, refund dan sinkronisasi. Pisahkan waktu tunggu vendor dari waktu internal. Untuk stok penuh ukur sampai serah terima. Untuk tambahan anggaran ukur sampai pagu diperbarui atau penolakan diterima. Sertakan revisi dalam durasi keseluruhan.
3. **Tinjau antrean setiap minggu.** Tampilkan jumlah selesai, umur kasus terbuka, median dan P90 per tahap. Prioritaskan tahap dengan total waktu tunggu terbesar. Bahas lima kasus tertua bersama penanggung jawab tahap terkait.
4. **Uji pengingat untuk pemeriksaan dan keputusan manual.** Kirim pengingat setelah empat jam kerja dan pemberitahuan kepada penanggung jawab setelah satu hari kerja jika tugas masih terbuka. Kedua interval merupakan usulan uji coba. Keterlambatan tidak memicu persetujuan otomatis.
5. **Evaluasi setelah empat minggu uji coba.** Bandingkan kelompok transaksi sejenis dengan kondisi awal menggunakan indikator bagian 1. Tunda perluasan bila ada selisih anggaran, pencatatan ganda atau persetujuan tanpa kewenangan.
