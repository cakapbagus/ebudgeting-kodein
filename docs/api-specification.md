# Spesifikasi API anggaran sekolah

Draf 1.0 • Satu sekolah • [PRD 1.7](./prd.md) • [Izin](./menu-dan-hak-akses.md) • [Arsitektur](./architecture.md) • [Skema](./database-schema.md)

[OpenAPI 3.0.3](./openapi.yaml) memuat kontrak eksternal F09 dengan 38 operasi pada 20 pola URL. Rute aplikasi dan penjadwal di bawah merupakan kontrak kerja internal. Nama rute, batas laju dan pemetaan integrasi ke pemilik draf adalah usulan implementasi untuk Hono, Bun dan Vercel Free (Hobby).

## 1. Batas identitas

| Awalan | Autentikasi | Batas |
|---|---|---|
| `/api/app` | `Authorization: Bearer <access_token>` dari Supabase Auth | Pengguna aktif, MFA bila wajib, peran aktif, izin, pemilik atau penugasan serta versi objek |
| `/api/v1` | `Authorization: Bearer <api_key>` per sistem eksternal | Hanya lingkup operasi dan baris yang diberikan. Tidak dapat menyetujui, membayar atau mencatat stok langsung |
| `/api/internal` | Kredensial server penjadwal tersendiri | Hanya jenis pekerjaan terdaftar. Sesi pengguna dan API key eksternal ditolak |

Pisahkan middleware ketiga jalur. Validasi identitas dan hak sebelum membaca hasil idempotensi, mengambil detail, menyusun jumlah data atau menerbitkan tautan berkas. Gunakan HTTPS, JSON UTF-8 dan `Cache-Control: no-store` untuk data privat. Jangan mencatat kredensial, referensi bank lengkap, URL bertanda tangan atau isi bukti di log. Bot Discord hanya mengirim notifikasi.

## 2. Konvensi permintaan dan respons

- `id` dan referensi relasional memakai UUID. Jam kejadian dikirim sebagai waktu ISO 8601 dengan zona. Tanggal bisnis memakai `YYYY-MM-DD` di Asia/Jakarta. Nilai rupiah dikirim sebagai string bilangan bulat agar tidak kehilangan presisi `bigint`. Kuantitas berupa string desimal maksimal tiga angka pecahan. Server memeriksa batas PostgreSQL dan menghitung total per baris.
- Detail dan hasil mutasi mengembalikan objek langsung. Daftar mengembalikan `data` dan `next_cursor` yang bernilai `null` di halaman terakhir. `limit` bawaan 25, rentang 1–100. Ikat cursor ke filter dan lingkup akses. Gunakan pengurutan stabil dengan ID sebagai pemecah nilai sama. `bulan=YYYY-MM` hanya untuk daftar anggaran dan jurnal eksternal.
- Kirim `Idempotency-Key` unik pada setiap POST, PATCH dan DELETE yang mengubah data. Untuk pengulangan teknis gunakan kunci dan isi yang sama. Simpan identitas, operasi, path termasuk ID, ringkasan payload, versi awal dan hasil di `idempotency_keys`. Untuk kunci sama dengan permintaan berbeda kembalikan `409 IDEMPOTENCY_CONFLICT`. Bila pemrosesan masih berjalan, kembalikan `409 IN_PROGRESS`. Ulangi hasil operasi selesai tanpa membuat kejadian kedua. Jangan menyimpan rahasia sekali tampil sebagai hasil yang dapat diputar ulang.
- Respons detail yang bisa diubah menyertakan `ETag` berisi versi dalam tanda petik, misalnya `"3"`. Untuk PATCH, DELETE dan tindakan pada objek yang sudah ada, kirim `If-Match` dari detail tersebut. Periksa versi dalam transaksi setelah pemeriksaan pengulangan identik. Bila kedaluwarsa, muat ulang dan minta pengguna meninjau ulang perubahan. Versi HTTP berbeda dari nomor revisi bisnis.
- Masukan tidak dikenal ditolak. PATCH mengganti hanya bidang yang dikirim. Jika `lines` hadir, ganti seluruh daftar dalam satu transaksi. Periksa kembali objek lengkap sesudah penggabungan. Draf dapat belum lengkap untuk kebutuhan persetujuan. Pemeriksaan wajib penuh dilakukan saat kirim.

## 3. API eksternal F09

