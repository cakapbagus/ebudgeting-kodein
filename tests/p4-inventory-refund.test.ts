import { describe, expect, it } from 'bun:test';
import { FinanceService } from '@server/modules/finance';
import { InventoryRefundService } from '@server/modules/inventory-refund';

describe('P4 Inventori, Penerimaan Parsial & Refund Lintas Bulan (D1/D11/D12/D19)', () => {
  it('D11/D12: Bayar 10 unit Jan, terima 7 + 2 susulan -> refund Rp100rb kembali 28 Feb verifikasi 1 Mar -> kredit Februari', () => {
    const fin = new FinanceService();
    fin.seedDefaultAccounts();
    fin.openPeriod('2027-01-01', undefined, 10_000_000n);
    fin.openPeriod('2027-02-01', undefined, 10_000_000n);
    fin.openPeriod('2027-03-01', undefined, 10_000_000n);

    const inv = new InventoryRefundService(fin);

    // Bayar 10 unit x Rp100.000 = Rp1.000.000 di Januari
    const p = fin.preparePayment({
      requestId: 'req-meja',
      kind: 'goods',
      sourceAccountId: 'acc-sarpras',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 1_000_000n,
      currentMonthStart: '2027-01-01',
    }).payment!;
    fin.startPayment(p.id, 'u-sarpras-1');
    fin.recordPaymentResult({
      paymentId: p.id,
      outcome: 'paid',
      actualRp: 1_000_000n,
      paidOn: '2027-01-15',
    });

    // Terima 7 unit & langsung serahkan ke pengaju (D12)
    const r1 = inv.recordReceipt({
      eventKey: 'evt-rcpt-1',
      paymentId: p.id,
      itemId: 'item-meja',
      locationId: 'loc-gudang',
      paidQty: 10,
      unitPriceRp: 100_000n,
      receivedNowQty: 7,
      handoverToApplicant: true,
    });
    expect(r1.refund?.expectedRp).toBe(300_000n);
    expect(inv.balances.get('item-meja:loc-gudang')?.onHand).toBe(0); // 7 masuk, 7 keluar

    // Idempotensi: kirim ulang eventKey sama tidak menggandakan
    const dup = inv.recordReceipt({
      eventKey: 'evt-rcpt-1',
      paymentId: p.id,
      itemId: 'item-meja',
      locationId: 'loc-gudang',
      paidQty: 10,
      unitPriceRp: 100_000n,
      receivedNowQty: 7,
      handoverToApplicant: true,
    });
    expect(dup.duplicate).toBe(true);

    // 2 unit susulan tiba -> sisa refund turun jadi Rp100.000
    const r2 = inv.recordReceipt({
      eventKey: 'evt-rcpt-2',
      paymentId: p.id,
      itemId: 'item-meja',
      locationId: 'loc-gudang',
      paidQty: 10,
      unitPriceRp: 100_000n,
      receivedNowQty: 2,
      handoverToApplicant: false,
    });
    expect(r2.refund?.expectedRp).toBe(100_000n);
    expect(inv.balances.get('item-meja:loc-gudang')?.onHand).toBe(2);

    // Sisa Rp100.000 dikembalikan tunai 28 Feb, diverifikasi 1 Mar oleh pejabat pengganti (D11 & D19)
    const rr = inv.submitRefundReceipt({
      refundId: r2.refund!.id,
      method: 'cash',
      amountRp: 100_000n,
      returnedOn: '2027-02-28',
      reference: 'KAS-0287',
      submittedBy: 'u-finance-1',
    }).receipt!;

    // D19: Finance tunggal tidak boleh verifikasi sendiri
    expect(
      inv.verifyRefundReceipt({
        receiptId: rr.id,
        verifierId: 'u-finance-1',
        verifiedOn: '2027-03-01',
      }).error,
    ).toBeDefined();

    // Pejabat pengganti memverifikasi -> kredit masuk Februari!
    const verified = inv.verifyRefundReceipt({
      receiptId: rr.id,
      verifierId: 'u-kepsek-1',
      verifiedOn: '2027-03-01',
    });
    expect(verified.creditedPeriod).toBe('2027-02-01');
    expect(verified.creditedRp).toBe(100_000n);
    expect(fin.periods.get('2027-02-01')?.bookBalanceRp).toBe(10_100_000n);
    expect(fin.periods.get('2027-03-01')?.bookBalanceRp).toBe(10_000_000n);
  });

  it('D1: Refund dari CapEx berdampak Rp0 pada pagu operasional', () => {
    const fin = new FinanceService();
    fin.seedDefaultAccounts();
    fin.openPeriod('2027-01-01', undefined, 10_000_000n);
    const inv = new InventoryRefundService(fin);

    const p = fin.preparePayment({
      requestId: 'req-capex-1',
      kind: 'capex_goods',
      sourceAccountId: 'acc-foundation',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 2_000_000n,
      currentMonthStart: '2027-01-01',
    }).payment!;
    fin.startPayment(p.id, 'u-finance-1');
    fin.recordPaymentResult({
      paymentId: p.id,
      outcome: 'paid',
      actualRp: 2_000_000n,
      paidOn: '2027-01-10',
    });

    const r = inv.recordReceipt({
      eventKey: 'evt-capex-1',
      paymentId: p.id,
      itemId: 'item-proyektor',
      locationId: 'loc-aula',
      paidQty: 2,
      unitPriceRp: 1_000_000n,
      receivedNowQty: 1,
      handoverToApplicant: false,
    });
    const rr = inv.submitRefundReceipt({
      refundId: r.refund!.id,
      method: 'transfer',
      amountRp: 1_000_000n,
      returnedOn: '2027-01-20',
      reference: 'TRF-CAPEX-01',
      submittedBy: 'u-finance-1',
    }).receipt!;

    const verified = inv.verifyRefundReceipt({
      receiptId: rr.id,
      verifierId: 'u-kepsek-1',
      verifiedOn: '2027-01-21',
    });
    expect(verified.creditedRp).toBe(0n);
    expect(fin.periods.get('2027-01-01')?.bookBalanceRp).toBe(10_000_000n);
  });
});
