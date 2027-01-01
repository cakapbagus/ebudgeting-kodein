# Skema basis data anggaran sekolah

Draf teknis 1.0 • 1 Januari 2027 • PostgreSQL Supabase dan Drizzle ORM • Satu sekolah

Baca bersama [ERD](./erd.md), [PRD 1.7](./prd.md), [arsitektur](./architecture.md) dan [matriks izin](./menu-dan-hak-akses.md). Ini rancangan untuk migrasi berikutnya. Nama tabel, tipe, indeks dan kebijakan akses merupakan usulan implementasi.

## 1. Konvensi fisik

- Semua tabel memiliki `id uuid PRIMARY KEY` dan `created_at timestamptz NOT NULL`. Tabel yang dapat diubah memiliki `updated_at timestamptz` dan `version integer NOT NULL DEFAULT 1`. Perubahan bersyarat pada versi lama harus memengaruhi tepat satu baris.
- Kolom `nama→tabel` berarti FK UUID ke `tabel.id`. `?` di akhir kolom berarti boleh NULL. Kolom lain wajib kecuali syarat khusus yang dijelaskan. `U(a,b)` berarti unik gabungan. FK memakai `ON DELETE RESTRICT` untuk riwayat bisnis. Nonaktifkan akun dan arsipkan master dengan `archived_at timestamptz` opsional. Penghapusan logis pengajuan hanya untuk draf.
- Uang menggunakan `bigint` rupiah utuh. Nilai transaksi positif, pergerakan bertanda tidak nol, cadangan positif. Simpan kuantitas `numeric(18,3)` dengan satuan konsisten per barang. Bulatkan subtotal ke rupiah per baris sebelum menjumlahkan. Jangan memakai floating point untuk nilai buku.
- Waktu kejadian memakai `timestamptz`, tanggal bisnis `date` dalam Asia/Jakarta. `month_start` harus tanggal pertama bulan. `int` untuk urutan, `bool` untuk penanda, `jsonb` untuk snapshot atau metadata terbatas, `text` untuk kode dan label. Status menggunakan `text` dengan `CHECK` berdasarkan bagian 3. Label Indonesia berada di lapisan tampilan.
- Lokasi default tabel adalah schema privat `app`. Hanya proyeksi notifikasi per pengguna yang perlu terekspos untuk Realtime. `auth.users` dimiliki Supabase. Jangan menyimpan ulang kata sandi atau rahasia MFA di tabel aplikasi.

## 2. Kamus tabel

### 2.1 Identitas, delegasi dan akses (F16, D14–D16)

| Tabel | Kolom utama selain ID dan waktu | Kunci dan aturan |
|---|---|---|
| `profiles` | auth_id uuid, username, display_name, status, discord_id?, discord_verified_at? | `auth_id` FK unik ke `auth.users.id`. Unik username tanpa membedakan kapital dan Discord ID terverifikasi. Nama pengguna tidak boleh menyerupai alamat email |
| `invitations` | email, token_hash, issued_by→profiles, expires_at, used_by→profiles?, used_at?, revoked_at? | U(token_hash). Konsumsi sekali secara atomik setelah validasi email dan masa aktif |
| `roles` | code, name, requires_mfa bool | U(code). Finance, Kepsek, Yayasan dan administrator wajib MFA |
| `permissions` | code, description | U(code). Data awal mengikuti kode matriks izin |
| `user_roles` | user_id→profiles, role_id→roles, granted_by→profiles, revoked_at? | Unik pasangan aktif pengguna dan peran. Simpan riwayat pencabutan |
| `role_permissions` | role_id→roles, permission_id→permissions | U(role_id,permission_id) |
| `delegations` | grant_id→user_roles, delegate_id→profiles, permission_id→permissions, starts_at, ends_at, limit_rp?, reason, revoked_at? | Awal sebelum akhir, orang berbeda, izin dan nominal tidak melampaui pemberi. Validasi ulang saat keputusan |

Gunakan ID profil yang sama untuk login Google dan username/email. Verifikasi ulang sebelum menautkan identitas. Pencabutan peran menonaktifkan delegasi efektifnya. Pejabat verifikasi pengganti menerima penugasan spesifik dan izin `refund.verify` sesuai F15, tanpa hak transfer tambahan.

