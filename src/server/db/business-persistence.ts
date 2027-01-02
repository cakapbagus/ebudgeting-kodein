import type { AccessStore, DelegationRecord } from '../access/store.js';
import type { AttachmentRecord, AttachmentService } from '../modules/attachments.js';
import type { BudgetPeriod, CashAccount, FinanceService, PaymentRecord } from '../modules/finance.js';
import type {
  InventoryRefundService,
  RefundReceiptRecord,
  RefundRecord,
  StockBalance,
  StockMove,
} from '../modules/inventory-refund.js';
import type { NotificationService } from '../modules/notifications.js';
import type {
  JournalRecord,
  PeriodClosureSnapshot,
  ReconciliationService,
} from '../modules/reconciliation.js';
import type { RequestRecord, RequestService, TaskItem } from '../modules/requests.js';
import { createDb } from './client.js';
import {
  attachments,
  autoApproveSettings,
  bankMutations,
  budgetPeriods,
  cashAccounts,
  delegations,
  inventoryItems,
  inventoryLocations,
  journals,
  notifications,
  payments,
  periodClosures,
  refundReceipts,
  refunds,
  requests,
  requestTemplates,
  stockBalances,
  stockMoves,
  tasks,
  webPushSubscriptions,
} from './schema/index.js';

export interface BusinessServicesBundle {
  accessStore: AccessStore;
  requests: RequestService;
  finance: FinanceService;
  inventory: InventoryRefundService;
  reconciliation: ReconciliationService;
  notifications: NotificationService;
  attachments: AttachmentService;
}

function serializeBigInts<T>(value: T): unknown {
  if (typeof value === 'bigint') return { __bigint: value.toString() };
  if (Array.isArray(value)) return value.map(serializeBigInts);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = serializeBigInts(v);
    }
    return out;
  }
  return value;
}

function deserializeBigInts<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => deserializeBigInts(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('__bigint' in rec && typeof rec.__bigint === 'string' && Object.keys(rec).length === 1) {
      return BigInt(rec.__bigint) as unknown as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      out[k] = deserializeBigInts(v);
    }
    return out as T;
  }
  return value as T;
}

export type BusinessDb = ReturnType<typeof createDb>;

export class PostgresBusinessPersistence {
  private readonly db: BusinessDb;
  private writeLock: Promise<void> = Promise.resolve();
  private writePendingCount = 0;
  private activeReads = 0;
  private readDrainResolvers: Array<() => void> = [];
  private inFlightReadHydrate: Promise<void> | null = null;

  constructor(databaseUrlOrDb: string | BusinessDb) {
    this.db = typeof databaseUrlOrDb === 'string' ? createDb(databaseUrlOrDb) : databaseUrlOrDb;
  }

  private decrementActiveReads() {
    this.activeReads = Math.max(0, this.activeReads - 1);
    if (this.activeReads === 0 && this.readDrainResolvers.length > 0) {
      const resolvers = this.readDrainResolvers.splice(0, this.readDrainResolvers.length);
      for (const resolve of resolvers) resolve();
    }
  }

