# ERD anggaran sekolah

Draf 1.0 • Pendamping [skema PostgreSQL](./database-schema.md) dan [arsitektur](./architecture.md) • Acuan [PRD 1.7](./prd.md)

Setiap diagram menampilkan relasi utama dalam satu alur. Entitas yang berulang di beberapa diagram menunjuk tabel yang sama. Label di sisi relasi adalah nama foreign key pada tabel anak. `||` berarti tepat satu, `o|` atau `|o` berarti nol atau satu, `o{` berarti nol atau banyak. FK audit, pelaku tambahan dan beberapa referensi silang dirinci dalam kamus tabel. `auth_users` mewakili tabel eksternal `auth.users` milik Supabase.

## 1. Identitas dan delegasi

```mermaid
erDiagram
    auth_users ||--o| profiles : auth_id
    profiles ||--o{ invitations : issued_by
    profiles |o--o{ invitations : used_by
    profiles ||--o{ user_roles : user_id
    roles ||--o{ user_roles : role_id
    roles ||--o{ role_permissions : role_id
    permissions ||--o{ role_permissions : permission_id
    user_roles ||--o{ delegations : grant_id
    profiles ||--o{ delegations : delegate_id
    permissions ||--o{ delegations : permission_id
    user_roles ||--o{ automation_rules : grant_id
```

Satu identitas dapat memegang beberapa peran. Simpan penugasan lama ketika akses dicabut agar pemeriksa dapat menelusuri keputusan terdahulu. Delegasi dibatasi oleh peran pemberi dan waktu berlaku.

## 2. Pengajuan, versi dan keputusan

```mermaid
erDiagram
    profiles ||--o{ templates : owner_id
    templates |o--o{ requests : template_id
    profiles ||--o{ requests : applicant_id
    user_roles ||--o{ requests : grant_id
    requests |o--o{ requests : source_id
    requests ||--|{ request_versions : request_id
    request_versions ||--o{ request_items : revision_id
    activities |o--o{ request_versions : activity_id
    parties |o--o{ request_versions : beneficiary_id
    parties |o--o{ request_items : vendor_id
    accounts |o--o{ request_versions : destination_id
    requests ||--o{ status_events : request_id
    requests ||--o{ attachments : request_id
    request_versions ||--o| expense_reports : revision_id
```

```mermaid
erDiagram
    request_versions ||--o{ tasks : revision_id
    profiles ||--o{ tasks : assignee_id
    permissions |o--o{ tasks : permission_id
    delegations |o--o{ tasks : delegation_id
    request_versions ||--o{ decisions : revision_id
    tasks |o--o| decisions : task_id
    user_roles |o--o{ decisions : grant_id
    automation_rules |o--o{ decisions : rule_id
    delegations |o--o{ decisions : delegation_id
```

Keputusan mengacu ke versi yang dinilai. Pengajuan gabungan Sarpras atau Finance dapat memiliki keputusan teknis tanpa tugas manual. Tembusan tidak memperoleh keputusan. Tanggal kirim tetap tersedia untuk riwayat meskipun baru ada dana bulan berikutnya.

## 3. Anggaran, alokasi dan periode

```mermaid
erDiagram
    divisions |o--o{ activities : division_id
    activities |o--o{ budget_plans : activity_id
    divisions |o--o{ budget_plans : division_id
    categories |o--o{ budget_plans : category_id
    budget_periods ||--o{ budget_plans : period_id
    budget_periods ||--o| period_closures : period_id
    budget_periods ||--o{ budget_holds : period_id
    payments ||--o{ budget_holds : payment_id
    budget_periods ||--o{ budget_entries : period_id
    events ||--o{ budget_entries : event_id
    payments |o--o{ budget_entries : payment_id
    refunds |o--o{ budget_entries : refund_id
    budget_entries |o--o{ budget_entries : reverses_id
```

Satu pembayaran dapat mempunyai beberapa riwayat cadangan, dengan maksimum satu yang masih mengikat. Pembayaran operasional memakai periode ketika dana siap dicadangkan dan tanggal aktual saat direalisasi. Cadangan yang belum dieksekusi saat pergantian bulan mengikuti bagian 2.4 PRD. RAB divisi dan kegiatan tidak menambah pagu sekolah.

## 4. Pembayaran dan pengembalian

```mermaid
erDiagram
    parties |o--o{ accounts : owner_id
    request_versions ||--o{ payments : revision_id
    accounts ||--o{ payments : source_id
    accounts ||--o{ payments : destination_id
    profiles |o--o{ payments : executor_id
    payments ||--o{ payment_attempts : payment_id
    payments ||--o{ cash_holds : payment_id
    accounts ||--o{ cash_holds : account_id
    payments ||--o{ payment_lines : payment_id
    request_items ||--o{ payment_lines : line_id
```

```mermaid
erDiagram
    requests ||--o| refunds : request_id
    payments ||--o{ refunds : origin_id
    refunds ||--o{ refund_lines : refund_id
    payment_lines ||--o{ refund_lines : payment_line_id
    refunds ||--o{ refund_receipts : refund_id
    accounts ||--o{ refund_receipts : account_id
    attachments ||--o{ refund_receipts : proof_id
    bank_lines |o--o| refund_receipts : bank_line_id
    profiles |o--o{ refund_receipts : verified_by
    refund_receipts |o--o{ cash_entries : receipt_id
```

`refunds.request_id` menghubungkan formulir refund, sedangkan `origin_id` menunjuk pembayaran yang menimbulkan selisih. Untuk refund tunai, bukti utamanya kuitansi. Untuk transfer, cocokkan mutasi. Hanya pengembalian terverifikasi atas beban yang memenuhi D1 memulihkan pagu pada bulan uang dikembalikan.