### 2.2 Pengajuan dan keputusan (F01–F07, F15, F17)

| Tabel | Kolom utama selain ID dan waktu | Kunci dan aturan |
|---|---|---|
| `parties` | name, kind, owner_id→profiles? | Vendor, kontraktor atau pribadi. Identifikasi penerima manfaat Finance |
| `templates` | owner_id→profiles, family_id uuid, revision int, frequency, payload jsonb, approved_by→profiles?, approved_at?, favorite bool | U(family_id,revision). Versi disahkan tidak ditimpa. Frekuensi mingguan atau bulanan |
| `automation_rules` | grant_id→user_roles, stage, enabled bool | U(grant_id,stage). Pengaturan milik pemeriksa atau pemutus |
| `requests` | number?, kind, applicant_id→profiles, grant_id→user_roles, status, revision int, first_sent_at?, source_id→requests?, template_id→templates?, urgent bool, urgency_reason? | U(number). Nomor PJ/TB saat kirim pertama. Larang sumber sendiri. Alasan wajib untuk prioritas mendesak |
| `request_versions` | request_id→requests, revision int, title, reason?, activity_id→activities?, beneficiary_id→parties?, destination_id→accounts?, total_rp, activity_end?, transaction_on?, requested_month?, budget_snapshot_rp?, note? | U(request_id,revision). Versi dikirim dibekukan. Wajib alasan nonkosong untuk tambahan pagu. Simpan rincian penerima dan rekening yang disetujui sebagai snapshot terlindung |
| `request_items` | revision_id→request_versions, line_no int, item_id→items?, category_id→categories?, vendor_id→parties?, location_text?, target_id→locations?, description, requested_qty, allocated_qty, buy_qty, unit_price_rp, subtotal_rp, change_reason? | U(revision_id,line_no). Perubahan kuantitas beralasan. Target wajib untuk pembelian barang. Baris biaya nonbarang dapat memakai jumlah satu |
| `tasks` | revision_id→request_versions, stage, assignee_id→profiles, permission_id→permissions?, delegation_id→delegations?, state, assigned_at, due_at?, closed_at? | Tembusan bertipe `cc` tanpa hak keputusan. Satu tugas aktif per versi, tahap dan penerima |
| `decisions` | revision_id→request_versions, task_id→tasks?, stage, result, mode, grant_id→user_roles?, delegation_id→delegations?, rule_id→automation_rules?, reason?, checks jsonb, decided_at | U(task_id) untuk tugas tunggal. Maksimal satu keputusan final efektif per versi dan tahap. Simpan alasan dan hasil aturan otomatis |
| `status_events` | request_id→requests, seq int, from_state?, to_state, actor_id→profiles?, reason?, occurred_at | U(request_id,seq). Urutan tetap untuk timeline dan thread Discord |
| `attachments` | request_id→requests, uploaded_by→profiles, asset_id, public_id, resource_type, mime, size_bytes bigint, purpose, validation_state, asset_version | U(asset_id). Maksimal 10 MB, PDF/JPEG/PNG/WebP terverifikasi. Simpan identitas Cloudinary tanpa URL rahasia |
| `expense_reports` | revision_id→request_versions, actual_rp, due_on, submitted_at?, evidence_id→attachments?, state | U(revision_id). LPJ H+2 dan pengingat berdasarkan tanggal bisnis |

Setelah kedua tabel tersedia, pasang FK gabungan dari `requests(id,revision)` ke `request_versions(request_id,revision)` dengan `DEFERRABLE INITIALLY DEFERRED`. Buat draf dan versi awal dalam transaksi yang sama. FK `request_versions.request_id` menunjuk ke `requests.id`. Revisi menutup tugas lama. Referensi tugas, keputusan, baris, bukti dan pembayaran wajib berasal dari pengajuan yang sama. Bila ada beberapa bukti, gunakan beberapa baris `attachments` dengan `purpose` dan kaitkan ke kejadian terkait melalui `evidence_links`.

### 2.3 Anggaran dan tutup buku (F06, F08, F12)