  /**
   * Sinkronisasi per-request untuk lingkungan Serverless multi-instance (Vercel):
   * - Request baca (GET) menunggu write aktif selesai, berbagi 1 hydrate sekuensial dari PostgreSQL,
   *   lalu membaca state terbaru.
   * - Request tulis (POST/PATCH/PUT/DELETE) mengambil exclusive lock, hydrate state terbaru dari
   *   PostgreSQL sebelum mutasi, lalu persist ke PostgreSQL sebelum melepaskan lock.
   */
  async beginRequest(
    bundle: BusinessServicesBundle,
    isWrite: boolean,
  ): Promise<(shouldPersist?: boolean) => Promise<void>> {
    if (isWrite) {
      this.writePendingCount += 1;
      const prevLock = this.writeLock;
      let releaseLock!: () => void;
      this.writeLock = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const release = () => {
        this.writePendingCount = Math.max(0, this.writePendingCount - 1);
        releaseLock();
      };

      await prevLock;
      if (this.activeReads > 0) {
        await new Promise<void>((resolve) => {
          this.readDrainResolvers.push(resolve);
        });
      }

      try {
        await this.hydrate(bundle);
      } catch (err) {
        console.error('[ebudgeting-kodein] Gagal memuat modul bisnis dari PostgreSQL:', err);
        release();
        throw err;
      }

      let finished = false;
      return async (shouldPersist = true) => {
        if (finished) return;
        finished = true;
        try {
          if (shouldPersist) {
            await this.persistAll(bundle);
          }
        } catch (err) {
          console.error('[ebudgeting-kodein] Gagal menyimpan modul bisnis ke PostgreSQL:', err);
          throw err;
        } finally {
          release();
        }
      };
    }

    while (this.writePendingCount > 0) {
      await this.writeLock;
    }
    this.activeReads += 1;
    try {
      if (!this.inFlightReadHydrate) {
        this.inFlightReadHydrate = this.hydrate(bundle).finally(() => {
          this.inFlightReadHydrate = null;
        });
      }
      await this.inFlightReadHydrate;
    } catch (err) {
      console.error('[ebudgeting-kodein] Gagal memuat modul bisnis dari PostgreSQL:', err);
      this.decrementActiveReads();
      throw err;
    }

    let finished = false;
    return async () => {
      if (finished) return;
      finished = true;
      this.decrementActiveReads();
    };
  }

  async ensureReady(bundle: BusinessServicesBundle): Promise<void> {
    await this.hydrate(bundle);
  }

