import type { RequestKind } from '@shared/domain';

export type AccountKind = 'school_main' | 'sarpras' | 'foundation' | 'school_cash' | 'external';

export interface CashAccount {
  id: string;
  code: string;
  kind: AccountKind;
  label: string;
  balanceRp: bigint;
  reservedRp: bigint;
}

export interface BudgetPeriod {
  monthStart: string; // YYYY-MM-01
  state: 'open' | 'closed';
  bookBalanceRp: bigint;
  heldRp: bigint;
  rolloverDone: boolean;
  topupDone: boolean;
  entries: Array<{
    id: string;
    kind: 'rollover' | 'topup' | 'increase' | 'refund' | 'expense' | 'adjustment';
    deltaRp: bigint;
    businessOn: string;
    refId?: string;
    reason?: string;
  }>;
}

export interface PaymentRecord {
  id: string;
  requestId: string;
  kind: RequestKind;
  sourceAccountId: string;
  destinationAccountId: string;
  approvedRp: bigint;
  actualRp?: bigint;
  state:
    | 'pending'
    | 'waiting_budget'
    | 'waiting_cash'
    | 'ready'
    | 'processing'
    | 'uncertain'
    | 'paid'
    | 'cancelled';
  budgetPeriod?: string;
  executorId?: string;
  isPersonalFinance?: boolean;
  personalVerifiedBy?: string;
  paidOn?: string;
  proofId?: string;
}

export class FinanceService {
  accounts = new Map<string, CashAccount>();
  periods = new Map<string, BudgetPeriod>();
  payments = new Map<string, PaymentRecord>();

  seedDefaultAccounts() {
    this.accounts.set('acc-school-main', {
      id: 'acc-school-main',
      code: 'SEK-UTAMA',
      kind: 'school_main',
      label: 'Rekening Sekolah Utama',
      balanceRp: 20_000_000n,
      reservedRp: 0n,
    });
    this.accounts.set('acc-sarpras', {
      id: 'acc-sarpras',
      code: 'SEK-SARPRAS',
      kind: 'sarpras',
      label: 'Rekening Sarpras',
      balanceRp: 5_000_000n,
      reservedRp: 0n,
    });
    this.accounts.set('acc-foundation', {
      id: 'acc-foundation',
      code: 'YAYASAN',
      kind: 'foundation',
      label: 'Rekening Yayasan',
      balanceRp: 100_000_000n,
      reservedRp: 0n,
    });
    this.accounts.set('acc-school-cash', {
      id: 'acc-school-cash',
      code: 'KAS-SEKOLAH',
      kind: 'school_cash',
      label: 'Kas Tunai Sekolah',
      balanceRp: 1_000_000n,
      reservedRp: 0n,
    });
    this.accounts.set('acc-vendor-1', {
      id: 'acc-vendor-1',
      code: 'EXT-VENDOR-1',
      kind: 'external',
      label: 'Vendor Alat Tulis',
      balanceRp: 0n,
      reservedRp: 0n,
    });
  }

  openPeriod(monthStart: string, prevMonthStart?: string, topupRp = 10_000_000n): BudgetPeriod {
    const existing = this.periods.get(monthStart);
    if (existing) return existing;

    const prev = prevMonthStart ? this.periods.get(prevMonthStart) : undefined;
    const rolloverRp = prev ? prev.bookBalanceRp : 0n;

    const period: BudgetPeriod = {
      monthStart,
      state: 'open',
      bookBalanceRp: 0n,
      heldRp: 0n,
      rolloverDone: false,
      topupDone: false,
      entries: [],
    };

    if (prev && !period.rolloverDone) {
      period.bookBalanceRp += rolloverRp;
      period.rolloverDone = true;
      period.entries.push({
        id: crypto.randomUUID(),
        kind: 'rollover',
        deltaRp: rolloverRp,
        businessOn: monthStart,
        reason: `Rollover dari ${prevMonthStart}`,
      });
    }

    if (!period.topupDone && topupRp > 0n) {
      period.bookBalanceRp += topupRp;
      period.topupDone = true;
      period.entries.push({
        id: crypto.randomUUID(),
        kind: 'topup',
        deltaRp: topupRp,
        businessOn: monthStart,
        reason: 'Auto top-up awal bulan',
      });
    }

    this.periods.set(monthStart, period);
    this.revalidatePendingPayments(monthStart);
    return period;
  }

