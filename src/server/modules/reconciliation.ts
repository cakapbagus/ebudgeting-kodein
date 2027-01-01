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

export class ReconciliationService {
  private importDigests = new Set<string>();
  journals = new Map<string, JournalRecord>();
  closures = new Map<string, PeriodClosureSnapshot>();

  constructor(private finance: FinanceService) {}

  importBankCsv(input: { accountId: string; csvContent: string }) {
    const digest = createHash('sha256')
      .update(`${input.accountId}:${input.csvContent}`)
      .digest('hex');
    if (this.importDigests.has(digest)) {
      return { duplicate: true, importedCount: 0 };
    }
    const rows = input.csvContent
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => line.trim().length > 0);
    this.importDigests.add(digest);
    return { duplicate: false, importedCount: rows.length };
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
