import { describe, expect, it } from 'bun:test';
import { FinanceService } from '@server/modules/finance';

describe('P3 Anggaran, Kas, Siap Bayar (D2/D7/D8/D9/D10/D19)', () => {
  it('D2/D7/D10: Pengajuan Desember Rp950rb saat pagu Rp900rb -> menunggu, lanjut Januari tanpa potong ganda', () => {
    const svc = new FinanceService();
    svc.seedDefaultAccounts();
    svc.openPeriod('2026-12-01', undefined, 900_000n);

    const decPrep = svc.preparePayment({
      requestId: 'req-dec-1',
      kind: 'funding',
      sourceAccountId: 'acc-school-main',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 950_000n,
      currentMonthStart: '2026-12-01',
    });
    expect(decPrep.payment?.state).toBe('waiting_budget');
    expect(svc.periods.get('2026-12-01')?.heldRp).toBe(0n);

    // Awal Januari: rollover 900rb + auto top-up 10jt = 10.9jt
    const jan = svc.openPeriod('2027-01-01', '2026-12-01', 10_000_000n);
    expect(jan.bookBalanceRp).toBe(10_900_000n);

    // Periksa ulang dengan ID sama di Januari
    const janPrep = svc.preparePayment({
      requestId: 'req-dec-1',
      kind: 'funding',
      sourceAccountId: 'acc-school-main',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 950_000n,
      currentMonthStart: '2027-01-01',
    });
    expect(janPrep.payment?.state).toBe('ready');
    expect(svc.getAvailableBudget('2027-01-01')).toBe(9_950_000n);

    // Bayar -> cadangan jadi realisasi sekali, sisa tersedia tetap 9.950.000
    svc.startPayment(janPrep.payment!.id, 'u-finance-1');
    const paid = svc.recordPaymentResult({
      paymentId: janPrep.payment!.id,
      outcome: 'paid',
      actualRp: 950_000n,
      paidOn: '2027-01-02',
    });
    expect(paid.payment?.state).toBe('paid');
    expect(svc.getAvailableBudget('2027-01-01')).toBe(9_950_000n);
    expect(jan.heldRp).toBe(0n);
  });

  it('Dua pembayaran berebut sisa pagu hanya meloloskan satu cadangan; CapEx tolak rekening Sarpras', () => {
    const svc = new FinanceService();
    svc.seedDefaultAccounts();
    svc.openPeriod('2027-01-01', undefined, 1_000_000n);

    const p1 = svc.preparePayment({
      requestId: 'req-a',
      kind: 'funding',
      sourceAccountId: 'acc-school-main',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 800_000n,
      currentMonthStart: '2027-01-01',
    });
    const p2 = svc.preparePayment({
      requestId: 'req-b',
      kind: 'funding',
      sourceAccountId: 'acc-school-main',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 500_000n,
      currentMonthStart: '2027-01-01',
    });
    expect(p1.payment?.state).toBe('ready');
    expect(p2.payment?.state).toBe('waiting_budget');

    const badCapex = svc.preparePayment({
      requestId: 'req-capex',
      kind: 'capex_goods',
      sourceAccountId: 'acc-sarpras',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 500_000n,
      currentMonthStart: '2027-01-01',
    });
    expect(badCapex.error).toContain('dilarang');
  });

  it('D8, D9, Uncertain & D19: Harga turun lepas selisih, harga naik ditolak, uncertain tahan dana, verifikasi pribadi independen', () => {
    const svc = new FinanceService();
    svc.seedDefaultAccounts();
    svc.openPeriod('2027-01-01', undefined, 5_000_000n);

    const p = svc.preparePayment({
      requestId: 'req-d8',
      kind: 'reimbursement',
      sourceAccountId: 'acc-school-main',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 950_000n,
      currentMonthStart: '2027-01-01',
      isPersonalFinance: true,
    }).payment!;

    svc.startPayment(p.id, 'u-finance-1');

    // Harga naik ditolak (D8)
    expect(
      svc.recordPaymentResult({ paymentId: p.id, outcome: 'paid', actualRp: 1_100_000n }).error,
    ).toContain('persetujuan ulang');

    // Hasil uncertain menahan cadangan & memblokir start ulang
    svc.recordPaymentResult({ paymentId: p.id, outcome: 'uncertain' });
    expect(svc.startPayment(p.id, 'u-finance-1').error).toContain('rekonsiliasi');

    // Harga turun Rp900.000 melepas selisih Rp50.000
    svc.recordPaymentResult({
      paymentId: p.id,
      outcome: 'paid',
      actualRp: 900_000n,
      paidOn: '2027-01-05',
    });
    expect(svc.getAvailableBudget('2027-01-01')).toBe(4_100_000n);

    // D19: Finance tunggal tidak boleh verifikasi bukti pribadi sendiri, approver boleh
    expect(svc.verifyPersonalFinanceProof(p.id, 'u-finance-1').error).toBeDefined();
    expect(svc.verifyPersonalFinanceProof(p.id, 'u-kepsek-1').payment?.personalVerifiedBy).toBe(
      'u-kepsek-1',
    );
  });
});