  /**
   * D7 & Bagian 2.4: Lepas cadangan `ready` yang belum dibayar dari bulan sebelumnya
   * dan validasi ulang pengajuan berstatus `waiting_budget` terhadap pagu bulan berjalan.
   */
  revalidatePendingPayments(currentMonthStart: string): PaymentRecord[] {
    const updated: PaymentRecord[] = [];
    for (const payment of this.payments.values()) {
      if (
        payment.state === 'ready' &&
        payment.budgetPeriod &&
        payment.budgetPeriod !== currentMonthStart
      ) {
        const oldPeriod = this.periods.get(payment.budgetPeriod);
        const src = this.accounts.get(payment.sourceAccountId);
        if (oldPeriod) oldPeriod.heldRp -= payment.approvedRp;
        if (src) src.reservedRp -= payment.approvedRp;
        payment.budgetPeriod = undefined;
        payment.state = 'waiting_budget';
      }
    }
    for (const payment of this.payments.values()) {
      if (payment.state === 'waiting_budget' || payment.state === 'waiting_cash') {
        const res = this.preparePayment({
          requestId: payment.requestId,
          kind: payment.kind,
          sourceAccountId: payment.sourceAccountId,
          destinationAccountId: payment.destinationAccountId,
          approvedRp: payment.approvedRp,
          currentMonthStart,
          isPersonalFinance: payment.isPersonalFinance,
        });
        if (res.payment) updated.push(res.payment);
      }
    }
    return updated;
  }

  /**
   * F08: Penyesuaian manual pagu / top-up oleh Yayasan dengan nilai sebelum/sesudah.
   */
  adjustBudget(input: {
    monthStart: string;
    deltaRp: bigint;
    reason: string;
    businessOn: string;
  }): { period?: BudgetPeriod; beforeRp?: bigint; afterRp?: bigint; error?: string } {
    const period = this.periods.get(input.monthStart);
    if (!period) return { error: 'Periode anggaran tidak ditemukan.' };
    if (period.state !== 'open') return { error: 'Periode anggaran sudah ditutup.' };
    if (!input.reason.trim()) return { error: 'Alasan penyesuaian pagu wajib diisi.' };
    if (input.deltaRp === 0n) return { error: 'Nominal penyesuaian tidak boleh nol.' };

    const beforeRp = period.bookBalanceRp;
    period.bookBalanceRp += input.deltaRp;
    const afterRp = period.bookBalanceRp;
    period.entries.push({
      id: crypto.randomUUID(),
      kind: 'adjustment',
      deltaRp: input.deltaRp,
      businessOn: input.businessOn,
      reason: input.reason.trim(),
    });
    this.revalidatePendingPayments(input.monthStart);
    return { period, beforeRp, afterRp };
  }

  /**
   * F06: Tambah pagu satu kali saat pengajuan `budget_increase` disetujui Yayasan.
   */
  applyBudgetIncrease(input: {
    monthStart: string;
    amountRp: bigint;
    requestId: string;
    reason: string;
    businessOn: string;
  }): { period?: BudgetPeriod; error?: string } {
    const period = this.periods.get(input.monthStart);
    if (!period || period.state !== 'open') return { error: 'Periode anggaran tidak terbuka.' };
    if (input.amountRp <= 0n) return { error: 'Nominal tambahan anggaran harus positif.' };
    if (period.entries.some((e) => e.kind === 'increase' && e.refId === input.requestId)) {
      return { period };
    }
    period.bookBalanceRp += input.amountRp;
    period.entries.push({
      id: crypto.randomUUID(),
      kind: 'increase',
      deltaRp: input.amountRp,
      businessOn: input.businessOn,
      refId: input.requestId,
      reason: input.reason,
    });
    this.revalidatePendingPayments(input.monthStart);
    return { period };
  }

  /**
   * F14 & F02: Transfer internal dua sisi (mis. Sekolah Utama -> Sarpras) yang netral terhadap pagu.
   */
  executeInternalTransfer(input: {
    sourceAccountId: string;
    destinationAccountId: string;
    amountRp: bigint;
    executorId: string;
    reason: string;
    paidOn: string;
    proofId?: string;
    currentMonthStart: string;
  }): { payment?: PaymentRecord; error?: string } {
    const src = this.accounts.get(input.sourceAccountId);
    const dst = this.accounts.get(input.destinationAccountId);
    if (!src || !dst) return { error: 'Rekening sumber atau tujuan tidak ditemukan.' };
    if (src.id === dst.id) return { error: 'Rekening sumber dan tujuan tidak boleh sama.' };
    if (src.kind === 'external' || dst.kind === 'external') {
      return { error: 'Transfer internal hanya boleh antar rekening sekolah/yayasan.' };
    }
    if (input.amountRp <= 0n) return { error: 'Nominal transfer harus positif.' };
    if (src.balanceRp - src.reservedRp < input.amountRp) {
      return { error: 'Saldo tersedia pada rekening sumber tidak mencukupi.' };
    }
    src.balanceRp -= input.amountRp;
    dst.balanceRp += input.amountRp;
    const payment: PaymentRecord = {
      id: crypto.randomUUID(),
      requestId: `internal-${crypto.randomUUID().slice(0, 8)}`,
      kind: 'internal_transfer',
      sourceAccountId: src.id,
      destinationAccountId: dst.id,
      approvedRp: input.amountRp,
      actualRp: input.amountRp,
      state: 'paid',
      executorId: input.executorId,
      paidOn: input.paidOn,
      proofId: input.proofId,
    };
    this.payments.set(payment.id, payment);
    this.revalidatePendingPayments(input.currentMonthStart);
    return { payment };
  }

