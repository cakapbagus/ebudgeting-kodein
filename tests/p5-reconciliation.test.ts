import { describe, expect, it } from 'bun:test';
import { FinanceService } from '@server/modules/finance';
import { ReconciliationService } from '@server/modules/reconciliation';

describe('P5 Rekonsiliasi, Jurnal Koreksi D17 & Tutup Buku', () => {
  it('Impor CSV duplikat terdeteksi tanpa menggandakan baris', () => {
    const fin = new FinanceService();
    const rec = new ReconciliationService(fin);
    const csv = 'date,ref,delta\n2027-01-05,REF-1,-500000\n2027-01-06,REF-2,100000';

    const first = rec.importBankCsv({ accountId: 'acc-school-main', csvContent: csv });
    expect(first.duplicate).toBe(false);
    expect(first.importedCount).toBe(2);

    const second = rec.importBankCsv({ accountId: 'acc-school-main', csvContent: csv });
    expect(second.duplicate).toBe(true);
    expect(second.importedCount).toBe(0);
  });

  it('Jurnal tidak seimbang ditolak; D17 koreksi mempertahankan jurnal asli dan snapshot tutup buku', () => {
    const fin = new FinanceService();
    fin.openPeriod('2027-01-01', undefined, 10_000_000n);
    const rec = new ReconciliationService(fin);

    // Tidak seimbang -> ditolak
    expect(
      rec.postJournal({
        periodMonthStart: '2027-01-01',
        postedOn: '2027-01-10',
        postedBy: 'u-finance-1',
        kind: 'standard',
        lines: [
          { ledgerCode: '5101', debitRp: 500_000n, creditRp: 0n },
          { ledgerCode: '1101', debitRp: 0n, creditRp: 400_000n },
        ],
      }).error,
    ).toContain('sama dengan');

    const orig = rec.postJournal({
      periodMonthStart: '2027-01-01',
      postedOn: '2027-01-10',
      postedBy: 'u-finance-1',
      kind: 'standard',
      lines: [
        { ledgerCode: '5101', debitRp: 500_000n, creditRp: 0n },
        { ledgerCode: '1101', debitRp: 0n, creditRp: 500_000n },
      ],
    }).journal!;

    const snap1 = rec.closePeriod('2027-01-01', 'u-finance-1').snapshot!;
    const snap2 = rec.closePeriod('2027-01-01', 'u-finance-1').snapshot!;
    expect(snap1.closedAt).toBe(snap2.closedAt);

    // D17: Jurnal koreksi tertaut tanpa menimpa jurnal asli
    const corr = rec.postJournal({
      periodMonthStart: '2027-01-01',
      postedOn: '2027-02-02',
      postedBy: 'u-finance-1',
      kind: 'correction',
      correctsId: orig.id,
      reason: 'Koreksi salah kode beban setelah tutup buku',
      lines: [
        { ledgerCode: '5102', debitRp: 500_000n, creditRp: 0n },
        { ledgerCode: '5101', debitRp: 0n, creditRp: 500_000n },
      ],
    }).journal!;

    expect(corr.correctsId).toBe(orig.id);
    expect(rec.journals.get(orig.id)?.lines[0]?.ledgerCode).toBe('5101');
  });
});
