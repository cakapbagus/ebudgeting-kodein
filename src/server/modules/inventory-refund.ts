import type { FinanceService } from './finance';

export interface StockBalance {
  key: string; // `${itemId}:${locationId}`
  itemId: string;
  locationId: string;
  onHand: number;
  reserved: number;
}

export interface StockMove {
  id: string;
  eventKey: string;
  itemId: string;
  locationId: string;
  kind: 'purchase_in' | 'handover_out' | 'transfer_in' | 'transfer_out' | 'opname';
  deltaQty: number;
}

export interface RefundRecord {
  id: string;
  originPaymentId: string;
  isBudgetEligible: boolean; // D1: false untuk internal_transfer & CapEx
  expectedRp: bigint;
  verifiedRp: bigint;
  state: 'pending' | 'partial' | 'verified' | 'settled_by_goods';
}

export interface RefundReceiptRecord {
  id: string;
  refundId: string;
  method: 'cash' | 'transfer';
  amountRp: bigint;
  returnedOn: string; // YYYY-MM-DD (menentukan bulan pemulihan D11)
  reference: string;
  submittedBy: string;
  verifiedBy?: string;
  verifiedOn?: string;
}

export interface InventoryItemMaster {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  kind: 'consumable' | 'asset';
  minStock: number;
  condition?: string;
  pic?: string;
  qrCode: string;
}

export interface InventoryLocationMaster {
  id: string;
  code: string;
  name: string;
  kind: 'warehouse' | 'room';
}

export class InventoryRefundService {
  balances = new Map<string, StockBalance>();
  moves: StockMove[] = [];
  items = new Map<string, InventoryItemMaster>();
  locations = new Map<string, InventoryLocationMaster>();
  private processedEvents = new Set<string>();
  private receivedByPayment = new Map<string, { qty: number; valueRp: bigint }>();
  refunds = new Map<string, RefundRecord>();
  refundReceipts = new Map<string, RefundReceiptRecord>();
  private usedReferences = new Set<string>();

  constructor(private finance: FinanceService) {}

  registerItem(input: {
    code: string;
    name: string;
    category: string;
    unit: string;
    kind: 'consumable' | 'asset';
    minStock?: number;
    condition?: string;
    pic?: string;
  }): InventoryItemMaster {
    const code = input.code.trim().toUpperCase();
    const existing = [...this.items.values()].find((i) => i.code === code);
    const id = existing?.id ?? code;
    const item: InventoryItemMaster = {
      id,
      code,
      name: input.name.trim(),
      category: input.category.trim() || 'Umum',
      unit: input.unit.trim() || 'unit',
      kind: input.kind,
      minStock: Math.max(0, Math.trunc(input.minStock ?? 0)),
      condition: input.condition?.trim(),
      pic: input.pic?.trim(),
      qrCode: `KDN-INV:${code}`,
    };
    this.items.set(item.id, item);
    return item;
  }

  registerLocation(input: {
    code: string;
    name: string;
    kind: 'warehouse' | 'room';
  }): InventoryLocationMaster {
    const code = input.code.trim().toUpperCase();
    const loc: InventoryLocationMaster = {
      id: code,
      code,
      name: input.name.trim(),
      kind: input.kind,
    };
    this.locations.set(loc.id, loc);
    return loc;
  }

  getLowStockAlerts(): Array<{ item: InventoryItemMaster; totalOnHand: number }> {
    const alerts: Array<{ item: InventoryItemMaster; totalOnHand: number }> = [];
    for (const item of this.items.values()) {
      if (item.minStock <= 0) continue;
      let total = 0;
      for (const bal of this.balances.values()) {
        if (bal.itemId === item.code || bal.itemId === item.id) {
          total += bal.onHand;
        }
      }
      if (total <= item.minStock) {
        alerts.push({ item, totalOnHand: total });
      }
    }
    return alerts;
  }

  transferStock(input: {
    itemId: string;
    fromLocationId: string;
    toLocationId: string;
    qty: number;
    reason?: string;
  }): { ok?: true; error?: string } {
    if (input.fromLocationId === input.toLocationId) {
      return { error: 'Lokasi asal dan tujuan tidak boleh sama.' };
    }
    if (input.qty <= 0) {
      return { error: 'Kuantitas mutasi harus positif.' };
    }
    const fromBal = this.getOrCreateBalance(input.itemId, input.fromLocationId);
    if (fromBal.onHand < input.qty) {
      return { error: 'Stok pada lokasi asal tidak mencukupi untuk mutasi.' };
    }
    const toBal = this.getOrCreateBalance(input.itemId, input.toLocationId);
    const ev = `xfer:${input.itemId}:${Date.now()}`;
    fromBal.onHand -= input.qty;
    toBal.onHand += input.qty;
    this.moves.push(
      {
        id: crypto.randomUUID(),
        eventKey: `${ev}:out`,
        itemId: input.itemId,
        locationId: input.fromLocationId,
        kind: 'transfer_out',
        deltaQty: -input.qty,
      },
      {
        id: crypto.randomUUID(),
        eventKey: `${ev}:in`,
        itemId: input.itemId,
        locationId: input.toLocationId,
        kind: 'transfer_in',
        deltaQty: input.qty,
      },
    );
    return { ok: true };
  }

