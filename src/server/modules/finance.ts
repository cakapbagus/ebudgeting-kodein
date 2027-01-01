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
    return period;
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