| Tabel | Kolom utama selain ID dan waktu | Kunci dan aturan |
|---|---|---|
| `categories` | code, name | U(code) |
| `divisions` | code, name | U(code). Unit internal satu sekolah |
| `activities` | division_id→divisions?, code, name, starts_on?, ends_on? | U(code). Akhir tidak mendahului awal |
| `budget_periods` | month_start, state, topup_setting_rp, opened_at, closed_at?, closed_by→profiles? | U(month_start). Bawaan top-up Rp10.000.000. Kunci baris ini saat menghitung ketersediaan |
| `budget_plans` | period_id→budget_periods, division_id→divisions?, activity_id→activities?, category_id→categories?, planned_rp, alert_pct | RAB dan alokasi. Cegah duplikasi kombinasi termasuk dimensi kosong. Bukan penambah pagu |
| `budget_entries` | period_id→budget_periods, event_id→events, kind, delta_rp, business_on, payment_id→payments?, refund_id→refunds?, reverses_id→budget_entries?, reason? | U(event_id,kind,period_id). Satu rollover dan satu top-up awal per bulan. Koreksi bertanda dengan alasan |
| `budget_holds` | payment_id→payments, period_id→budget_periods, amount_rp, state, held_at, released_at?, reason? | Maksimal satu cadangan aktif per pembayaran. Tidak ada cadangan sebelum siap bayar |
| `period_closures` | period_id→budget_periods, closed_by→profiles, balance_rp, held_rp, summary jsonb, closed_at | U(period_id). Snapshot penutupan asli tidak diubah oleh koreksi |

`budget_entries` adalah sumber perhitungan saldo buku. Jenis positif meliputi `rollover`, `topup`, `increase`, `refund`. `expense` negatif. `adjustment` dan `carry_adjustment` dapat bertanda sesuai jurnal. Jangan menjumlahkan saldo penutup sebelumnya lagi jika sudah masuk sebagai rollover. Saldo tersedia = jumlah pergerakan buku periode berjalan dikurangi cadangan aktif yang masih mengikat. Cadangan `uncertain` lintas bulan tetap mengikat satu kali sampai transfer direkonsiliasi. Periode beban tidak berasal dari nomor atau tanggal kirim pengajuan.

### 2.4 Rekening, pembayaran dan jurnal (F03–F05, F14, F15)

| Tabel | Kolom utama selain ID dan waktu | Kunci dan aturan |
|---|---|---|
| `accounts` | code, kind, label, owner_id→parties?, bank_ref_encrypted?, masked_ref?, active bool | U(code). Jenis `school_main`, `sarpras`, `foundation`, `external`, `school_cash`. Kas tunai khusus alur kas yang diizinkan |
| `payments` | revision_id→request_versions, purpose, source_id→accounts, destination_id→accounts, approved_rp, actual_rp?, state, executor_id→profiles?, ready_at?, paid_at?, proof_id→attachments?, verified_by→profiles? | Sumber berbeda dari tujuan. Pisahkan top-up Sarpras dari pembayaran vendor. Larang CapEx melalui Sarpras |
| `payment_attempts` | payment_id→payments, attempt_no int, operation_key, state, started_at, ended_at?, external_ref? | U(operation_key), U(payment_id,attempt_no). Satu percobaan berjalan atau tidak pasti per pembayaran dan maksimum satu keberhasilan |
| `cash_holds` | payment_id→payments, account_id→accounts, amount_rp, state, held_at, released_at? | Satu alokasi aktif per pembayaran. Hitung juga kas untuk CapEx dan transfer internal |
| `payment_lines` | payment_id→payments, line_id→request_items, amount_rp | U(payment_id,line_id). Total alokasi sesuai pembayaran. Tidak mengalokasikan transfer internal sebagai pembelian kedua |
| `refunds` | request_id→requests, origin_id→payments, expected_rp, state, reason, opened_at | U(request_id). Permintaan refund memiliki `source_id` ke pengajuan asal. Satu refund parsial terbuka per pembayaran dan alasan |
| `refund_lines` | refund_id→refunds, payment_line_id→payment_lines, pending_qty?, settled_qty?, amount_rp | U(refund_id,payment_line_id). Mutakhirkan selisih per item tanpa mengulang nominal lama |
| `refund_receipts` | refund_id→refunds, method, account_id→accounts, amount_rp, returned_on, reference, proof_id→attachments, received_by→profiles?, verified_by→profiles?, verified_at?, bank_line_id→bank_lines? | U(account_id,reference), U(bank_line_id). `cash` wajib kuitansi dan penerima kas. `transfer` wajib bukti mutasi. Izinkan cicilan terverifikasi |
| `cash_entries` | event_id→events, account_id→accounts, delta_rp, business_on, payment_id→payments?, receipt_id→refund_receipts?, kind | U(event_id,account_id,kind). Saldo awal, pemasukan, pengeluaran dan penyesuaian. Transfer internal berpasangan |
| `bank_imports` | account_id→accounts, imported_by→profiles, file_digest, state, imported_at | U(account_id,file_digest). Validasi CSV/Excel sebelum posting |
| `bank_lines` | import_id→bank_imports, account_id→accounts, bank_ref?, posted_on, delta_rp, fingerprint, matched_id→cash_entries?, state | Unik referensi bank jika andal per rekening. Indeks fingerprint untuk tinjauan duplikat lintas berkas. Nominal dan tanggal yang sama saja tidak cukup untuk menghapus baris |
| `ledger_accounts` | code, name, kind | U(code). Daftar akun pembukuan terpisah dari rekening bank |
| `journals` | event_id→events, period_id→budget_periods, posted_on, kind, corrects_id→journals?, reason?, posted_by→profiles? | U(event_id,kind). Koreksi tertaut tanpa menimpa jurnal asal |
| `journal_lines` | journal_id→journals, line_no int, ledger_id→ledger_accounts, debit_rp, credit_rp | U(journal_id,line_no). Tepat satu sisi positif dan sisi lain nol. Total debit sama dengan kredit saat commit |