  private async hydrate(bundle: BusinessServicesBundle) {
    // Supavisor transaction mode requires queries to run sequentially without pipelining.
    const delRows = await this.db.select().from(delegations);
    const reqRows = await this.db.select().from(requests);
    const taskRows = await this.db.select().from(tasks);
    const accRows = await this.db.select().from(cashAccounts);
    const periodRows = await this.db.select().from(budgetPeriods);
    const payRows = await this.db.select().from(payments);
    const balRows = await this.db.select().from(stockBalances);
    const moveRows = await this.db.select().from(stockMoves);
    const refRows = await this.db.select().from(refunds);
    const refRecRows = await this.db.select().from(refundReceipts);
    const jRows = await this.db.select().from(journals);
    const cRows = await this.db.select().from(periodClosures);
    const attRows = await this.db.select().from(attachments);
    const notifRows = await this.db.select().from(notifications);
    const tplRows = await this.db.select().from(requestTemplates);
    const autoRows = await this.db.select().from(autoApproveSettings);
    const mutRows = await this.db.select().from(bankMutations);
    const itemRows = await this.db.select().from(inventoryItems);
    const locRows = await this.db.select().from(inventoryLocations);
    const pushRows = await this.db.select().from(webPushSubscriptions);

    bundle.accessStore.delegations.clear();
    for (const r of delRows) {
      const rec: DelegationRecord = {
        id: r.id,
        grantorId: r.grantorId,
        grantorRole: r.grantorRole as DelegationRecord['grantorRole'],
        delegateId: r.granteeId,
        permission: r.permissionCode as DelegationRecord['permission'],
        limitRp: r.limitRp ? BigInt(r.limitRp) : undefined,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        revokedAt: r.revokedAt?.toISOString(),
        reason: r.reason,
      };
      bundle.accessStore.delegations.set(rec.id, rec);
    }

    bundle.requests.requests.clear();
    for (const r of reqRows) {
      const rec = deserializeBigInts<RequestRecord>(r.payload);
      bundle.requests.requests.set(rec.id, rec);
    }

    bundle.requests.tasks.clear();
    for (const r of taskRows) {
      const rec: TaskItem = {
        id: r.id,
        requestId: r.requestId,
        revision: r.revision,
        stage: r.stage as TaskItem['stage'],
        assigneeRole: r.assigneeRole as TaskItem['assigneeRole'],
        state: r.state as TaskItem['state'],
        assignedAt: r.assignedAt.toISOString(),
      };
      bundle.requests.tasks.set(rec.id, rec);
    }

    if (accRows.length > 0) {
      bundle.finance.accounts.clear();
      for (const r of accRows) {
        const acc: CashAccount = {
          id: r.id,
          code: r.code,
          kind: r.kind as CashAccount['kind'],
          label: r.label,
          balanceRp: BigInt(r.balanceRp),
          reservedRp: BigInt(r.reservedRp),
        };
        bundle.finance.accounts.set(acc.id, acc);
      }
    }

    if (periodRows.length > 0) {
      bundle.finance.periods.clear();
      for (const r of periodRows) {
        const p: BudgetPeriod = {
          monthStart: r.monthStart,
          state: r.state as BudgetPeriod['state'],
          bookBalanceRp: BigInt(r.bookBalanceRp),
          heldRp: BigInt(r.heldRp),
          rolloverDone: r.rolloverDone,
          topupDone: r.topupDone,
          entries: deserializeBigInts<BudgetPeriod['entries']>(r.entries),
        };
        bundle.finance.periods.set(p.monthStart, p);
      }
    }

    bundle.finance.payments.clear();
    for (const r of payRows) {
      const pay = deserializeBigInts<PaymentRecord>(r.payload);
      bundle.finance.payments.set(pay.id, pay);
    }

    bundle.inventory.balances.clear();
    for (const r of balRows) {
      const b: StockBalance = {
        key: r.key,
        itemId: r.itemId,
        locationId: r.locationId,
        onHand: r.onHand,
        reserved: r.reserved,
      };
      bundle.inventory.balances.set(b.key, b);
    }

    bundle.inventory.moves.length = 0;
    for (const r of moveRows) {
      const m: StockMove = {
        id: r.id,
        eventKey: r.eventKey,
        itemId: r.itemId,
        locationId: r.locationId,
        kind: r.kind as StockMove['kind'],
        deltaQty: r.deltaQty,
        reason: r.reason ?? undefined,
        actorId: r.actorId ?? undefined,
        actorName: r.actorName ?? undefined,
        createdAt: r.createdAt.toISOString(),
      };
      bundle.inventory.moves.push(m);
    }

    bundle.inventory.refunds.clear();
    for (const r of refRows) {
      const extra = deserializeBigInts<Partial<RefundRecord>>(r.payload);
      const rec: RefundRecord = {
        ...extra,
        id: r.id,
        originPaymentId: r.originPaymentId,
        isBudgetEligible: r.isBudgetEligible,
        expectedRp: BigInt(r.expectedRp),
        verifiedRp: BigInt(r.verifiedRp),
        state: r.state as RefundRecord['state'],
      };
      bundle.inventory.refunds.set(rec.id, rec);
    }

    bundle.inventory.refundReceipts.clear();
    for (const r of refRecRows) {
      const rec: RefundReceiptRecord = {
        id: r.id,
        refundId: r.refundId,
        method: r.method as RefundReceiptRecord['method'],
        amountRp: BigInt(r.amountRp),
        returnedOn: r.returnedOn,
        reference: r.reference,
        submittedBy: r.submittedBy,
        verifiedBy: r.verifiedBy ?? undefined,
        verifiedOn: r.verifiedOn ?? undefined,
      };
      bundle.inventory.refundReceipts.set(rec.id, rec);
    }

    bundle.reconciliation.journals.clear();
    for (const r of jRows) {
      const j: JournalRecord = {
        id: r.id,
        periodMonthStart: r.periodMonthStart,
        postedOn: r.postedOn,
        kind: r.kind as JournalRecord['kind'],
        correctsId: r.correctsId ?? undefined,
        reason: r.reason ?? undefined,
        postedBy: r.postedBy,
        lines: deserializeBigInts<JournalRecord['lines']>(r.lines),
      };
      bundle.reconciliation.journals.set(j.id, j);
    }

    bundle.reconciliation.closures.clear();
    for (const r of cRows) {
      const snap: PeriodClosureSnapshot = {
        periodMonthStart: r.periodMonthStart,
        closedBy: r.closedBy,
        closedAt: r.closedAt.toISOString(),
        bookBalanceRp: BigInt(r.bookBalanceRp),
        heldRp: BigInt(r.heldRp),
      };
      bundle.reconciliation.closures.set(snap.periodMonthStart, snap);
    }

    bundle.attachments.records.clear();
    for (const r of attRows) {
      const att: AttachmentRecord = {
        id: r.id,
        ownerId: r.ownerId,
        requestId: r.requestId ?? undefined,
        category: r.category as AttachmentRecord['category'],
        fileName: r.fileName,
        mime: r.mime,
        sizeBytes: r.sizeBytes,
        publicId: r.publicId,
        url: r.url,
        createdAt: r.createdAt.toISOString(),
      };
      bundle.attachments.records.set(att.id, att);
    }

    bundle.notifications.inbox.length = 0;
    for (const r of notifRows) {
      bundle.notifications.inbox.push({
        userId: r.recipientId,
        eventId: r.id,
        requestId: r.requestId ?? undefined,
        summary: r.summary,
        read: Boolean(r.readAt),
      });
    }

    bundle.requests.templates.clear();
    for (const r of tplRows) {
      const tpl = deserializeBigInts<import('../modules/requests.js').RequestTemplate>(r.payload);
      bundle.requests.templates.set(tpl.id, tpl);
    }

    bundle.requests.autoApproveSettings.clear();
    for (const r of autoRows) {
      bundle.requests.autoApproveSettings.set(r.key, {
        key: r.key,
        userId: r.userId,
        role: r.role as import('../../shared/permissions.js').RoleCode,
        technicalEnabled: r.technicalEnabled,
        approvalEnabled: r.approvalEnabled,
        updatedAt: r.updatedAt.toISOString(),
      });
    }

    bundle.reconciliation.bankMutations.clear();
    for (const r of mutRows) {
      bundle.reconciliation.bankMutations.set(r.id, {
        id: r.id,
        accountId: r.accountId,
        txDate: r.txDate,
        reference: r.reference,
        description: r.description,
        debitRp: BigInt(r.debitRp),
        creditRp: BigInt(r.creditRp),
        matchedPaymentId: r.matchedPaymentId ?? undefined,
        status: r.status as 'matched' | 'unmatched',
        importedAt: r.importedAt.toISOString(),
      });
    }

    bundle.inventory.items.clear();
    for (const r of itemRows) {
      bundle.inventory.items.set(r.id, {
        id: r.id,
        code: r.code,
        name: r.name,
        category: r.category,
        unit: r.unit,
        kind: r.kind as 'consumable' | 'asset',
        minStock: r.minStock,
        condition: r.condition ?? undefined,
        pic: r.pic ?? undefined,
        qrCode: r.qrCode,
        archived: r.archived,
        lowStockNotified: r.lowStockNotified,
      });
    }

    bundle.inventory.locations.clear();
    for (const r of locRows) {
      bundle.inventory.locations.set(r.id, {
        id: r.id,
        code: r.code,
        name: r.name,
        kind: r.kind as 'warehouse' | 'room' | 'staff_custody',
        pic: r.pic ?? undefined,
        notes: r.notes ?? undefined,
        archived: r.archived,
      });
    }

    bundle.notifications.pushSubscriptions.clear();
    for (const r of pushRows) {
      bundle.notifications.pushSubscriptions.set(r.id, {
        id: r.id,
        userId: r.userId,
        endpoint: r.endpoint,
        p256dh: r.p256dh,
        auth: r.auth,
        userAgent: r.userAgent ?? undefined,
        createdAt: r.createdAt.toISOString(),
      });
    }
  }