Gunakan scope `<resource>:read`, `:create`, `:update` atau `:delete` sesuai metode. GET daftar dan detail memakai `read`. POST memakai `create` dan mengembalikan `201`. PATCH memakai `update` dengan `200`. DELETE memakai `delete` dengan `204` tanpa isi. Semua perubahan tetap mengacu pada aturan retensi dan cakupan objek. Periksa akses terhadap setiap ID referensi.

| Resource relatif terhadap `/api/v1` | Akses | Makna ID dan validasi |
|---|---|---|
| `/pengajuan` | CRUD | ID pengajuan. Hanya draf barang, dana, uang muka, reimburse, pemindahan dan CapEx. Tanpa akses menulis status, pengaju atau nilai total |
| `/refund` | CRUD | ID formulir refund. `origin_id` adalah pembayaran asal. Server memeriksa sisa terbayar. Perubahan draf tidak mengkredit pagu |
| `/tambahan-anggaran` | CRUD | ID pengajuan tambahan. Wajib nominal positif dan alasan. Hanya Kepsek dapat mengirim draf untuk keputusan manual Yayasan |
| `/rekening` | CRUD | ID rekening. Usulan pembuatan melalui integrasi dibatasi pada tujuan eksternal. Kode dibuat server. Respons hanya memuat referensi tersamarkan. Perubahan tujuan wajib meninjau ulang keputusan terkait |
| `/barang` | CRUD | ID barang. SKU unik, satuan, kategori aset tetap atau habis pakai dan minimum stok. Tidak menerima stok aktual |
| `/lokasi` | CRUD | ID lokasi. Kode unik, induk opsional, cegah siklus dan pengarsipan lokasi dengan stok aktif |
| `/anggaran` | Baca | ID periode. Saldo buku, cadangan dan dana tersedia |
| `/saldo` | Baca | ID rekening. Saldo internal dan dana teralokasi |
| `/jurnal` | Baca | ID jurnal. Total debit dan kredit harus sama |
| `/stok` | Baca | ID posisi barang pada lokasi. Stok fisik dan alokasi |

Setiap resource memiliki GET koleksi dan GET `/{id}`. Untuk enam resource CRUD, POST ditujukan ke koleksi, PATCH dan DELETE ke `/{id}`. Integrasi hanya dapat mengubah atau menghapus draf miliknya. Setelah dikirim melalui aplikasi, kembalikan `409 NOT_DRAFT`. Untuk master, DELETE mengarsipkan objek dan menjaga referensi historis.

**Pemetaan draf eksternal.** Usulan untuk memenuhi FK wajib di skema adalah pemetaan per klien dan jenis ke pemilik aktif berizin yang ditunjuk administrator. Tolak `403 OWNER_NOT_CONFIGURED` jika tidak ada pemetaan sah. Kaitkan draf dengan klien pembuat dan rekam ID kunci pada audit. Pengguna yang ditunjuk wajib membuka dan mengirim sendiri. API key tidak mewarisi peran pemilik. Siapkan pemetaan dan referensi klien pembuat saat migrasi, termasuk versi dasar untuk draf refund dan tambahan pagu. Draf belum mendapat nomor PJ/TB sampai dikirim.

### Contoh pengajuan barang

`POST /api/v1/pengajuan` dengan `Content-Type: application/json`, kunci integrasi berizin `pengajuan:create` dan `Idempotency-Key: example-draft-001`.

```json
{
  "title": "Kertas untuk ruang guru",
  "kind": "goods",
  "lines": [{"description": "Kertas A4", "qty": "6"}]
}
```

Respons `201` dengan `ETag: "1"`.

```json
{
  "id": "96208d47-45d7-4082-a40b-d1b2d5042529",
  "version": 1,
  "title": "Kertas untuk ruang guru",
  "kind": "goods",
  "lines": [{"description": "Kertas A4", "qty": "6"}],
  "status": "draft"
}
```

Untuk memperbarui judul, gunakan `PATCH /api/v1/pengajuan/96208d47-45d7-4082-a40b-d1b2d5042529` dengan `If-Match: "1"` dan kunci operasi baru.

```json
{"title": "Kertas A4 untuk ruang guru"}
```

## 4. API aplikasi F01–F17

Semua rute di bagian ini relatif terhadap `/api/app`. Notasi `{id}` adalah ID objek pada segmen sebelumnya. Hak baca detail terikat hubungan pengguna dengan transaksi. Untuk mutasi, kirim hanya fakta tindakan. Status berikut, pemutus, periode, total, saldo dan identitas petugas dihitung server. Hasil tindakan satu objek memuat sedikitnya `id`, `version` dan status terbaru jika berlaku.

### 4.1 Pengajuan, persetujuan dan bukti