### 2.5 Persediaan dan aset (F02, F04, F13)

| Tabel | Kolom utama selain ID dan waktu | Kunci dan aturan |
|---|---|---|
| `items` | sku, name, kind, unit, category_id→categories?, min_qty | U(sku). `consumable` atau `fixed_asset` |
| `locations` | code, name, parent_id→locations? | U(code). Cegah siklus lokasi |
| `stock_balances` | item_id→items, location_id→locations, on_hand, reserved | U(item_id,location_id). `0 ≤ reserved ≤ on_hand`. Proyeksi yang dapat direkonsiliasi |
| `stock_allocations` | line_id→request_items, balance_id→stock_balances, qty, state | Satu alokasi aktif per baris dan lokasi. Lepaskan saat dibatalkan atau diserahkan |
| `receipts` | revision_id→request_versions, event_id→events, receiver_id→profiles, kind, received_at, proof_id→attachments? | U(event_id). Bukti penerimaan lengkap, parsial, serah terima gudang atau progres proyek |
| `receipt_lines` | receipt_id→receipts, line_id→request_items, source, qty, value_rp | U(receipt_id,line_id,source). Bedakan barang pembelian dan stok gudang |
| `stock_moves` | event_id→events, balance_id→stock_balances, line_id→request_items?, receipt_line_id→receipt_lines?, kind, delta_qty, reason? | Unik per kejadian, posisi stok, baris dan jenis termasuk nilai NULL. Transfer lokasi memiliki dua sisi |
| `assets` | tag, item_id→items, location_id→locations, custodian_id→profiles?, condition, receipt_line_id→receipt_lines? | U(tag). Satu identitas per aset, dapat dipakai untuk QR |
| `asset_history` | asset_id→assets, event_id→events, location_id→locations, custodian_id→profiles?, condition | U(asset_id,event_id). Riwayat perubahan lokasi, kondisi dan penanggung jawab |
| `stock_counts` | balance_id→stock_balances, counted_by→profiles, counted_at, expected_qty, counted_qty, adjustment_id→stock_moves? | Hasil opname yang berbeda membutuhkan alasan koreksi dan referensi pergerakan |

### 2.6 Audit, pengiriman dan integrasi (F09–F11)