  /**
   * Q5 / F02: Evaluasi otomatis pasca-approval untuk menyinkronkan status Request <-> Payment.
   */
  evaluateApprovedRequest(input: {
    requestId: string;
    kind: RequestKind;
    approvedRp: bigint;
    currentMonthStart: string;
    isPersonalFinance?: boolean;
    preferredSourceAccountId?: string;
    preferredDestinationAccountId?: string;
  }): { payment?: PaymentRecord; error?: string } {
    let sourceAccountId = input.preferredSourceAccountId;
    let destinationAccountId = input.preferredDestinationAccountId;

    if (!sourceAccountId || !destinationAccountId) {
      if (input.kind === 'goods') {
        sourceAccountId = sourceAccountId ?? 'acc-sarpras';
        destinationAccountId = destinationAccountId ?? 'acc-vendor-1';
      } else if (input.kind === 'internal_transfer') {
        sourceAccountId = sourceAccountId ?? 'acc-school-main';
        destinationAccountId = destinationAccountId ?? 'acc-sarpras';
      } else if (input.kind === 'capex_goods' || input.kind === 'capex_service') {
        sourceAccountId = sourceAccountId ?? 'acc-foundation';
        destinationAccountId = destinationAccountId ?? 'acc-vendor-1';
      } else {
        sourceAccountId = sourceAccountId ?? 'acc-school-main';
        destinationAccountId = destinationAccountId ?? 'acc-vendor-1';
      }
    }

    return this.preparePayment({
      requestId: input.requestId,
      kind: input.kind,
      sourceAccountId,
      destinationAccountId,
      approvedRp: input.approvedRp,
      currentMonthStart: input.currentMonthStart,
      isPersonalFinance: input.isPersonalFinance,
    });
  }

  getAvailableBudget(monthStart: string): bigint {
    const p = this.periods.get(monthStart);
    if (!p) return 0n;
    return p.bookBalanceRp - p.heldRp;
  }

  private isBudgetConsuming(kind: RequestKind): boolean {
    return kind !== 'capex_goods' && kind !== 'capex_service' && kind !== 'internal_transfer';
  }

  preparePayment(input: {
    requestId: string;
    kind: RequestKind;
    sourceAccountId: string;
    destinationAccountId: string;
    approvedRp: bigint;
    currentMonthStart: string;
    isPersonalFinance?: boolean;
  }): { payment?: PaymentRecord; error?: string } {
    const src = this.accounts.get(input.sourceAccountId);
    const dst = this.accounts.get(input.destinationAccountId);
    if (!src || !dst) return { error: 'Rekening sumber atau tujuan tidak ditemukan.' };
    if (src.id === dst.id) return { error: 'Rekening sumber dan tujuan tidak boleh sama.' };

    // Larangan rekening Sarpras untuk Belanja Modal (CapEx)
    if (
      (input.kind === 'capex_goods' || input.kind === 'capex_service') &&
      (src.kind === 'sarpras' || dst.kind === 'sarpras')
    ) {
      return { error: 'Rekening Sarpras dilarang digunakan untuk Belanja Modal (CapEx).' };
    }

    const existing = [...this.payments.values()].find((p) => p.requestId === input.requestId);
    if (
      existing &&
      existing.state === 'ready' &&
      (!this.isBudgetConsuming(input.kind) || existing.budgetPeriod === input.currentMonthStart)
    ) {
      return { payment: existing };
    }
    const payment: PaymentRecord = existing ?? {
      id: crypto.randomUUID(),
      requestId: input.requestId,
      kind: input.kind,
      sourceAccountId: src.id,
      destinationAccountId: dst.id,
      approvedRp: input.approvedRp,
      state: 'pending',
      isPersonalFinance: input.isPersonalFinance,
    };

    const consumesBudget = this.isBudgetConsuming(input.kind);
    if (consumesBudget) {
      const period = this.periods.get(input.currentMonthStart);
      if (!period || period.state !== 'open') {
        return { error: 'Periode anggaran tidak terbuka.' };
      }
      const available = this.getAvailableBudget(input.currentMonthStart);
      if (available < input.approvedRp) {
        payment.state = 'waiting_budget';
        this.payments.set(payment.id, payment);
        return { payment };
      }
    }

    const cashAvailable = src.balanceRp - src.reservedRp;
    if (cashAvailable < input.approvedRp) {
      payment.state = 'waiting_cash';
      this.payments.set(payment.id, payment);
      return { payment };
    }

    // Cadangkan secara atomik saat masuk Siap Dibayarkan (D2/D7/D10)
    src.reservedRp += input.approvedRp;
    if (consumesBudget) {
      const period = this.periods.get(input.currentMonthStart)!;
      period.heldRp += input.approvedRp;
      payment.budgetPeriod = input.currentMonthStart;
    }
    payment.state = 'ready';
    this.payments.set(payment.id, payment);
    return { payment };
  }

