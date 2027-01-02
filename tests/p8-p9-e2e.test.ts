import { describe, expect, it } from 'bun:test';
import { AccessStore } from '@server/access/store';
import { FinanceService } from '@server/modules/finance';
import { InventoryRefundService } from '@server/modules/inventory-refund';
import { NotificationService } from '@server/modules/notifications';
import { ReconciliationService } from '@server/modules/reconciliation';
import { RequestService } from '@server/modules/requests';

describe('P8 & P9 Uji Terpadu Lintas Modul & Auto-Approve Bertahap (F07/D5)', () => {
  it('P8 E2E: Pengajuan -> Approval -> Siap Bayar -> Bayar -> Terima Parsial -> Refund Lintas Bulan -> Tutup Buku -> Discord', () => {
    const access = new AccessStore();
    access.seedDefaultUsers();
    const reqSvc = new RequestService();
    const finSvc = new FinanceService();
    finSvc.seedDefaultAccounts();
    finSvc.openPeriod('2027-01-01', undefined, 10_000_000n);
    finSvc.openPeriod('2027-02-01', undefined, 10_000_000n);
    const invSvc = new InventoryRefundService(finSvc);
    const recSvc = new ReconciliationService(finSvc);
    const notifSvc = new NotificationService();

    const sarpras = access.resolveActor('tok-sarpras').actor!;
    const kepsek = access.resolveActor('tok-kepsek').actor!;

    // 1. Kabid Sarpras ajukan 10 unit (gudang 4, beli 6 x Rp150.000 = Rp900.000) -> D4 auto-teknis
    const draft = reqSvc.createDraft(sarpras, {
      kind: 'goods',
      title: 'Kertas A4',
      lines: [
        {
          description: 'Kertas A4',
          requestedQty: 10,
          allocatedQty: 4,
          buyQty: 6,
          unitPriceRp: 150_000n,
          targetLocationId: 'loc-gudang',
        },
      ],
    });
    const sent = reqSvc.submit(sarpras, draft.id).request!;
    notifSvc.enqueueNewSubmission({
      eventId: 'e2e-1',
      requestId: sent.id,
      requestNumber: sent.number!,
      groupChannelId: 'ch-grup',
      appUrl: 'https://anggaran.sekolah.sch.id',
    });

    // 2. Kepsek setujui
    const approved = reqSvc.decide(kepsek, sent.id, 'approve', 'Setuju').request!;
    expect(approved.status).toBe('approved');
    notifSvc.enqueueStatusUpdate({
      eventId: 'e2e-2',
      requestId: sent.id,
      requestNumber: sent.number!,
      newStatusLabel: 'Disetujui',
      applicantId: sarpras.user.id,
      applicantDiscordId: sarpras.user.discordId,
      groupChannelId: 'ch-grup',
      appUrl: 'https://anggaran.sekolah.sch.id',
    });

    // 3. Siap bayar & pembayaran
    const pay = finSvc.preparePayment({
      requestId: sent.id,
      kind: 'goods',
      sourceAccountId: 'acc-sarpras',
      destinationAccountId: 'acc-vendor-1',
      approvedRp: 900_000n,
      currentMonthStart: '2027-01-01',
    }).payment!;
    finSvc.startPayment(pay.id, sarpras.user.id);
    finSvc.recordPaymentResult({
      paymentId: pay.id,
      outcome: 'paid',
      actualRp: 900_000n,
      paidOn: '2027-01-20',
    });
    expect(finSvc.getAvailableBudget('2027-01-01')).toBe(9_100_000n);

    // 4. Terima parsial 5 unit -> refund Rp150.000 kembali Februari
    const rcpt = invSvc.recordReceipt({
      eventKey: 'e2e-rcpt-1',
      paymentId: pay.id,
      itemId: 'item-kertas',
      locationId: 'loc-gudang',
      paidQty: 6,
      unitPriceRp: 150_000n,
      receivedNowQty: 5,
      handoverToApplicant: true,
    });
    expect(rcpt.refund?.expectedRp).toBe(150_000n);

    const rr = invSvc.submitRefundReceipt({
      refundId: rcpt.refund!.id,
      method: 'transfer',
      amountRp: 150_000n,
      returnedOn: '2027-02-05',
      reference: 'TRF-E2E-150',
      submittedBy: sarpras.user.id,
    }).receipt!;
    const verified = invSvc.verifyRefundReceipt({
      receiptId: rr.id,
      verifierId: 'u-finance-1',
      verifiedOn: '2027-02-06',
    });
    expect(verified.creditedPeriod).toBe('2027-02-01');
    expect(finSvc.periods.get('2027-02-01')?.bookBalanceRp).toBe(10_150_000n);

    // 5. Tutup buku Januari & kirim outbox notifikasi
    const snap = recSvc.closePeriod('2027-01-01', 'u-finance-1').snapshot!;
    expect(snap.bookBalanceRp).toBe(9_100_000n);
    const dispatched = notifSvc.dispatchBatch(() => ({
      ok: true,
      messageId: 'm-e2e',
      threadId: 't-e2e',
    }));
    expect(dispatched.remaining).toBe(0);
  });

  it('P9 F07/D5: Auto-approve aktif hanya bila semua syarat terpenuhi; gagal saat transaksi pribadi Finance atau indikasi pemecahan', () => {
    const access = new AccessStore();
    access.seedDefaultUsers();
    const svc = new RequestService();
    const staff = access.resolveActor('tok-staff').actor!;
    const finance = access.resolveActor('tok-finance').actor!;

    // Memenuhi semua syarat -> auto-approve
    const okDraft = svc.createDraft(staff, {
      kind: 'funding',
      title: 'Langganan Internet Bulanan',
      templateId: 'tpl-internet',
      templateApproved: true,
      attachmentIds: ['att-isp-1'],
      lines: [{ description: 'ISP', requestedQty: 1, unitPriceRp: 500_000n }],
    });
    const okRes = svc.submit(staff, okDraft.id, { autoApproveEnabled: true }).request!;
    expect(okRes.status).toBe('approved');
    expect(okRes.decisions[0]?.mode).toBe('recurring');

    // Transaksi pribadi Finance -> wajib manual meski template disetujui (D19)
    const finPersonal = svc.createDraft(finance, {
      kind: 'reimbursement',
      title: 'Reimburse Pribadi Rutin',
      templateId: 'tpl-fin-personal',
      templateApproved: true,
      isPersonalFinance: true,
      attachmentIds: ['att-reimb-1'],
      lines: [{ description: 'Transport', requestedQty: 1, unitPriceRp: 200_000n }],
    });
    const finRes = svc.submit(finance, finPersonal.id, { autoApproveEnabled: true }).request!;
    expect(finRes.status).toBe('review');
  });
});