  enqueueSync(bundle: BusinessServicesBundle) {
    this.writeLock = this.writeLock
      .then(() => this.persistAll(bundle))
      .catch((err) => {
        console.error('[ebudgeting-kodein] Gagal menyimpan modul bisnis ke PostgreSQL:', err);
      });
  }

  flush(): Promise<void> {
    return this.writeLock;
  }

  private async persistAll(bundle: BusinessServicesBundle) {
    const now = new Date();
    for (const d of bundle.accessStore.delegations.values()) {
      await this.db
        .insert(delegations)
        .values({
          id: d.id,
          grantorId: d.grantorId,
          grantorRole: d.grantorRole,
          granteeId: d.delegateId,
          permissionCode: d.permission,
          limitRp: d.limitRp !== undefined ? d.limitRp.toString() : null,
          startsAt: new Date(d.startsAt),
          endsAt: new Date(d.endsAt),
          revokedAt: d.revokedAt ? new Date(d.revokedAt) : null,
          reason: d.reason,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: delegations.id,
          set: { revokedAt: d.revokedAt ? new Date(d.revokedAt) : null, updatedAt: now },
        });
    }

    for (const r of bundle.requests.requests.values()) {
      const payload = serializeBigInts(r) as Record<string, unknown>;
      await this.db
        .insert(requests)
        .values({
          id: r.id,
          number: r.number ?? null,
          kind: r.kind,
          applicantId: r.applicantId,
          applicantRole: r.applicantRole,
          title: r.title,
          status: r.status,
          revision: r.revision,
          version: r.version,
          totalRp: r.totalRp.toString(),
          payload,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: requests.id,
          set: {
            number: r.number ?? null,
            title: r.title,
            status: r.status,
            revision: r.revision,
            version: r.version,
            totalRp: r.totalRp.toString(),
            payload,
            updatedAt: now,
          },
        });
    }

    for (const t of bundle.requests.tasks.values()) {
      await this.db
        .insert(tasks)
        .values({
          id: t.id,
          requestId: t.requestId,
          revision: t.revision,
          stage: t.stage,
          assigneeRole: t.assigneeRole,
          state: t.state,
          assignedAt: new Date(t.assignedAt),
        })
        .onConflictDoUpdate({
          target: tasks.id,
          set: { state: t.state },
        });
    }

    for (const a of bundle.finance.accounts.values()) {
      await this.db
        .insert(cashAccounts)
        .values({
          id: a.id,
          code: a.code,
          kind: a.kind,
          label: a.label,
          balanceRp: a.balanceRp.toString(),
          reservedRp: a.reservedRp.toString(),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: cashAccounts.id,
          set: {
            label: a.label,
            balanceRp: a.balanceRp.toString(),
            reservedRp: a.reservedRp.toString(),
            updatedAt: now,
          },
        });
    }

    for (const p of bundle.finance.periods.values()) {
      const entries = serializeBigInts(p.entries) as Array<Record<string, unknown>>;
      await this.db
        .insert(budgetPeriods)
        .values({
          monthStart: p.monthStart,
          state: p.state,
          bookBalanceRp: p.bookBalanceRp.toString(),
          heldRp: p.heldRp.toString(),
          rolloverDone: p.rolloverDone,
          topupDone: p.topupDone,
          entries,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: budgetPeriods.monthStart,
          set: {
            state: p.state,
            bookBalanceRp: p.bookBalanceRp.toString(),
            heldRp: p.heldRp.toString(),
            rolloverDone: p.rolloverDone,
            topupDone: p.topupDone,
            entries,
            updatedAt: now,
          },
        });
    }

    for (const pay of bundle.finance.payments.values()) {
      const payload = serializeBigInts(pay) as Record<string, unknown>;
      await this.db
        .insert(payments)
        .values({
          id: pay.id,
          requestId: pay.requestId,
          kind: pay.kind,
          sourceAccountId: pay.sourceAccountId,
          destinationAccountId: pay.destinationAccountId,
          approvedRp: pay.approvedRp.toString(),
          actualRp: pay.actualRp !== undefined ? pay.actualRp.toString() : null,
          state: pay.state,
          budgetPeriod: pay.budgetPeriod ?? null,
          payload,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: payments.id,
          set: {
            actualRp: pay.actualRp !== undefined ? pay.actualRp.toString() : null,
            state: pay.state,
            budgetPeriod: pay.budgetPeriod ?? null,
            payload,
            updatedAt: now,
          },
        });
    }

    for (const b of bundle.inventory.balances.values()) {
      await this.db
        .insert(stockBalances)
        .values({
          key: b.key,
          itemId: b.itemId,
          locationId: b.locationId,
          onHand: b.onHand,
          reserved: b.reserved,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: stockBalances.key,
          set: { onHand: b.onHand, reserved: b.reserved, updatedAt: now },
        });
    }

    for (const m of bundle.inventory.moves) {
      await this.db
        .insert(stockMoves)
        .values({
          id: m.id,
          eventKey: m.eventKey,
          itemId: m.itemId,
          locationId: m.locationId,
          kind: m.kind,
          deltaQty: m.deltaQty,
          reason: m.reason ?? null,
          actorId: m.actorId ?? null,
          actorName: m.actorName ?? null,
          createdAt: m.createdAt ? new Date(m.createdAt) : now,
        })
        .onConflictDoNothing({ target: stockMoves.id });
    }

    for (const ref of bundle.inventory.refunds.values()) {
      const payload = serializeBigInts(ref) as Record<string, unknown>;
      await this.db
        .insert(refunds)
        .values({
          id: ref.id,
          originPaymentId: ref.originPaymentId,
          isBudgetEligible: ref.isBudgetEligible,
          expectedRp: ref.expectedRp.toString(),
          verifiedRp: ref.verifiedRp.toString(),
          state: ref.state,
          payload,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: refunds.id,
          set: {
            expectedRp: ref.expectedRp.toString(),
            verifiedRp: ref.verifiedRp.toString(),
            state: ref.state,
            payload,
            updatedAt: now,
          },
        });
    }

    for (const rec of bundle.inventory.refundReceipts.values()) {
      await this.db
        .insert(refundReceipts)
        .values({
          id: rec.id,
          refundId: rec.refundId,
          method: rec.method,
          amountRp: rec.amountRp.toString(),
          returnedOn: rec.returnedOn,
          reference: rec.reference,
          submittedBy: rec.submittedBy,
          verifiedBy: rec.verifiedBy ?? null,
          verifiedOn: rec.verifiedOn ?? null,
          payload: {},
        })
        .onConflictDoUpdate({
          target: refundReceipts.id,
          set: {
            verifiedBy: rec.verifiedBy ?? null,
            verifiedOn: rec.verifiedOn ?? null,
          },
        });
    }

    for (const j of bundle.reconciliation.journals.values()) {
      await this.db
        .insert(journals)
        .values({
          id: j.id,
          periodMonthStart: j.periodMonthStart,
          postedOn: j.postedOn,
          kind: j.kind,
          correctsId: j.correctsId ?? null,
          reason: j.reason ?? null,
          postedBy: j.postedBy,
          lines: serializeBigInts(j.lines) as Array<Record<string, unknown>>,
        })
        .onConflictDoNothing({ target: journals.id });
    }

    for (const c of bundle.reconciliation.closures.values()) {
      await this.db
        .insert(periodClosures)
        .values({
          periodMonthStart: c.periodMonthStart,
          closedBy: c.closedBy,
          closedAt: new Date(c.closedAt),
          bookBalanceRp: c.bookBalanceRp.toString(),
          heldRp: c.heldRp.toString(),
        })
        .onConflictDoNothing({ target: periodClosures.periodMonthStart });
    }

    for (const att of bundle.attachments.records.values()) {
      await this.db
        .insert(attachments)
        .values({
          id: att.id,
          ownerId: att.ownerId,
          requestId: att.requestId ?? null,
          category: att.category,
          fileName: att.fileName,
          mime: att.mime,
          sizeBytes: att.sizeBytes,
          publicId: att.publicId,
          url: att.url,
          createdAt: new Date(att.createdAt),
        })
        .onConflictDoNothing({ target: attachments.id });
    }

    for (const n of bundle.notifications.inbox) {
      await this.db
        .insert(notifications)
        .values({
          id: n.eventId,
          recipientId: n.userId,
          requestId: n.requestId ?? null,
          eventType: 'status_update',
          summary: n.summary,
          readAt: n.read ? now : null,
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: notifications.id,
          set: { readAt: n.read ? now : null },
        });
    }

    for (const tpl of bundle.requests.templates.values()) {
      const payload = serializeBigInts(tpl) as Record<string, unknown>;
      await this.db
        .insert(requestTemplates)
        .values({
          id: tpl.id,
          ownerId: tpl.ownerId,
          kind: tpl.kind,
          title: tpl.title,
          frequency: tpl.frequency,
          favorite: tpl.favorite,
          approved: tpl.approved,
          version: tpl.version,
          totalRp: tpl.totalRp.toString(),
          payload,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: requestTemplates.id,
          set: {
            title: tpl.title,
            frequency: tpl.frequency,
            favorite: tpl.favorite,
            approved: tpl.approved,
            version: tpl.version,
            totalRp: tpl.totalRp.toString(),
            payload,
            updatedAt: now,
          },
        });
    }

    for (const s of bundle.requests.autoApproveSettings.values()) {
      await this.db
        .insert(autoApproveSettings)
        .values({
          key: s.key,
          userId: s.userId,
          role: s.role,
          technicalEnabled: s.technicalEnabled,
          approvalEnabled: s.approvalEnabled,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: autoApproveSettings.key,
          set: {
            technicalEnabled: s.technicalEnabled,
            approvalEnabled: s.approvalEnabled,
            updatedAt: now,
          },
        });
    }

    for (const m of bundle.reconciliation.bankMutations.values()) {
      await this.db
        .insert(bankMutations)
        .values({
          id: m.id,
          accountId: m.accountId,
          txDate: m.txDate,
          reference: m.reference,
          description: m.description,
          debitRp: m.debitRp.toString(),
          creditRp: m.creditRp.toString(),
          matchedPaymentId: m.matchedPaymentId ?? null,
          status: m.status,
          importedAt: new Date(m.importedAt),
        })
        .onConflictDoUpdate({
          target: bankMutations.id,
          set: { matchedPaymentId: m.matchedPaymentId ?? null, status: m.status },
        });
    }

    for (const item of bundle.inventory.items.values()) {
      await this.db
        .insert(inventoryItems)
        .values({
          id: item.id,
          code: item.code,
          name: item.name,
          category: item.category,
          unit: item.unit,
          kind: item.kind,
          minStock: item.minStock,
          condition: item.condition ?? null,
          pic: item.pic ?? null,
          qrCode: item.qrCode,
          archived: Boolean(item.archived),
          lowStockNotified: Boolean(item.lowStockNotified),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: inventoryItems.id,
          set: {
            name: item.name,
            category: item.category,
            unit: item.unit,
            kind: item.kind,
            minStock: item.minStock,
            condition: item.condition ?? null,
            pic: item.pic ?? null,
            archived: Boolean(item.archived),
            lowStockNotified: Boolean(item.lowStockNotified),
            updatedAt: now,
          },
        });
    }

    for (const loc of bundle.inventory.locations.values()) {
      await this.db
        .insert(inventoryLocations)
        .values({
          id: loc.id,
          code: loc.code,
          name: loc.name,
          kind: loc.kind,
          pic: loc.pic ?? null,
          notes: loc.notes ?? null,
          archived: Boolean(loc.archived),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: inventoryLocations.id,
          set: {
            name: loc.name,
            kind: loc.kind,
            pic: loc.pic ?? null,
            notes: loc.notes ?? null,
            archived: Boolean(loc.archived),
            updatedAt: now,
          },
        });
    }

    for (const sub of bundle.notifications.pushSubscriptions.values()) {
      await this.db
        .insert(webPushSubscriptions)
        .values({
          id: sub.id,
          userId: sub.userId,
          endpoint: sub.endpoint,
          p256dh: sub.p256dh,
          auth: sub.auth,
          userAgent: sub.userAgent ?? null,
          createdAt: new Date(sub.createdAt),
        })
        .onConflictDoNothing({ target: webPushSubscriptions.id });
    }
  }
}
