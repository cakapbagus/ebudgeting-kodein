import { describe, expect, it } from 'bun:test';
import { AccessStore } from '@server/access/store';
import { RequestService } from '@server/modules/requests';
import {
  addWorkdaysMonFri,
  getSchoolApprovalThresholdRp,
  resolveApproverRoute,
  validateAttachmentMeta,
} from '@shared/domain';

describe('P2 Pengajuan, Approval, Revisi, D3/D4/D15/D18', () => {
  it('D3: Kalender Senin–Jumat menghitung LPJ H+2 dan Reimburse H+5 dengan tepat', () => {
    // Kegiatan selesai Jumat 8 Januari 2027
    expect(addWorkdaysMonFri('2027-01-08', 2)).toBe('2027-01-12'); // Selasa
    expect(addWorkdaysMonFri('2027-01-08', 5)).toBe('2027-01-15'); // Jumat
    // H jatuh Sabtu 9 Januari 2027
    expect(addWorkdaysMonFri('2027-01-09', 2)).toBe('2027-01-12');
    expect(addWorkdaysMonFri('2027-01-09', 5)).toBe('2027-01-15');
  });

  it('Rp1.000.000 ke Kepsek; direvisi dengan ID sama jadi Rp1.000.001 pindah ke Yayasan + CC Kepsek', () => {
    const access = new AccessStore();
    access.seedDefaultUsers();
    const svc = new RequestService();

    const staff = access.resolveActor('tok-staff').actor!;
    const kepsek = access.resolveActor('tok-kepsek').actor!;
    const yayasan = access.resolveActor('tok-yayasan').actor!;

    const draft = svc.createDraft(staff, {
      kind: 'funding',
      title: 'Kegiatan Pramuka',
      attachmentIds: ['att-invoice-1'],
      lines: [{ description: 'Sewa tenda', requestedQty: 1, unitPriceRp: 1_000_000n }],
    });
    const sent1 = svc.submit(staff, draft.id);
    expect(sent1.request?.number).toMatch(/^PJ-/);

    const openTasks1 = [...svc.tasks.values()].filter(
      (t) => t.requestId === draft.id && t.state === 'open',
    );
    expect(openTasks1.some((t) => t.assigneeRole === 'kepsek' && t.stage === 'approval')).toBe(
      true,
    );

    // Revisi ke Rp1.000.001
    const revised = svc.reviseAndResubmit(
      staff,
      draft.id,
      [{ description: 'Sewa tenda besar', requestedQty: 1, unitPriceRp: 1_000_001n }],
      'Harga vendor naik',
    );
    expect(revised.request?.id).toBe(draft.id);
    expect(revised.request?.revision).toBe(2);

    // Kepsek kini hanya CC, tidak boleh memutuskan
    const kepsekTry = svc.decide(kepsek, draft.id, 'approve');
    expect(kepsekTry.error).toBeDefined();

    // Yayasan memutuskan
    const yayasanOk = svc.decide(yayasan, draft.id, 'approve', 'Disetujui');
    expect(yayasanOk.request?.status).toBe('approved');
  });

  it('Batas persetujuan Kepsek dapat diubah lewat env SCHOOL_APPROVAL_THRESHOLD_RP', () => {
    const prev = process.env.SCHOOL_APPROVAL_THRESHOLD_RP;
    try {
      process.env.SCHOOL_APPROVAL_THRESHOLD_RP = '2500000';
      expect(getSchoolApprovalThresholdRp()).toBe(2_500_000n);
      expect(resolveApproverRoute('funding', 2_500_000n).approverRole).toBe('kepsek');
      expect(resolveApproverRoute('funding', 2_500_001n).approverRole).toBe('yayasan');

      process.env.SCHOOL_APPROVAL_THRESHOLD_RP = 'invalid';
      expect(getSchoolApprovalThresholdRp()).toBe(1_000_000n);
    } finally {
      if (prev === undefined) {
        delete process.env.SCHOOL_APPROVAL_THRESHOLD_RP;
      } else {
        process.env.SCHOOL_APPROVAL_THRESHOLD_RP = prev;
      }
    }
  });

  it('D4 & D19: Formulir gabungan Sarpras (barang) dan Finance (CapEx barang) otomatis lolos teknis', () => {
    const access = new AccessStore();
    access.seedDefaultUsers();
    const svc = new RequestService();

    const sarpras = access.resolveActor('tok-sarpras').actor!;
    const finance = access.resolveActor('tok-finance').actor!;

    const gSarpras = svc.createDraft(sarpras, {
      kind: 'goods',
      title: 'Spidol papan tulis',
      lines: [
        {
          description: 'Spidol hitam',
          requestedQty: 10,
          allocatedQty: 4,
          buyQty: 6,
          unitPriceRp: 150_000n,
          targetLocationId: 'loc-gudang',
        },
      ],
    });
    const resSarpras = svc.submit(sarpras, gSarpras.id);
    expect(resSarpras.request?.status).toBe('review');
    expect(resSarpras.request?.decisions[0]?.mode).toBe('combined');

    // Finance mengajukan barang operasional -> tetap ke checker Sarpras
    const gFinance = svc.createDraft(finance, {
      kind: 'goods',
      title: 'Kertas HVS',
      lines: [{ description: 'Kertas A4', requestedQty: 5, unitPriceRp: 60_000n }],
    });
    const resFinanceGoods = svc.submit(finance, gFinance.id);
    expect(resFinanceGoods.request?.status).toBe('technical');

    // Finance mengajukan CapEx barang -> otomatis teknis & langsung ke Yayasan
    const capex = svc.createDraft(finance, {
      kind: 'capex_goods',
      title: 'Proyektor Aula',
      lines: [
        {
          description: 'Proyektor',
          requestedQty: 1,
          unitPriceRp: 800_000n,
          targetLocationId: 'loc-aula',
        },
      ],
    });
    const resCapex = svc.submit(finance, capex.id);
    expect(resCapex.request?.status).toBe('review');
    expect(resCapex.request?.decisions[0]?.mode).toBe('combined');
  });

  it('D15, D18 & T9/T10: Alasan mendesak wajib, deteksi pemecahan 7 hari, validasi lampiran 10 MB', () => {
    const access = new AccessStore();
    access.seedDefaultUsers();
    const svc = new RequestService();
    const staff = access.resolveActor('tok-staff').actor!;

    const urgentNoReason = svc.createDraft(staff, {
      kind: 'funding',
      title: 'Perbaikan pipa',
      urgent: true,
      lines: [{ description: 'Jasa tukang', requestedQty: 1, unitPriceRp: 300_000n }],
    });
    expect(svc.submit(staff, urgentNoReason.id).error).toContain('mendesak');

    const r1 = svc.createDraft(staff, {
      kind: 'funding',
      title: 'Konsumsi hari 1',
      activityId: 'act-lomba',
      attachmentIds: ['att-inv-1'],
      lines: [{ description: 'Snack', requestedQty: 1, unitPriceRp: 600_000n, vendorId: 'v-1' }],
    });
    svc.submit(staff, r1.id, { now: new Date('2027-01-10T00:00:00.000Z') });

    const r2 = svc.createDraft(staff, {
      kind: 'funding',
      title: 'Konsumsi hari 2',
      activityId: 'act-lomba',
      attachmentIds: ['att-inv-2'],
      lines: [{ description: 'Snack', requestedQty: 1, unitPriceRp: 600_000n, vendorId: 'v-1' }],
    });
    const res2 = svc.submit(staff, r2.id, { now: new Date('2027-01-12T00:00:00.000Z') });
    expect(res2.request?.antiSplitFlagged).toBe(true);

    expect(validateAttachmentMeta({ mime: 'application/pdf', sizeBytes: 1024 }).valid).toBe(true);
    expect(
      validateAttachmentMeta({ mime: 'application/pdf', sizeBytes: 11 * 1024 * 1024 }).valid,
    ).toBe(false);
    expect(validateAttachmentMeta({ mime: 'application/zip', sizeBytes: 1024 }).valid).toBe(false);
  });

  it('F03: Reimbursement dan pembayaran langsung wajib memiliki lampiran pendukung saat dikirim', () => {
    const access = new AccessStore();
    access.seedDefaultUsers();
    const svc = new RequestService();
    const staff = access.resolveActor('tok-staff').actor!;

    const fundingNoAtt = svc.createDraft(staff, {
      kind: 'funding',
      title: 'Tagihan Internet',
      lines: [{ description: 'ISP', requestedQty: 1, unitPriceRp: 350_000n }],
    });
    expect(fundingNoAtt.status).toBe('draft');
    expect(svc.submit(staff, fundingNoAtt.id).error).toContain('Lampiran pendukung');

    const reimbNoAtt = svc.createDraft(staff, {
      kind: 'reimbursement',
      title: 'Klaim Transport',
      lines: [{ description: 'BBM', requestedQty: 1, unitPriceRp: 100_000n }],
    });
    expect(reimbNoAtt.status).toBe('draft');
    expect(svc.submit(staff, reimbNoAtt.id).error).toContain('Lampiran pendukung');

    svc.updateDraft(staff, reimbNoAtt.id, { attachmentIds: ['att-struk-1'] });
    expect(svc.submit(staff, reimbNoAtt.id).request?.status).toBe('review');
  });
});