| Metode dan path | Izin atau batas | Input dan hasil |
|---|---|---|
| `GET /pengajuan`, `GET /pengajuan/{id}` | Pemilik atau pihak sah | Filter status, jenis dan tanggal. Detail menyertakan revisi, bukti berizin, timeline, tugas serta tindakan tersedia |
| `POST /pengajuan` | `request.goods.create`, `request.funds.create`, `request.capex.create`, `budget.increase.request` atau `refund.submit` sesuai jenis | Data draf, referensi asal atau templat opsional. `201` dan versi awal |
| `PATCH /pengajuan/{id}`, `DELETE /pengajuan/{id}` | `request.own.manage` | Simpan draf atau revisi yang diminta. Hapus logis hanya draf |
| `POST /pengajuan/{id}/kirim` | Pemilik dengan izin jenis aktif | Validasi item, bukti, rekening, urgensi dan alasan. D4/F04 menyimpan keputusan teknis gabungan. Tentukan tugas dan nomor saat kirim pertama |
| `POST /pengajuan/{id}/batal` | `request.cancel` | Alasan wajib. Lepaskan cadangan dan stok yang belum digunakan. Tolak jika hasil transfer tidak pasti atau sudah dibayar |
| `GET /tugas`, `GET /tugas/{id}` | Penerima aktif, delegasi atau tembusan | Antrean, tenggat, urgensi, perbedaan versi dan tindakan sah. CC tidak dapat memutuskan |
| `POST /tugas/{id}/teknis` | `goods.technical.review` | Alokasi stok, kuantitas beli, harga, vendor, target inventori, alasan perubahan. Stok penuh menuju serah terima |
| `POST /tugas/{id}/keputusan` | `operating.approve.school`, `operating.approve.foundation`, `capex.approve`, `budget.increase.approve` atau `receipt.exception.approve` | `result` bernilai `approve`, `reject` atau `revise`, serta alasan wajib sesuai tahap. Tolak konflik identitas, tugas kedaluwarsa dan tembusan |
| `POST /tugas/keputusan-massal` | Izin keputusan per tugas | `items` berisi ID, versi dan keputusan tiap tugas. `200` dengan hasil per ID, transaksi independen. Lewati pemeriksaan individual wajib. Gunakan versi per item menggantikan satu If-Match |
| `GET /templat`, `POST /templat`, `PATCH /templat/{id}` | Pemilik berizin sesuai jenis | Favorit, frekuensi, rincian. Perubahan menghasilkan versi yang perlu disahkan ulang |
| `PATCH /otomatisasi/{id}` | `approval.automation.configure` | Tahap sendiri dan status aktif. D5, D18 dan D19 tetap diperiksa server |
| `POST /lampiran/otorisasi`, `POST /lampiran/konfirmasi`, `GET /lampiran/{id}/unduh` | Izin pada objek dan tujuan bukti | Otorisasi unggah langsung Cloudinary, validasi aset dan batas 10 MB, lalu tautan sementara setelah validasi hak unduh |

### 4.2 Pembayaran, penerimaan dan anggaran