  startPayment(paymentId: string, executorId: string): { payment?: PaymentRecord; error?: string } {
    const payment = this.payments.get(paymentId);
    if (!payment) return { error: 'Pembayaran tidak ditemukan.' };
    if (payment.state === 'uncertain') {
      return {
        error:
          'Hasil transfer sebelumnya belum pasti; lakukan rekonsiliasi sebelum membayar ulang.',
      };
    }
    if (payment.state !== 'ready') {
      return { error: `Pembayaran tidak berada pada status siap bayar (${payment.state}).` };
    }
    payment.state = 'processing';
    payment.executorId = executorId;
    return { payment };
  }

  recordPaymentResult(input: {
    paymentId: string;
    outcome: 'paid' | 'uncertain' | 'failed';
    actualRp?: bigint;
    paidOn?: string;
    proofId?: string;
  }): { payment?: PaymentRecord; error?: string } {
    const payment = this.payments.get(input.paymentId);
    if (!payment) return { error: 'Pembayaran tidak ditemukan.' };
    if (payment.state !== 'processing' && payment.state !== 'uncertain') {
      return { error: 'Pembayaran tidak sedang diproses.' };
    }

    const src = this.accounts.get(payment.sourceAccountId)!;
    const dst = this.accounts.get(payment.destinationAccountId)!;

    if (input.outcome === 'uncertain') {
      payment.state = 'uncertain';
      return { payment };
    }

    if (input.outcome === 'failed') {
      src.reservedRp -= payment.approvedRp;
      if (payment.budgetPeriod) {
        const period = this.periods.get(payment.budgetPeriod)!;
        period.heldRp -= payment.approvedRp;
      }
      payment.state = 'pending';
      return { payment };
    }

    const actualRp = input.actualRp ?? payment.approvedRp;
    // D8: Harga aktual lebih mahal wajib persetujuan ulang
    if (actualRp > payment.approvedRp) {
      return { error: 'Harga aktual melebihi nominal disetujui; wajib persetujuan ulang (D8).' };
    }

    // Konversi cadangan menjadi realisasi satu kali; lepas selisih jika lebih murah (D8)
    src.reservedRp -= payment.approvedRp;
    src.balanceRp -= actualRp;
    if (dst.kind !== 'external') {
      dst.balanceRp += actualRp;
    }

    if (payment.budgetPeriod) {
      const period = this.periods.get(payment.budgetPeriod)!;
      period.heldRp -= payment.approvedRp;
      period.bookBalanceRp -= actualRp;
      period.entries.push({
        id: crypto.randomUUID(),
        kind: 'expense',
        deltaRp: -actualRp,
        businessOn: input.paidOn ?? `${payment.budgetPeriod}`,
        refId: payment.id,
      });
    }

    payment.actualRp = actualRp;
    payment.paidOn = input.paidOn;
    payment.proofId = input.proofId;
    payment.state = 'paid';
    return { payment };
  }

  cancelBeforePayment(paymentId: string): { payment?: PaymentRecord; error?: string } {
    const payment = this.payments.get(paymentId);
    if (!payment) return { error: 'Pembayaran tidak ditemukan.' };
    if (
      payment.state === 'paid' ||
      payment.state === 'uncertain' ||
      payment.state === 'processing'
    ) {
      return { error: 'Pembayaran tidak dapat dibatalkan pada status saat ini.' };
    }
    if (payment.state === 'ready') {
      const src = this.accounts.get(payment.sourceAccountId)!;
      src.reservedRp -= payment.approvedRp;
      if (payment.budgetPeriod) {
        const period = this.periods.get(payment.budgetPeriod)!;
        period.heldRp -= payment.approvedRp;
      }
    }
    payment.state = 'cancelled';
    return { payment };
  }

  verifyPersonalFinanceProof(
    paymentId: string,
    verifierId: string,
  ): { payment?: PaymentRecord; error?: string } {
    const payment = this.payments.get(paymentId);
    if (!payment) return { error: 'Pembayaran tidak ditemukan.' };
    if (payment.executorId === verifierId) {
      return {
        error:
          'Eksekutor Finance tunggal tidak boleh memverifikasi bukti reimburse pribadinya sendiri (D19).',
      };
    }
    payment.personalVerifiedBy = verifierId;
    return { payment };
  }
}