## 5. Kas, rekonsiliasi dan jurnal

```mermaid
erDiagram
    accounts ||--o{ cash_entries : account_id
    payments |o--o{ cash_entries : payment_id
    events ||--o{ cash_entries : event_id
    accounts ||--o{ bank_imports : account_id
    bank_imports ||--o{ bank_lines : import_id
    accounts ||--o{ bank_lines : account_id
    cash_entries |o--o{ bank_lines : matched_id
    events ||--o{ journals : event_id
    budget_periods ||--o{ journals : period_id
    journals |o--o{ journals : corrects_id
    journals ||--|{ journal_lines : journal_id
    ledger_accounts ||--o{ journal_lines : ledger_id
```

Peristiwa bisnis mengikat pergerakan kas, anggaran dan jurnal. Setiap jurnal yang dibukukan memerlukan sedikitnya dua baris dan total debit sama dengan kredit. Impor ulang bukti bank tidak membuat pengeluaran baru.

## 6. Penerimaan, stok dan aset

```mermaid
erDiagram
    categories |o--o{ items : category_id
    locations |o--o{ locations : parent_id
    items ||--o{ stock_balances : item_id
    locations ||--o{ stock_balances : location_id
    items |o--o{ request_items : item_id
    locations |o--o{ request_items : target_id
    request_items ||--o{ stock_allocations : line_id
    stock_balances ||--o{ stock_allocations : balance_id
    request_versions ||--o{ receipts : revision_id
    events ||--o| receipts : event_id
    receipts ||--o{ receipt_lines : receipt_id
    request_items ||--o{ receipt_lines : line_id
    receipt_lines |o--o{ stock_moves : receipt_line_id
    stock_balances ||--o{ stock_moves : balance_id
    stock_balances ||--o{ stock_counts : balance_id
    stock_moves |o--o{ stock_counts : adjustment_id
```

```mermaid
erDiagram
    items ||--o{ assets : item_id
    locations ||--o{ assets : location_id
    profiles |o--o{ assets : custodian_id
    receipt_lines |o--o{ assets : receipt_line_id
    assets ||--o{ asset_history : asset_id
    events ||--o{ asset_history : event_id
    locations ||--o{ asset_history : location_id
    profiles |o--o{ asset_history : custodian_id
```

Gunakan `request_items` sebagai penghubung alokasi stok, penerimaan dan nilai pembayaran. Hitung total setiap kelompok secara terpisah sebelum menggabungkan hasilnya. Menggabungkan beberapa penerimaan dan beberapa pembayaran langsung pada baris barang yang sama dapat menggandakan nilai laporan.

## 7. Integrasi, audit dan pengiriman

```mermaid
erDiagram
    profiles ||--o{ api_clients : managed_by
    api_clients ||--o{ api_keys : client_id
    api_keys |o--o{ events : key_id
    profiles |o--o{ events : actor_id
    user_roles |o--o{ events : grant_id
    requests |o--o{ events : request_id
    status_events |o--o{ events : status_id
    events |o--o{ idempotency_keys : event_id
    events ||--o{ evidence_links : event_id
    attachments ||--o{ evidence_links : attachment_id
    events ||--o{ notifications : event_id
    profiles ||--o{ notifications : user_id
    profiles ||--o{ push_subscriptions : user_id
    requests ||--o| discord_threads : request_id
    events ||--o{ outbox : event_id
    job_runs {
        uuid id PK
        text job_name
        text window_key
        text state
    }
```

`job_runs` berdiri sendiri untuk mengunci satu jendela pekerjaan terjadwal. Satu proses dapat menangani banyak kejadian dan satu kejadian dapat dicoba ulang oleh beberapa proses. Hubungan operasional tersebut tidak memerlukan FK satu-ke-satu. `outbox` menyimpan tujuan pengiriman terpisah untuk setiap kejadian agar kegagalan DM tidak mengulang pesan grup.

## 8. Relasi pelaku dan bukti lintas modul

```mermaid
erDiagram
    profiles ||--o{ user_roles : granted_by
    profiles |o--o{ parties : owner_id
    profiles |o--o{ templates : approved_by
    profiles |o--o{ status_events : actor_id
    profiles ||--o{ attachments : uploaded_by
    profiles ||--o{ api_keys : issued_by
    delegations |o--o{ events : delegation_id
    categories |o--o{ request_items : category_id
```

```mermaid
erDiagram
    profiles |o--o{ budget_periods : closed_by
    profiles ||--o{ period_closures : closed_by
    profiles |o--o{ payments : verified_by
    profiles |o--o{ refund_receipts : received_by
    profiles ||--o{ bank_imports : imported_by
    profiles |o--o{ journals : posted_by
    profiles ||--o{ receipts : receiver_id
    profiles ||--o{ stock_counts : counted_by
    attachments |o--o{ expense_reports : evidence_id
    attachments |o--o{ payments : proof_id
    attachments |o--o{ receipts : proof_id
    events ||--o{ stock_moves : event_id
    request_items |o--o{ stock_moves : line_id
```

FK yang opsional saat pembuatan tetap dapat diwajibkan oleh status berikutnya. Contohnya, pembayaran yang belum dimulai belum memiliki bukti. Saat menyelesaikan pembayaran, cocokkan bukti dan petugas berwenang dengan aturan F15. Referensi gabungan versi aktif dijelaskan dalam bagian 2.2 skema.