| Metode dan path | Izin | Input dan hasil |
|---|---|---|
| `GET /pembayaran`, `GET /pembayaran/{id}` | Pelaksana terkait | Status, sumber, tujuan tersamarkan, saldo, tugas dan bukti sesuai hak |
| `POST /pembayaran/{id}/siapkan` | `payment.execute` atau `purchase.execute` sesuai jenis | Operasi server juga dipakai oleh proses otomatis. Respons menunjukkan `waiting_budget`, `waiting_cash` atau `ready`. Kekurangan dana adalah hasil bisnis yang sah |
| `POST /pembayaran/{id}/mulai` | Pelaksana yang sah sesuai F15 | Periksa kembali versi, periode, saldo dan cadangan. Buat ID percobaan. Petugas melakukan transfer atau pembelian di luar aplikasi |
| `POST /pembayaran/{id}/hasil` | `payment.execute` atau `purchase.execute` | ID percobaan, hasil, nominal aktual, tanggal, bukti dan referensi. `uncertain` mempertahankan cadangan. Pembayaran sukses mencatat realisasi tepat sekali |
| `POST /pembayaran/{id}/verifikasi-pribadi` | `payment.personal.verify` | Verifikasi bukti oleh pemutus saat Finance tunggal mengeksekusi reimburse pribadi |
| `POST /pengajuan/{id}/penerimaan` | `receipt.confirm` atau `capex.physical.confirm` | Jumlah aktual per item, sumber, bukti, tanggal. Respons menyertakan ID penerimaan, sisa dan ID refund bila parsial |
| `POST /pengajuan/{id}/lpj` | `lpj.submit` | Nilai realisasi, tanggal kegiatan dan bukti. Hitung H+2 Senin–Jumat. Klaim reimburse H+5 divalidasi saat kirim |
| `POST /refund/{id}/penerimaan` | `refund.submit` | `method` cash/transfer, `returned_on`, `amount_rp`, akun tujuan, bukti dan referensi unik. Tunai memerlukan kuitansi dan penerima |
| `POST /penerimaan-refund/{id}/verifikasi` | `refund.verify` | Verifikasi mutasi atau kuitansi. Cegah verifikasi sendiri dan pengkreditan ganda. Respons memuat nilai pemulihan serta bulan pengembalian |
| `GET /anggaran`, `GET /anggaran/{id}` | `budget.read` | Pagu, penyesuaian, realisasi, cadangan, ketersediaan, histori |
| `POST /anggaran/{id}/rencana`, `PATCH /rencana/{id}` | `budget.plan.manage` | Kategori, divisi, kegiatan dan RAB tanpa perubahan pagu sekolah |
| `POST /anggaran/{id}/penyesuaian` | `budget.adjust` | Jenis perubahan, nilai dan alasan Yayasan. Periksa kembali antrean menunggu anggaran |
| `POST /anggaran/{id}/tutup` | `period.close` | Hasil rekonsiliasi dan versi periode. Simpan snapshot dan kewajiban terbuka |
| `POST /jurnal/{id}/koreksi` | `journal.correct` | Alasan, bukti, baris yang seimbang dan periode terkait. Pertahankan jurnal asli |
| `GET /rekening`, `POST /rekening`, `POST /mutasi/impor`, `POST /mutasi/{id}/cocokkan` | `cash.manage` | Saldo awal dan pengelolaan kas. Impor CSV/Excel melalui pratinjau dan konfirmasi. Cocokkan ID mutasi dengan entri kas tanpa posting ulang |

**Aturan lintas periode.** Pengiriman dan persetujuan tidak memotong pagu. Untuk pengeluaran operasional eksternal, kunci periode WIB, pembayaran dan sumber dana saat persiapan. Bila kekurangan anggaran Desember, simpan `waiting_budget`. Saat tersedia pada Januari, gunakan ID yang sama dan cadangkan pagu Januari. Setelah pembayaran berhasil, ubah cadangan menjadi realisasi tanpa pengurangan kedua. Transfer internal dan CapEx tetap netral. Ikuti [aturan tutup bulan](./prd.md) bila cadangan sudah aktif atau transfer belum pasti. Refund Januari yang diterima Februari dan baru diverifikasi Maret memulihkan pagu Februari sejauh memenuhi D1.

### 4.3 Inventori, pengguna dan integrasi

| Metode dan path | Izin atau batas | Input dan hasil |
|---|---|---|
| `GET /inventori/cari` | `inventory.lookup` | Pencarian item, stok dan target. Finance dibatasi untuk F04 |
| `POST /inventori/barang`, `POST /inventori/lokasi`, `POST /inventori/mutasi`, `POST /inventori/opname`, `PATCH /inventori/aset/{id}` | `inventory.manage` | SKU, lokasi, pergerakan, hasil hitung atau perubahan penanggung jawab. Simpan riwayat dan tolak stok negatif |
| `GET /laporan`, `POST /laporan/ekspor` | `report.read` dan tambahan `report.export` untuk ekspor | Filter serta format PDF/Excel. Terapkan batas kolom dan baris. Catat aktivitas ekspor |
| `GET /akun`, `PATCH /akun`, `POST /akun/discord/tautkan`, `DELETE /akun/discord` | Pemilik sesi | Profil, preferensi dan penautan Discord OAuth. Login Google, penautan Google dan MFA mengikuti Supabase Auth |
| `POST /undangan`, `PATCH /pengguna/{id}`, `PUT /peran/{id}/izin` | `identity.manage` | Undangan sekali pakai, status aktif dan hak per peran. Rekam perubahan, verifikasi MFA |
| `POST /delegasi`, `DELETE /delegasi/{id}` | `delegation.manage` | Penerima, izin, batas nilai, alasan, waktu awal dan akhir. Pencabutan mempertahankan riwayat |
| `GET /notifikasi`, `PATCH /notifikasi/{id}`, `POST /push`, `DELETE /push/{id}` | Penerima sendiri | Riwayat, status baca dan langganan perangkat. Lepas langganan saat ganti akun |
| `PATCH /pengaturan/discord/{id}` | `notification.configure` | Kanal privat tujuan. Satu pesan utama, pembaruan di thread yang sama dan DM pribadi |
| `GET /integrasi/kunci`, `POST /integrasi/kunci`, `PATCH /integrasi/kunci/{id}`, `POST /integrasi/kunci/{id}/rotasi`, `DELETE /integrasi/kunci/{id}` | `api.keys.manage` | Nama sistem, scopes, masa aktif, rotasi dan pencabutan. Rahasia hanya tampil saat terbit. Simpan hash dan log akses |
| `GET /audit` | `audit.read` | Filter domain, objek, waktu dan aktor. Sembunyikan rahasia serta kolom sensitif |