| Tabel | Kolom utama selain ID dan waktu | Kunci dan aturan |
|---|---|---|
| `events` | operation_key, kind, request_id→requests?, status_id→status_events?, actor_id→profiles?, grant_id→user_roles?, delegation_id→delegations?, key_id→api_keys?, occurred_at, reason?, changes jsonb | U(operation_key). Catatan audit append-only untuk aksi pengguna, sistem atau integrasi. Redaksi data sensitif |
| `evidence_links` | event_id→events, attachment_id→attachments | U(event_id,attachment_id). Cek pengajuan terkait sebelum menautkan bukti |
| `notifications` | event_id→events, user_id→profiles, kind, summary, read_at? | U(event_id,user_id,kind). Proyeksi aman untuk penerima dan Realtime |
| `push_subscriptions` | user_id→profiles, endpoint_digest, subscription_encrypted, disabled_at? | Satu pemilik aktif per endpoint. Cabut saat keluar atau ganti akun |
| `discord_threads` | request_id→requests, channel_id, message_id?, thread_id?, state | U(request_id), U(message_id), U(thread_id). ID Discord sebagai teks |
| `outbox` | event_id→events, channel, destination_key, state, attempts int, next_at, lease_until?, provider_ref?, error_code? | U(event_id,channel,destination_key). Referensi tujuan internal tanpa menyimpan isi DM di log |
| `api_clients` | name, active bool, managed_by→profiles | U(name). Satu sistem dapat memiliki beberapa kunci selama rotasi |
| `api_keys` | client_id→api_clients, prefix, secret_hash, scopes jsonb, issued_by→profiles, expires_at, revoked_at?, last_used_at? | U(secret_hash). Rahasia lengkap hanya saat penerbitan. Izin dibatasi per aksi dan data |
| `idempotency_keys` | principal, operation, key, payload_digest, event_id→events?, result_ref?, expires_at | U(principal,operation,key). Permintaan dengan isi berbeda untuk kunci sama ditolak |
| `job_runs` | job_name, window_key, state, lease_until?, completed_at?, error_code? | U(job_name,window_key). Jendela berdasarkan periode atau slot penjadwalan. Pekerjaan dapat dilanjutkan setelah klaim habis |

## 3. Status dan batas transisi

| Domain | Nilai yang direncanakan | Aturan |
|---|---|---|
| Jenis pengajuan | `goods`, `funding`, `advance`, `reimbursement`, `internal_transfer`, `capex_goods`, `capex_service`, `refund`, `budget_increase` | Tetapkan hak pembuatan menurut jenis. Tolak perubahan jenis setelah dikirim |
| Pengajuan | `draft`, `submitted`, `technical`, `review`, `revision`, `approved`, `waiting_budget`, `waiting_cash`, `ready`, `paying`, `reconciling`, `awaiting_receipt`, `partial`, `awaiting_report`, `awaiting_refund`, `syncing`, `completed`, `rejected`, `cancelled` | Ringkasan tampilan. Tugas pembayaran, penerimaan dan refund menyimpan keadaan mandiri saat paralel |
| Keputusan | `approve`, `reject`, `revise` dengan mode `manual`, `combined`, `recurring` | `combined` hanya teknis D4/F04. Keputusan tambahan pagu dan transaksi pribadi Finance manual |
| Pembayaran | `pending`, `waiting_budget`, `waiting_cash`, `ready`, `processing`, `uncertain`, `paid`, `failed`, `cancelled` | `uncertain` menahan cadangan dan mencegah percobaan baru |
| Cadangan | `active`, `uncertain`, `consumed`, `released` | Unik aktif mencakup `active` dan `uncertain` |
| Periode | `opening`, `open`, `closing`, `closed` | Satu periode operasional terbuka. Koreksi historis terpisah dari snapshot |
| Refund | `pending`, `partial`, `verified`, `settled_by_goods`, `cancelled` | Sisa dibayar atau diselesaikan lewat barang susulan sebelum penutupan |
| Antrean | `pending`, `claimed`, `sent`, `retry`, `reconcile`, `failed` | Jika respons penyedia hilang, rekonsiliasi sebelum pengiriman ulang |

## 4. Transaksi dan penguncian

