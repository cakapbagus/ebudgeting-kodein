import { createHash } from 'node:crypto';
import type { FinanceService } from './finance';

export interface JournalLine {
  ledgerCode: string;
  debitRp: bigint;
  creditRp: bigint;
}

export interface JournalRecord {
  id: string;
  periodMonthStart: string;
  postedOn: string;
  kind: 'standard' | 'correction';
  correctsId?: string;
  reason?: string;
  postedBy: string;
  lines: JournalLine[];
}

export interface PeriodClosureSnapshot {
  periodMonthStart: string;
  closedBy: string;
  closedAt: string;
  bookBalanceRp: bigint;
  heldRp: bigint;
}

export interface BankMutationRecord {
  id: string;
  accountId: string;
  txDate: string;
  reference: string;
  description: string;
  debitRp: bigint;
  creditRp: bigint;
  matchedPaymentId?: string;
  status: 'matched' | 'unmatched';
  importedAt: string;
}

export class ReconciliationService {
  private importDigests = new Set<string>();
  journals = new Map<string, JournalRecord>();
  closures = new Map<string, PeriodClosureSnapshot>();
  bankMutations = new Map<string, BankMutationRecord>();

  constructor(private finance: FinanceService) {}

  importBankCsv(input: { accountId: string; csvContent: string }) {
    const digest = createHash('sha256')
      .update(`${input.accountId}:${input.csvContent}`)
      .digest('hex');
    if (this.importDigests.has(digest)) {
      return { duplicate: true, importedCount: 0, matchedCount: 0, unmatchedCount: 0 };
    }
    const rows = input.csvContent
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => line.trim().length > 0);
    this.importDigests.add(digest);

    let matchedCount = 0;
    let unmatchedCount = 0;
    const now = new Date().toISOString();

    for (const row of rows) {
      const cols = row.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      const [txDate = '', reference = '', debitRaw = '0', creditRaw = '0', description = ''] = cols;
      const debitRp = BigInt(Math.max(0, Math.round(Number(debitRaw) || 0)));
      const creditRp = BigInt(Math.max(0, Math.round(Number(creditRaw) || 0)));

      // Cocokkan dengan transaksi internal yang sudah dibayar (F14)
      const matched = [...this.finance.payments.values()].find((p) => {
        if (p.state !== 'paid') return false;
        const paidAmt = p.actualRp ?? p.approvedRp;
        const alreadyMatched = [...this.bankMutations.values()].some(
          (m) => m.matchedPaymentId === p.id,
        );
        if (alreadyMatched) return false;
        if (debitRp > 0n && p.sourceAccountId === input.accountId && paidAmt === debitRp) {
          return true;
        }
        if (creditRp > 0n && p.destinationAccountId === input.accountId && paidAmt === creditRp) {
          return true;
        }
        return false;
      });

      const record: BankMutationRecord = {
        id: crypto.randomUUID(),
        accountId: input.accountId,
        txDate,
        reference: reference || `MUT-${crypto.randomUUID().slice(0, 8)}`,
        description,
        debitRp,
        creditRp,
        matchedPaymentId: matched?.id,
        status: matched ? 'matched' : 'unmatched',
        importedAt: now,
      };
      this.bankMutations.set(record.id, record);
      if (matched) matchedCount += 1;
      else unmatchedCount += 1;
    }

    return { duplicate: false, importedCount: rows.length, matchedCount, unmatchedCount };
  }

  matchMutation(
    mutationId: string,
    paymentId: string,
  ): { mutation?: BankMutationRecord; error?: string } {
    const mutation = this.bankMutations.get(mutationId);
    if (!mutation) return { error: 'Mutasi bank tidak ditemukan.' };
    const payment = this.finance.payments.get(paymentId);
    if (!payment || payment.state !== 'paid') {
      return { error: 'Pembayaran internal tidak ditemukan atau belum dibayar.' };
    }
    mutation.matchedPaymentId = payment.id;
    mutation.status = 'matched';
    return { mutation };
  }

  postJournal(input: {
    periodMonthStart: string;
    postedOn: string;
    postedBy: string;
    kind: 'standard' | 'correction';
    correctsId?: string;
    reason?: string;
    lines: JournalLine[];
  }): { journal?: JournalRecord; error?: string } {
    if (input.lines.length < 2) {
      return { error: 'Jurnal membutuhkan minimal dua baris.' };
    }
    let totalDebit = 0n;
    let totalCredit = 0n;
    for (const line of input.lines) {
      if (
        (line.debitRp > 0n && line.creditRp > 0n) ||
        (line.debitRp === 0n && line.creditRp === 0n)
      ) {
        return { error: 'Setiap baris jurnal harus memiliki tepat satu sisi positif.' };
      }
      totalDebit += line.debitRp;
      totalCredit += line.creditRp;
    }
    if (totalDebit !== totalCredit) {
      return { error: 'Total debit harus sama dengan total kredit.' };
    }
    if (input.kind === 'correction') {
      if (!input.correctsId || !this.journals.has(input.correctsId)) {
        return { error: 'Jurnal koreksi wajib merujuk jurnal asal yang sah (D17).' };
      }
      if (!input.reason?.trim()) {
        return { error: 'Alasan koreksi wajib diisi (D17).' };
      }
    }

    const journal: JournalRecord = {
      id: crypto.randomUUID(),
      periodMonthStart: input.periodMonthStart,
      postedOn: input.postedOn,
      kind: input.kind,
      correctsId: input.correctsId,
      reason: input.reason,
      postedBy: input.postedBy,
      lines: input.lines,
    };
    this.journals.set(journal.id, journal);
    return { journal };
  }

  closePeriod(
    monthStart: string,
    closedBy: string,
  ): { snapshot?: PeriodClosureSnapshot; error?: string } {
    const existing = this.closures.get(monthStart);
    if (existing) return { snapshot: existing };

    const period = this.finance.periods.get(monthStart);
    if (!period) return { error: 'Periode tidak ditemukan.' };
    period.state = 'closed';

    const snapshot: PeriodClosureSnapshot = {
      periodMonthStart: monthStart,
      closedBy,
      closedAt: new Date().toISOString(),
      bookBalanceRp: period.bookBalanceRp,
      heldRp: period.heldRp,
    };
    this.closures.set(monthStart, snapshot);
    return { snapshot };
  }
}
