import type { RequestKind } from '../../shared/domain.js';
import { hasRolePermission } from '../../shared/permissions.js';
import { Hono } from 'hono';
import { type AppEnv, requireAuth, requirePermission } from '../access/middleware.js';
import type { AccessStore } from '../access/store.js';
import type { ApiKeyManager } from '../modules/api-keys.js';
import type { AccountKind, FinanceService } from '../modules/finance.js';
import type { InventoryRefundService } from '../modules/inventory-refund.js';
import type { NotificationService } from '../modules/notifications.js';
import type { ReconciliationService } from '../modules/reconciliation.js';
import type { RequestRecord, RequestService } from '../modules/requests.js';

export interface WorkspaceServices {
  store: AccessStore;
  requests: RequestService;
  finance: FinanceService;
  inventory: InventoryRefundService;
  reconciliation: ReconciliationService;
  notifications: NotificationService;
  apiKeyManager: ApiKeyManager;
}

function serializeRequest(r: RequestRecord) {
  return {
    id: r.id,
    number: r.number ?? null,
    kind: r.kind,
    applicant_id: r.applicantId,
    applicant_role: r.applicantRole,
    title: r.title,
    reason: r.reason ?? null,
    urgent: r.urgent,
    urgency_reason: r.urgencyReason ?? null,
    status: r.status,
    revision: r.revision,
    total_rp: Number(r.totalRp),
    lpj_due_on: r.lpjDueOn ?? null,
    reimburse_due_on: r.reimburseDueOn ?? null,
    anti_split_flagged: r.antiSplitFlagged,
    first_sent_at: r.firstSentAt ?? null,
    lines: r.lines.map((l) => ({
      line_no: l.lineNo,
      description: l.description,
      requested_qty: l.requestedQty,
      allocated_qty: l.allocatedQty,
      buy_qty: l.buyQty,
      unit_price_rp: Number(l.unitPriceRp),
      subtotal_rp: Number(l.subtotalRp),
    })),
    decisions: r.decisions.map((d) => ({
      id: d.id,
      stage: d.stage,
      result: d.result,
      mode: d.mode,
      actor_id: d.actorId,
      actor_role: d.actorRole,
      reason: d.reason ?? null,
      decided_at: d.decidedAt,
    })),
    status_events: r.statusEvents.map((e) => ({
      seq: e.seq,
      from_state: e.fromState ?? null,
      to_state: e.toState,
      actor_id: e.actorId,
      reason: e.reason ?? null,
      occurred_at: e.occurredAt,
    })),
  };
}