  private getOrCreateBalance(itemId: string, locationId: string): StockBalance {
    const key = `${itemId}:${locationId}`;
    let bal = this.balances.get(key);
    if (!bal) {
      bal = { key, itemId, locationId, onHand: 0, reserved: 0 };
      this.balances.set(key, bal);
    }
    return bal;
  }

  /**
   * D11 & D12: Catat penerimaan (lengkap atau parsial), stok masuk, stok keluar otomatis
   * saat serah terima, dan otomatis buat/perbarui refund untuk selisih yang sudah dibayar.
   */
  recordReceipt(input: {
    eventKey: string;
    paymentId: string;
    itemId: string;
    locationId: string;
    paidQty: number;
    unitPriceRp: bigint;
    receivedNowQty: number;
    handoverToApplicant: boolean;
  }): { refund?: RefundRecord; duplicate?: boolean; error?: string } {
    if (this.processedEvents.has(input.eventKey)) {
      return {
        duplicate: true,
        refund: [...this.refunds.values()].find((r) => r.originPaymentId === input.paymentId),
      };
    }
    const payment = this.finance.payments.get(input.paymentId);
    if (!payment || payment.state !== 'paid') {
      return { error: 'Pembayaran asal belum selesai dibayar.' };
    }

    const prev = this.receivedByPayment.get(input.paymentId) ?? { qty: 0, valueRp: 0n };
    if (prev.qty + input.receivedNowQty > input.paidQty) {
      return { error: 'Jumlah diterima melebihi kuantitas yang dibeli.' };
    }

    const bal = this.getOrCreateBalance(input.itemId, input.locationId);
    bal.onHand += input.receivedNowQty;
    this.moves.push({
      id: crypto.randomUUID(),
      eventKey: input.eventKey,
      itemId: input.itemId,
      locationId: input.locationId,
      kind: 'purchase_in',
      deltaQty: input.receivedNowQty,
    });

    if (input.handoverToApplicant) {
      if (bal.onHand < input.receivedNowQty) {
        return { error: 'Stok tidak mencukupi untuk serah terima.' };
      }
      bal.onHand -= input.receivedNowQty;
      this.moves.push({
        id: crypto.randomUUID(),
        eventKey: `${input.eventKey}:out`,
        itemId: input.itemId,
        locationId: input.locationId,
        kind: 'handover_out',
        deltaQty: -input.receivedNowQty,
      });
    }

    const newQty = prev.qty + input.receivedNowQty;
    const newValueRp = prev.valueRp + BigInt(input.receivedNowQty) * input.unitPriceRp;
    this.receivedByPayment.set(input.paymentId, { qty: newQty, valueRp: newValueRp });
    this.processedEvents.add(input.eventKey);

    const paidTotal = payment.actualRp ?? payment.approvedRp;
    let refund = [...this.refunds.values()].find((r) => r.originPaymentId === input.paymentId);
    const verifiedSoFar = refund?.verifiedRp ?? 0n;
    const pendingDiff = paidTotal - newValueRp - verifiedSoFar;

    if (pendingDiff > 0n) {
      const isBudgetEligible =
        payment.kind !== 'capex_goods' &&
        payment.kind !== 'capex_service' &&
        payment.kind !== 'internal_transfer';
      if (!refund) {
        refund = {
          id: crypto.randomUUID(),
          originPaymentId: input.paymentId,
          isBudgetEligible,
          expectedRp: pendingDiff,
          verifiedRp: 0n,
          state: 'pending',
        };
        this.refunds.set(refund.id, refund);
      } else {
        refund.expectedRp = pendingDiff;
      }
    } else if (refund && pendingDiff === 0n && refund.verifiedRp === 0n) {
      refund.expectedRp = 0n;
      refund.state = 'settled_by_goods';
    }

    return { refund };
  }

  submitRefundReceipt(input: {
    refundId: string;
    method: 'cash' | 'transfer';
    amountRp: bigint;
    returnedOn: string;
    reference: string;
    submittedBy: string;
  }): { receipt?: RefundReceiptRecord; error?: string } {
    const refund = this.refunds.get(input.refundId);
    if (!refund) return { error: 'Data refund tidak ditemukan.' };
    if (this.usedReferences.has(input.reference)) {
      return { error: 'Nomor bukti/mutasi sudah pernah digunakan.' };
    }
    if (input.amountRp <= 0n || input.amountRp > refund.expectedRp) {
      return { error: 'Nominal pengembalian melebihi sisa refund.' };
    }
    const receipt: RefundReceiptRecord = {
      id: crypto.randomUUID(),
      refundId: refund.id,
      method: input.method,
      amountRp: input.amountRp,
      returnedOn: input.returnedOn,
      reference: input.reference,
      submittedBy: input.submittedBy,
    };
    this.usedReferences.add(input.reference);
    this.refundReceipts.set(receipt.id, receipt);
    return { receipt };
  }