Setiap operasi bisnis mengikat pelaku, versi dan kunci idempotensi. Buka transaksi singkat, kunci baris dengan `FOR UPDATE` dalam urutan yang sama untuk semua operasi, lalu periksa ulang izin dan status. Urutan yang diusulkan ialah periode menurut tanggal, pengajuan menurut ID, pembayaran, rekening, posisi stok dan refund. Kunci kumpulan sejenis berdasarkan ID terurut. Simpan perubahan, audit dan antrean sebelum commit. Hubungi layanan luar setelah commit. Ulangi transaksi yang mengalami konflik sementara dengan kunci yang sama dan batas percobaan.

1. **Pengajuan dan persetujuan.** Kunci versi dan tugas, hitung total dari baris, uji ambang Rp1 juta, delegasi, D4, D5, D18 dan D19. Simpan keputusan dan tutup tugas. Belum ada cadangan. Untuk nominal naik, buat versi dan keputusan baru. Penurunan realisasi melepaskan selisih.
2. **Siap bayar.** Kunci periode berjalan dan sumber dana, lalu hitung ulang saldo tersedia. Bila pagu kurang, simpan `waiting_budget` tanpa cadangan. Bila hanya saldo sumber kurang, gunakan `waiting_cash`. Saat cukup, buat `cash_holds` dan, khusus beban operasional eksternal, `budget_holds` sekaligus. Tidak ada penetapan periode dari tanggal kirim.
3. **Pembayaran.** Proses transfer berlangsung di luar transaksi database. Jika sukses, simpan pembayaran, mutasi kas dan debit anggaran sekali serta konsumsi cadangan. Ketika hasil belum pasti, jangan membayar ulang. Kegagalan pasti atau pembatalan sebelum eksekusi melepaskan cadangan. Konfirmasi akhir melengkapi jurnal tanpa debit kedua.
4. **Penerimaan.** Kunci item dan posisi stok. Validasi jumlah yang diterima ditambah jumlah yang telah direfund tidak melebihi jumlah dibeli. Catat stok masuk baru dan stok keluar saat diserahkan. Penerimaan parsial langsung membuka atau memperbarui refund senilai `max(0, nilai dibayar − nilai diterima kumulatif − pengembalian terverifikasi)`. Gunakan nilai alokasi aktual per item. Jika barang menyusul, sesuaikan sisa tertunda.
5. **Refund.** Cocokkan bukti, pengembali, verifikator dan sisa terbayar. Terapkan D19 untuk Finance tunggal. Catat kas pada `returned_on`. Gunakan satu kejadian unik per penerimaan dana. Kredit anggaran bulan pengembalian dibatasi oleh beban operasional yang belum dipulihkan. CapEx, transfer internal dan setoran kas berikutnya berdampak nol pada pagu.
6. **Tutup bulan.** Bekukan periode selama rekonsiliasi. Lepas cadangan yang belum dieksekusi, periksa kembali pada periode baru dan bawa cadangan transfer tidak pasti hanya sekali. Gunakan penanda unik untuk snapshot, rollover dan top-up. Evaluasi ulang pengajuan tertunda setelah commit. Koreksi yang merujuk periode tertutup mempertahankan snapshot dan meneruskan selisih saldo bawaan satu kali per periode terdampak.

Terapkan validasi lintas baris melalui transaksi terkontrol dan constraint trigger yang ditangguhkan bila perlu, khususnya keseimbangan jurnal, kecocokan pembayaran dan total refund. `CHECK` digunakan untuk batas satu baris. Jangan mengandalkan pemeriksaan UI untuk aturan finansial.

## 5. Indeks dan RLS

Tambahkan indeks FK yang sering dipakai untuk join dan pencarian setelah mengecek indeks unik yang sudah ada. Kandidat awal berikut perlu diukur dengan data uji.