function currentMonthStart(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

export function createWorkspaceRoutes(deps: WorkspaceServices) {
  const { store, requests, finance, inventory, reconciliation, notifications, apiKeyManager } =
    deps;
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth(store));

  // 1. Dashboard summary
  router.get('/dashboard', (c) => {
    const actor = c.get('actor');
    const allRequests = [...requests.requests.values()].filter((r) => !r.deletedAt);
    const myRequests = allRequests.filter((r) => r.applicantId === actor.user.id);
    const openTasks = [...requests.tasks.values()].filter(
      (t) => t.state === 'open' && t.assigneeRole === actor.activeRole,
    );
    const unreadNotifs = notifications.inbox.filter(
      (n) => n.userId === actor.user.id && !n.read,
    ).length;

    const canReadBudget = hasRolePermission(actor.activeRole, 'budget.read');
    const monthStart = currentMonthStart();
    const activePeriod = finance.periods.get(monthStart);

    return c.json({
      active_role: actor.activeRole,
      counts: {
        open_tasks: openTasks.length,
        my_requests_active: myRequests.filter(
          (r) => !['completed', 'rejected', 'cancelled'].includes(r.status),
        ).length,
        my_requests_total: myRequests.length,
        unread_notifications: unreadNotifs,
      },
      budget:
        canReadBudget && activePeriod
          ? {
              month_start: activePeriod.monthStart,
              state: activePeriod.state,
              book_balance_rp: Number(activePeriod.bookBalanceRp),
              held_rp: Number(activePeriod.heldRp),
              available_rp: Number(finance.getAvailableBudget(monthStart)),
            }
          : null,
      recent_requests: myRequests.slice(-5).reverse().map(serializeRequest),
    });
  });

  // 2. Tasks (Tugas saya)
  router.get('/tugas', (c) => {
    const actor = c.get('actor');
    const items = [...requests.tasks.values()]
      .filter((t) => t.state === 'open' && t.assigneeRole === actor.activeRole)
      .map((t) => {
        const req = requests.requests.get(t.requestId);
        return {
          id: t.id,
          request_id: t.requestId,
          request_number: req?.number ?? null,
          request_title: req?.title ?? 'Pengajuan',
          request_kind: req?.kind ?? 'goods',
          request_total_rp: req ? Number(req.totalRp) : 0,
          urgent: req?.urgent ?? false,
          stage: t.stage,
          assignee_role: t.assigneeRole,
          assigned_at: t.assignedAt,
        };
      });
    return c.json({ items });
  });

  router.post('/tugas/:requestId/keputusan', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      result?: 'approve' | 'reject' | 'revise';
      reason?: string;
    } | null;
    if (!body?.result || !['approve', 'reject', 'revise'].includes(body.result)) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Keputusan harus approve, reject, atau revise.', request_id: reqId },
        422,
      );
    }
    const res = requests.decide(actor, c.req.param('requestId'), body.result, body.reason);
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Keputusan gagal.', request_id: reqId }, 409);
    }
    notifications.enqueueStatusUpdate({
      eventId: crypto.randomUUID(),
      requestId: res.request.id,
      requestNumber: res.request.number ?? res.request.id.slice(0, 8),
      newStatusLabel: res.request.status,
      applicantId: res.request.applicantId,
      groupChannelId: 'default-group',
      appUrl: '',
    });
    return c.json({ request: serializeRequest(res.request) });
  });

  // 3. Requests (Pengajuan)
  router.get('/pengajuan', (c) => {
    const actor = c.get('actor');
    const canSeeAll =
      hasRolePermission(actor.activeRole, 'budget.read') ||
      hasRolePermission(actor.activeRole, 'goods.technical.review') ||
      hasRolePermission(actor.activeRole, 'payment.execute');
    const list = [...requests.requests.values()]
      .filter((r) => !r.deletedAt && (canSeeAll || r.applicantId === actor.user.id))
      .reverse()
      .map(serializeRequest);
    return c.json({ items: list });
  });

  router.post('/pengajuan', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      kind?: RequestKind;
      title?: string;
      reason?: string;
      urgent?: boolean;
      urgency_reason?: string;
      submit_now?: boolean;
      lines?: Array<{
        description: string;
        requested_qty: number;
        unit_price_rp: number;
      }>;
    } | null;

    if (!body?.kind || !body.title?.trim() || !Array.isArray(body.lines) || body.lines.length === 0) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Jenis, judul, dan minimal satu rincian barang/dana wajib diisi.',
          request_id: reqId,
        },
        422,
      );
    }

    const canCreate =
      hasRolePermission(actor.activeRole, 'request.goods.create') ||
      hasRolePermission(actor.activeRole, 'request.funds.create') ||
      hasRolePermission(actor.activeRole, 'request.capex.create') ||
      hasRolePermission(actor.activeRole, 'budget.increase.request');
    if (!canCreate) {
      return c.json(
        { code: 'FORBIDDEN', message: 'Peran Anda tidak memiliki izin membuat pengajuan.', request_id: reqId },
        403,
      );
    }

    const draft = requests.createDraft(actor, {
      kind: body.kind,
      title: body.title.trim(),
      reason: body.reason?.trim(),
      urgent: Boolean(body.urgent),
      urgencyReason: body.urgency_reason?.trim(),
      lines: body.lines.map((l) => ({
        description: l.description.trim(),
        requestedQty: Math.max(1, Number(l.requested_qty) || 1),
        unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
      })),
    });

    if (body.submit_now) {
      const submitted = requests.submit(actor, draft.id);
      if (submitted.error || !submitted.request) {
        return c.json({ code: 'CONFLICT', message: submitted.error ?? 'Pengiriman gagal.', request_id: reqId }, 409);
      }
      notifications.enqueueNewSubmission({
        eventId: crypto.randomUUID(),
        requestId: submitted.request.id,
        requestNumber: submitted.request.number ?? submitted.request.id.slice(0, 8),
        groupChannelId: 'default-group',
        appUrl: '',
      });
      return c.json({ request: serializeRequest(submitted.request) }, 201);
    }

    return c.json({ request: serializeRequest(draft) }, 201);
  });

  router.get('/pengajuan/:id', (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const record = requests.requests.get(c.req.param('id'));
    if (!record || record.deletedAt) {
      return c.json({ code: 'NOT_FOUND', message: 'Pengajuan tidak ditemukan.', request_id: reqId }, 404);
    }
    return c.json({ request: serializeRequest(record) });
  });

  router.post('/pengajuan/:id/kirim', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const res = requests.submit(actor, c.req.param('id'));
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Pengiriman gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request) });
  });

  router.post('/pengajuan/:id/batal', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { reason?: string } | null;
    const res = requests.cancelBeforePayment(
      actor,
      c.req.param('id'),
      body?.reason?.trim() || 'Dibatalkan oleh pemohon',
    );
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Pembatalan gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request) });
  });

  // 4. Receipts & LPJ (Penerimaan & LPJ)
  router.get('/penerimaan', (c) => {
    const paidPayments = [...finance.payments.values()]
      .filter((p) => p.state === 'paid')
      .map((p) => ({
        id: p.id,
        request_id: p.requestId,
        kind: p.kind,
        approved_rp: Number(p.approvedRp),
        actual_rp: p.actualRp ? Number(p.actualRp) : Number(p.approvedRp),
        paid_on: p.paidOn ?? null,
      }));
    const refunds = [...inventory.refunds.values()].map((r) => ({
      id: r.id,
      origin_payment_id: r.originPaymentId,
      expected_rp: Number(r.expectedRp),
      verified_rp: Number(r.verifiedRp),
      state: r.state,
    }));
    return c.json({ paid_payments: paidPayments, refunds });
  });

  router.post('/penerimaan', async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      payment_id?: string;
      item_id?: string;
      location_id?: string;
      paid_qty?: number;
      unit_price_rp?: number;
      received_qty?: number;
      handover_to_applicant?: boolean;
    } | null;

    if (!body?.payment_id || !body.item_id?.trim() || !body.location_id?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'ID pembayaran, barang, dan lokasi wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = inventory.recordReceipt({
      eventKey: `rcpt:${body.payment_id}:${Date.now()}`,
      paymentId: body.payment_id,
      itemId: body.item_id.trim(),
      locationId: body.location_id.trim(),
      paidQty: Math.max(1, Number(body.paid_qty) || 1),
      unitPriceRp: BigInt(Math.max(0, Math.round(Number(body.unit_price_rp) || 0))),
      receivedNowQty: Math.max(1, Number(body.received_qty) || 1),
      handoverToApplicant: Boolean(body.handover_to_applicant),
    });
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    return c.json({
      ok: true,
      refund: res.refund
        ? {
            id: res.refund.id,
            expected_rp: Number(res.refund.expectedRp),
            state: res.refund.state,
          }
        : null,
    });
  });

  // 5. Budget (Anggaran)
  router.get('/anggaran', requirePermission(store, 'budget.read'), (c) => {
    const periods = [...finance.periods.values()].map((p) => ({
      month_start: p.monthStart,
      state: p.state,
      book_balance_rp: Number(p.bookBalanceRp),
      held_rp: Number(p.heldRp),
      available_rp: Number(finance.getAvailableBudget(p.monthStart)),
      entries: p.entries.map((e) => ({
        id: e.id,
        kind: e.kind,
        delta_rp: Number(e.deltaRp),
        business_on: e.businessOn,
        reason: e.reason ?? null,
      })),
    }));
    return c.json({ periods });
  });

  router.post('/anggaran/periode', requirePermission(store, 'budget.plan.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      month_start?: string;
      topup_rp?: number;
    } | null;
    if (!body?.month_start || !/^\d{4}-\d{2}-01$/.test(body.month_start)) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Format periode harus YYYY-MM-01.', request_id: reqId },
        422,
      );
    }
    const period = finance.openPeriod(
      body.month_start,
      undefined,
      BigInt(Math.max(0, Math.round(Number(body.topup_rp) || 0))),
    );
    return c.json(
      {
        period: {
          month_start: period.monthStart,
          state: period.state,
          book_balance_rp: Number(period.bookBalanceRp),
          held_rp: Number(period.heldRp),
          available_rp: Number(finance.getAvailableBudget(period.monthStart)),
        },
      },
      201,
    );
  });

  // 6. Payments (Pembayaran)
  router.get('/pembayaran', (c) => {
    const actor = c.get('actor');
    if (
      !hasRolePermission(actor.activeRole, 'payment.execute') &&
      !hasRolePermission(actor.activeRole, 'purchase.execute')
    ) {
      return c.json({ code: 'FORBIDDEN', message: 'Izin tidak mencukupi.' }, 403);
    }
    const payments = [...finance.payments.values()].map((p) => ({
      id: p.id,
      request_id: p.requestId,
      kind: p.kind,
      source_account_id: p.sourceAccountId,
      destination_account_id: p.destinationAccountId,
      approved_rp: Number(p.approvedRp),
      actual_rp: p.actualRp ? Number(p.actualRp) : null,
      state: p.state,
      budget_period: p.budgetPeriod ?? null,
      paid_on: p.paidOn ?? null,
    }));
    const approvedRequests = [...requests.requests.values()]
      .filter((r) => r.status === 'approved')
      .map(serializeRequest);
    const accounts = [...finance.accounts.values()].map((a) => ({
      id: a.id,
      code: a.code,
      label: a.label,
      kind: a.kind,
      balance_rp: Number(a.balanceRp),
    }));
    return c.json({ payments, approved_requests: approvedRequests, accounts });
  });

  router.post('/pembayaran/siapkan', requirePermission(store, 'payment.execute'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      request_id?: string;
      source_account_id?: string;
      destination_account_id?: string;
    } | null;
    if (!body?.request_id || !body.source_account_id || !body.destination_account_id) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Pengajuan, rekening sumber, dan tujuan wajib diisi.', request_id: reqId },
        422,
      );
    }
    const req = requests.requests.get(body.request_id);
    if (!req) {
      return c.json({ code: 'NOT_FOUND', message: 'Pengajuan tidak ditemukan.', request_id: reqId }, 404);
    }
    const prepared = finance.preparePayment({
      requestId: req.id,
      kind: req.kind,
      sourceAccountId: body.source_account_id,
      destinationAccountId: body.destination_account_id,
      approvedRp: req.totalRp,
      currentMonthStart: currentMonthStart(),
      isPersonalFinance: req.isPersonalFinance,
    });
    if (prepared.error || !prepared.payment) {
      return c.json({ code: 'CONFLICT', message: prepared.error ?? 'Gagal menyiapkan pembayaran.', request_id: reqId }, 409);
    }
    return c.json({ payment: { id: prepared.payment.id, state: prepared.payment.state } }, 201);
  });

  router.post('/pembayaran/:id/selesai', requirePermission(store, 'payment.execute'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const paymentId = c.req.param('id') ?? '';
    const started = finance.startPayment(paymentId, actor.user.id);
    if (started.error) {
      return c.json({ code: 'CONFLICT', message: started.error, request_id: reqId }, 409);
    }
    const paid = finance.recordPaymentResult({
      paymentId,
      outcome: 'paid',
      paidOn: new Date().toISOString().slice(0, 10),
      proofId: `proof-${Date.now()}`,
    });
    if (paid.error) {
      return c.json({ code: 'CONFLICT', message: paid.error, request_id: reqId }, 409);
    }
    return c.json({ payment: { id: paymentId, state: paid.payment?.state } });
  });

  // 7. Cash & Accounts (Rekening & kas)
  router.get('/kas', requirePermission(store, 'cash.manage'), (c) => {
    const accounts = [...finance.accounts.values()].map((a) => ({
      id: a.id,
      code: a.code,
      kind: a.kind,
      label: a.label,
      balance_rp: Number(a.balanceRp),
      reserved_rp: Number(a.reservedRp),
    }));
    return c.json({ accounts });
  });

  router.post('/kas', requirePermission(store, 'cash.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      code?: string;
      label?: string;
      kind?: AccountKind;
      balance_rp?: number;
    } | null;
    if (!body?.code?.trim() || !body.label?.trim() || !body.kind) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Kode, nama rekening, dan jenis wajib diisi.', request_id: reqId },
        422,
      );
    }
    const id = `acc-${crypto.randomUUID().slice(0, 8)}`;
    const account = {
      id,
      code: body.code.trim().toUpperCase(),
      kind: body.kind,
      label: body.label.trim(),
      balanceRp: BigInt(Math.max(0, Math.round(Number(body.balance_rp) || 0))),
      reservedRp: 0n,
    };
    finance.accounts.set(id, account);
    return c.json(
      {
        account: {
          id: account.id,
          code: account.code,
          kind: account.kind,
          label: account.label,
          balance_rp: Number(account.balanceRp),
          reserved_rp: 0,
        },
      },
      201,
    );
  });

  // 8. Inventory (Inventori)
  router.get('/inventori', (c) => {
    const actor = c.get('actor');
    if (
      !hasRolePermission(actor.activeRole, 'inventory.manage') &&
      !hasRolePermission(actor.activeRole, 'inventory.lookup')
    ) {
      return c.json({ code: 'FORBIDDEN', message: 'Izin tidak mencukupi.' }, 403);
    }
    const balances = [...inventory.balances.values()];
    const moves = [...inventory.moves].reverse().slice(0, 50);
    return c.json({ balances, moves });
  });

  router.post('/inventori/opname', requirePermission(store, 'inventory.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      item_id?: string;
      location_id?: string;
      delta_qty?: number;
    } | null;
    if (!body?.item_id?.trim() || !body.location_id?.trim() || !Number.isFinite(body.delta_qty)) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'ID barang, lokasi, dan selisih kuantitas wajib diisi.', request_id: reqId },
        422,
      );
    }
    const key = `${body.item_id.trim()}:${body.location_id.trim()}`;
    const existing = inventory.balances.get(key) ?? {
      key,
      itemId: body.item_id.trim(),
      locationId: body.location_id.trim(),
      onHand: 0,
      reserved: 0,
    };
    existing.onHand = Math.max(0, existing.onHand + Math.trunc(body.delta_qty ?? 0));
    inventory.balances.set(key, existing);
    inventory.moves.push({
      id: crypto.randomUUID(),
      eventKey: `opname:${key}:${Date.now()}`,
      itemId: existing.itemId,
      locationId: existing.locationId,
      kind: 'opname',
      deltaQty: Math.trunc(body.delta_qty ?? 0),
    });
    return c.json({ balance: existing }, 201);
  });

  // 9. Reconciliation (Rekonsiliasi)
  router.get('/rekonsiliasi', requirePermission(store, 'period.close'), (c) => {
    const journals = [...reconciliation.journals.values()].map((j) => ({
      id: j.id,
      period_month_start: j.periodMonthStart,
      posted_on: j.postedOn,
      kind: j.kind,
      corrects_id: j.correctsId ?? null,
      reason: j.reason ?? null,
      posted_by: j.postedBy,
      lines: j.lines.map((l) => ({
        ledger_code: l.ledgerCode,
        debit_rp: Number(l.debitRp),
        credit_rp: Number(l.creditRp),
      })),
    }));
    const closures = [...reconciliation.closures.values()].map((cl) => ({
      period_month_start: cl.periodMonthStart,
      closed_by: cl.closedBy,
      closed_at: cl.closedAt,
      book_balance_rp: Number(cl.bookBalanceRp),
      held_rp: Number(cl.heldRp),
    }));
    const openPeriods = [...finance.periods.values()]
      .filter((p) => p.state === 'open')
      .map((p) => p.monthStart);
    return c.json({ journals, closures, open_periods: openPeriods });
  });

  router.post('/rekonsiliasi/tutup-periode', requirePermission(store, 'period.close'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { month_start?: string } | null;
    if (!body?.month_start) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Periode wajib dipilih.', request_id: reqId },
        422,
      );
    }
    const res = reconciliation.closePeriod(body.month_start, actor.user.id);
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    return c.json({ ok: true });
  });

  // 10. Reports (Laporan)
  router.get('/laporan', requirePermission(store, 'report.read'), (c) => {
    const allRequests = [...requests.requests.values()].filter((r) => !r.deletedAt);
    const byStatus: Record<string, number> = {};
    for (const r of allRequests) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    }
    const totalPaidRp = [...finance.payments.values()]
      .filter((p) => p.state === 'paid')
      .reduce((sum, p) => sum + Number(p.actualRp ?? p.approvedRp), 0);
    const periods = [...finance.periods.values()].map((p) => ({
      month_start: p.monthStart,
      state: p.state,
      book_balance_rp: Number(p.bookBalanceRp),
      held_rp: Number(p.heldRp),
      available_rp: Number(finance.getAvailableBudget(p.monthStart)),
    }));
    return c.json({
      total_requests: allRequests.length,
      by_status: byStatus,
      total_paid_rp: totalPaidRp,
      periods,
    });
  });

  // 11. Notifications (Notifikasi)
  router.get('/notifikasi', (c) => {
    const actor = c.get('actor');
    const items = notifications.inbox
      .filter((n) => n.userId === actor.user.id)
      .reverse();
    return c.json({ items });
  });

  router.post('/notifikasi/baca', (c) => {
    const actor = c.get('actor');
    for (const item of notifications.inbox) {
      if (item.userId === actor.user.id) {
        item.read = true;
      }
    }
    return c.json({ ok: true });
  });

  // 12. Integrations / API Keys (Integrasi)
  router.get('/integrasi/keys', requirePermission(store, 'api.keys.manage'), (c) => {
    const keys = [...apiKeyManager.keys.values()].map((k) => ({
      id: k.id,
      client_name: k.clientName,
      prefix: k.prefix,
      scopes: [...k.scopes],
      expires_at: k.expiresAt,
      revoked_at: k.revokedAt ?? null,
      last_used_at: k.lastUsedAt ?? null,
    }));
    return c.json({ keys });
  });

  router.post('/integrasi/keys', requirePermission(store, 'api.keys.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      client_name?: string;
      scopes?: string[];
      expires_in_days?: number;
    } | null;
    if (!body?.client_name?.trim() || !Array.isArray(body.scopes) || body.scopes.length === 0) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Nama klien dan minimal satu scope wajib diisi.', request_id: reqId },
        422,
      );
    }
    const days = Math.max(1, Math.min(365, Number(body.expires_in_days) || 90));
    const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
    const { record, rawSecret } = apiKeyManager.issueKey({
      clientName: body.client_name.trim(),
      scopes: body.scopes,
      expiresAt,
    });
    return c.json(
      {
        key: {
          id: record.id,
          client_name: record.clientName,
          prefix: record.prefix,
          scopes: [...record.scopes],
          expires_at: record.expiresAt,
        },
        raw_secret: rawSecret,
      },
      201,
    );
  });

  router.delete('/integrasi/keys/:id', requirePermission(store, 'api.keys.manage'), (c) => {
    apiKeyManager.revokeKey(c.req.param('id') ?? '');
    return c.json({ ok: true });
  });

  return router;
}