  /**
   * D1, D11 & D19: Verifikasi bukti refund (tunai/non-tunai).
   * Pulihkan anggaran pada BULAN TANGGAL PENGEMBALIAN (returnedOn), bukan bulan verifikasi.
   */
  verifyRefundReceipt(input: { receiptId: string; verifierId: string; verifiedOn: string }): {
    creditedPeriod?: string;
    creditedRp: bigint;
    error?: string;
  } {
    const receipt = this.refundReceipts.get(input.receiptId);
    if (!receipt) return { creditedRp: 0n, error: 'Bukti refund tidak ditemukan.' };
    if (receipt.verifiedBy) return { creditedRp: 0n, error: 'Bukti refund sudah diverifikasi.' };
    if (receipt.submittedBy === input.verifierId) {
      return {
        creditedRp: 0n,
        error: 'Pengembali dana tidak boleh memverifikasi refund miliknya sendiri (D19).',
      };
    }

    const refund = this.refunds.get(receipt.refundId)!;
    receipt.verifiedBy = input.verifierId;
    receipt.verifiedOn = input.verifiedOn;
    refund.verifiedRp += receipt.amountRp;
    refund.expectedRp -= receipt.amountRp;
    refund.state = refund.expectedRp === 0n ? 'verified' : 'partial';

    // Catat kas masuk sesuai metode
    const targetAccId = receipt.method === 'cash' ? 'acc-school-cash' : 'acc-school-main';
    const targetAcc = this.finance.accounts.get(targetAccId);
    if (targetAcc) {
      targetAcc.balanceRp += receipt.amountRp;
    }

    // D1: Hanya pulihkan pagu jika beban asal memotong anggaran operasional
    if (!refund.isBudgetEligible) {
      return { creditedRp: 0n };
    }

    // D11: Bulan tanggal pengembalian dana aktual
    const refundMonthStart = `${receipt.returnedOn.slice(0, 7)}-01`;
    const period = this.finance.periods.get(refundMonthStart);
    if (!period) {
      return { creditedRp: 0n, error: `Periode ${refundMonthStart} belum dibuka.` };
    }
    period.bookBalanceRp += receipt.amountRp;
    period.entries.push({
      id: crypto.randomUUID(),
      kind: 'refund',
      deltaRp: receipt.amountRp,
      businessOn: receipt.returnedOn,
      refId: receipt.id,
      reason:
        period.state === 'closed'
          ? `Penyesuaian D17: Refund terverifikasi pada periode tertutup (${receipt.method})`
          : `Refund terverifikasi (${receipt.method})`,
    });
    return { creditedPeriod: refundMonthStart, creditedRp: receipt.amountRp };
  }

  /**
   * F05: Buat catatan refund mandiri (mis. sisa uang muka LPJ) yang tertaut ke pembayaran asal.
   */
  createManualRefund(input: {
    originPaymentId: string;
    expectedRp: bigint;
  }): { refund?: RefundRecord; error?: string } {
    const payment = this.finance.payments.get(input.originPaymentId);
    if (!payment || payment.state !== 'paid') {
      return { error: 'Pembayaran asal tidak ditemukan atau belum dibayar.' };
    }
    if (input.expectedRp <= 0n || input.expectedRp > (payment.actualRp ?? payment.approvedRp)) {
      return { error: 'Nominal refund tidak valid atau melebihi nilai pembayaran asal.' };
    }
    const isBudgetEligible =
      payment.kind !== 'capex_goods' &&
      payment.kind !== 'capex_service' &&
      payment.kind !== 'internal_transfer';
    const refund: RefundRecord = {
      id: crypto.randomUUID(),
      originPaymentId: payment.id,
      isBudgetEligible,
      expectedRp: input.expectedRp,
      verifiedRp: 0n,
      state: 'pending',
    };
    this.refunds.set(refund.id, refund);
    return { refund };
  }

  /**
   * F02 / D12: Catat stok keluar otomatis saat serah terima pengajuan stok penuh (buyQty === 0).
   */
  recordFullStockHandover(input: {
    eventKey: string;
    itemId: string;
    locationId: string;
    qty: number;
  }): { ok?: true; error?: string } {
    if (this.processedEvents.has(input.eventKey)) return { ok: true };
    if (input.qty <= 0) return { error: 'Kuantitas serah terima harus positif.' };
    const bal = this.getOrCreateBalance(input.itemId, input.locationId);
    if (bal.onHand < input.qty) {
      return { error: `Stok gudang untuk ${input.itemId} di ${input.locationId} tidak mencukupi.` };
    }
    bal.onHand -= input.qty;
    this.moves.push({
      id: crypto.randomUUID(),
      eventKey: input.eventKey,
      itemId: input.itemId,
      locationId: input.locationId,
      kind: 'handover_out',
      deltaQty: -input.qty,
    });
    this.processedEvents.add(input.eventKey);
    return { ok: true };
  }
}