| Akses | Indeks usulan |
|---|---|
| Daftar dan antrean | `requests(applicant_id,created_at DESC,id)`, `tasks(assignee_id,state,due_at)`, `payments(state,ready_at)` |
| Pemecahan tujuh hari | `request_versions(activity_id,created_at)`, `request_items(vendor_id,revision_id)`, `requests(first_sent_at)` dengan penyaringan tanggal kirim dan versi aktif |
| Saldo dan pencocokan | `budget_entries(period_id,business_on)`, `cash_entries(account_id,business_on)`, `bank_lines(account_id,fingerprint)`, `refund_receipts(returned_on)` |
| Stok dan audit | `stock_moves(balance_id,created_at)`, `events(request_id,occurred_at)`, `events(actor_id,occurred_at)` |
| Notifikasi | `notifications(user_id,created_at DESC)` khusus belum dibaca, `outbox(next_at,id)` untuk pending/retry dan `outbox(lease_until)` untuk klaim aktif |

**Hak akses.** Cabut akses langsung `anon` dan `authenticated` ke schema privat. Aktifkan RLS pada tabel terekspos. Default tanpa kebijakan yang cocok adalah penolakan. Jika `notifications` dipublikasikan melalui Realtime, tempatkan tabel aman tersebut pada schema terekspos dengan kebijakan SELECT hanya untuk profil aktif yang `auth_id = auth.uid()` dan `id = notifications.user_id`. Gunakan fungsi pemetaan terbatas dengan jalur schema tetap bila diperlukan. Perubahan status baca melalui Hono dibatasi ke pemilik. Jangan publikasikan antrean, audit, kunci, data rekening atau payload keuangan.

| Identitas | Batas operasi |
|---|---|
| Browser | Baca notifikasi sendiri melalui RLS. Muat data bisnis melalui Hono dengan sesi sah |
| Hono | Koneksi khusus tanpa kepemilikan schema. Periksa izin per objek, MFA, peran aktif, penugasan dan konflik dalam setiap operasi. Jangan mengasumsikan identitas koneksi Drizzle sama dengan pengguna |
| API eksternal | Hono memeriksa hash, cakupan dan status kunci. CRUD draf serta data induk yang diizinkan. Tidak ada penulisan saldo, keputusan, jurnal atau audit langsung |
| Pekerja terjadwal | Klaim antrean dengan `FOR UPDATE SKIP LOCKED` dan masa klaim terbatas. Hak hanya sesuai operasi terjadwal. Jangan gunakan mekanisme lewati kunci untuk validasi saldo |
| Migrasi | Identitas terpisah untuk DDL, kebijakan RLS, indeks dan data awal. Tidak dipakai pada permintaan rutin |

## 6. Urutan implementasi dan pembuktian

1. Buat schema privat, identitas, peran dan 36 izin dari matriks. Tambahkan master, pengajuan, versi, penugasan dan bukti. Bangun tabel dulu dan pasang FK yang saling bergantung dalam migrasi yang sama sebelum menerima trafik.
2. Tambahkan anggaran, Finance dan inventori, lalu audit, idempotensi, integrasi, notifikasi serta klaim pekerjaan. Tambahkan constraint lintas modul, indeks, kebijakan dan hak akses. Periksa migrasi Drizzle yang dihasilkan termasuk SQL khusus PostgreSQL.
3. Untuk **Vercel Free (Hobby)** gunakan koneksi terkelola yang cocok untuk fungsi singkat, paginasi dengan kursor dan permintaan terkelompok. Supabase Cron memeriksa antrean sebelum memicu Hono. Simpan berkas di Cloudinary, tanpa mengalirkan unggahan 10 MB melalui fungsi Vercel. Jalankan migrasi dari proses rilis terpisah.
4. Uji pada database kosong dan salinan data sintetis. Verifikasi akses silang pengguna ditolak, duplikasi permintaan tidak menggandakan saldo, dua pembayaran berebut pagu hanya mendapat satu cadangan, dan rollover yang dijalankan dua kali tetap satu kali. Uji pembelian Rp1 juta, penerimaan Rp900 ribu serta pengembalian Rp100 ribu Februari yang diverifikasi Maret. Harapkan satu kredit Februari. Uji lagi dengan CapEx dan transfer internal, keduanya tanpa kredit anggaran.
5. Cocokkan jurnal seimbang, saldo kas, cadangan dan pergerakan stok saat pemulihan backup. Ukur rencana kueri daftar tugas sesuai target PRD. Durasi, batas koneksi dan retensi harus mengikuti lingkungan yang benar-benar tersedia.