## 5. Penjadwal dan batas Vercel Free

Supabase Cron memeriksa pekerjaan jatuh tempo sebelum memanggil Hono. Setiap endpoint berikut memakai POST, autentikasi layanan, `window_key` dan ukuran kelompok terbatas. Respons `200` memuat `claimed`, `completed`, `retry` dan `remaining`. Proses ulang jendela yang sama tidak boleh menggandakan hasil. Simpan klaim dan masa berlaku di PostgreSQL, tanpa mengandalkan memori proses Vercel.

| Path | Tindakan |
|---|---|
| `/api/internal/periods/open` | Buka periode, rollover dan top-up unik setelah pemeriksaan status periode |
| `/api/internal/payments/recheck` | Uji ulang antrean ketika pagu atau kas berubah tanpa memulai transfer bank |
| `/api/internal/reminders/run` | Verifikasi tenggat, penerima, delegasi dan status tugas sebelum menerbitkan pengingat |
| `/api/internal/outbox/dispatch` | Klaim pengiriman per kejadian dan tujuan. Pertahankan urutan thread. Coba ulang tujuan gagal saja. Respons penyedia tidak pasti masuk rekonsiliasi |

**Batas laju usulan awal** per kunci eksternal adalah 60 pembacaan dan 10 mutasi per menit dalam dua kelompok terpisah. Gunakan penghitung bersama yang diperbarui atomik di PostgreSQL dan dibersihkan berkala. Kunci dibatasi juga oleh kebijakan per sistem saat rotasi. `429` menyertakan `Retry-After` dalam detik. Nilai ini perlu diukur terhadap kuota Hobby termasuk pekerjaan terjadwal dan preview. Hindari polling per pengguna. Unggahan langsung ke Cloudinary memakai otorisasi server.

## 6. Kesalahan dan verifikasi

| HTTP | Kode contoh | Tindakan klien |
|---|---|---|
| 400 | `INVALID_JSON` | Perbaiki format |
| 401 | `INVALID_CREDENTIAL` | Perbarui sesi atau kunci yang sah |
| 403 | `FORBIDDEN` | Hentikan tindakan yang tidak diizinkan |
| 404 | `NOT_FOUND` | Objek tidak ada atau di luar cakupan baca |
| 409 | `NOT_DRAFT`, `IN_PROGRESS`, `INVALID_STATE` | Periksa status dan identitas operasi sebelum mencoba ulang |
| 412 / 428 | `STALE_VERSION` / `VERSION_REQUIRED` | Ambil versi terbaru atau sertakan If-Match |
| 422 | `VALIDATION_ERROR` | Tampilkan pesan per kolom |
| 429 | `RATE_LIMITED` | Tunggu sesuai Retry-After |
| 500 / 503 | `INTERNAL_ERROR` / `TEMPORARILY_UNAVAILABLE` | Telusuri ID permintaan, ulangi hanya operasi aman dengan kunci yang sama |

```json
{"code":"VALIDATION_ERROR","message":"Periksa isian pengajuan.","request_id":"req-example-01","fields":{"reason":"Alasan penambahan wajib diisi."}}
```

Sebelum rilis, uji isolasi ketiga jenis kredensial, penolakan kolom status dan saldo, kunci kedaluwarsa, versi bentrok, pengulangan sesudah putus koneksi, pencadangan serentak, refund lintas bulan dan pembatasan peran D19. Uji integrasi memerlukan database dan layanan aplikasi yang berjalan. Validasi OpenAPI hanya membuktikan struktur kontrak.

**Dampak pada rancangan database.** Tambahkan relasi pemilik draf per klien dan jenis, referensi pencipta eksternal serta penghitung laju saat migrasi. Periksa indeks untuk antrean `waiting_budget` dan masa klaim `outbox`. Detail ini merupakan usulan perubahan teknis atas [skema awal](./database-schema.md).
