import {
  currentWibMonthStart,
  previousMonthStart,
  REQUEST_KIND_CREATE_PERMISSION,
  type RequestKind,
  todayWibYmd,
} from '../../shared/domain.js';
import { hasRolePermission } from '../../shared/permissions.js';
import { Hono } from 'hono';
import { type AppEnv, requireAuth, requirePermission } from '../access/middleware.js';
import type { AccessStore, ActorContext } from '../access/store.js';
import type { ApiKeyManager } from '../modules/api-keys.js';
import { V1_KEY_SCOPES } from './v1-routes.js';
import type { AttachmentCategory, AttachmentService } from '../modules/attachments.js';
import type { AccountKind, FinanceService } from '../modules/finance.js';
import type { InventoryRefundService } from '../modules/inventory-refund.js';
import type { NotificationService } from '../modules/notifications.js';
import type { ReconciliationService } from '../modules/reconciliation.js';
import {
  isRequestUnprocessed,
  type RequestRecord,
  type RequestService,
  type RequestTemplate,
  type TemplateTriggerMode,
} from '../modules/requests.js';

export interface WorkspaceServices {
  store: AccessStore;
  requests: RequestService;
  finance: FinanceService;
  inventory: InventoryRefundService;
  reconciliation: ReconciliationService;
  notifications: NotificationService;
  apiKeyManager: ApiKeyManager;
  attachments: AttachmentService;
}

function serializeRequest(r: RequestRecord, attachments?: AttachmentService, finance?: FinanceService) {
  const linkedPayment = finance
    ? [...finance.payments.values()].find((p) => p.requestId === r.id)
    : undefined;
  return {
    id: r.id,
    number: r.number ?? null,
    kind: r.kind,
    applicant_id: r.applicantId,
    applicant_role: r.applicantRole,
    title: r.title,
    reason: r.reason ?? null,
    bank_account_id: r.bankAccountId ?? null,
    manual_bank_account: r.manualBankAccount ?? null,
    activity_end_ymd: r.activityEndYmd ?? null,
    is_micro_emergency: Boolean(r.isMicroEmergency),
    micro_exception_approved_by: r.microExceptionApprovedBy ?? null,
    is_personal_finance: Boolean(r.isPersonalFinance),
    full_stock_only: Boolean(r.fullStockOnly),
    budget_period: r.budgetPeriod ?? null,
    budget_cause: r.budgetCause ?? null,
    budget_allocation: r.budgetAllocation ?? null,
    remaining_budget_at_creation_rp:
      r.remainingBudgetAtCreationRp !== undefined ? Number(r.remainingBudgetAtCreationRp) : null,
    urgent: r.urgent,
    urgency_reason: r.urgencyReason ?? null,
    status: r.status,
    is_unprocessed: isRequestUnprocessed(r),
    revision: r.revision,
    total_rp: Number(r.totalRp),
    lpj_due_on: r.lpjDueOn ?? null,
    lpj_submitted_at: r.lpjSubmittedAt ?? null,
    lpj_late_escalated: Boolean(r.lpjLateEscalated),
    reimburse_due_on: r.reimburseDueOn ?? null,
    physical_audit_confirmed_by: r.physicalAuditConfirmedBy ?? null,
    physical_audit_confirmed_at: r.physicalAuditConfirmedAt ?? null,
    full_stock_handover_confirmed_by: r.fullStockHandoverConfirmedBy ?? null,
    anti_split_flagged: r.antiSplitFlagged,
    auto_approve_fallback_reason: r.autoApproveFallbackReason ?? null,
    template_id: r.templateId ?? null,
    first_sent_at: r.firstSentAt ?? null,
    attachment_ids: r.attachmentIds ?? [],
    attachments: attachments
      ? (r.attachmentIds ?? [])
          .map((id) => attachments.records.get(id))
          .filter(Boolean)
          .map((a) => ({
            id: a!.id,
            category: a!.category,
            file_name: a!.fileName,
            mime: a!.mime,
            size_bytes: a!.sizeBytes,
          }))
      : [],
    linked_payment: linkedPayment
      ? {
          id: linkedPayment.id,
          state: linkedPayment.state,
          source_account_id: linkedPayment.sourceAccountId,
          destination_account_id: linkedPayment.destinationAccountId,
          approved_rp: Number(linkedPayment.approvedRp),
          actual_rp: linkedPayment.actualRp !== undefined ? Number(linkedPayment.actualRp) : null,
          paid_on: linkedPayment.paidOn ?? null,
          proof_id: linkedPayment.proofId ?? null,
          personal_verified_by: linkedPayment.personalVerifiedBy ?? null,
        }
      : null,
    lines: r.lines.map((l) => ({
      line_no: l.lineNo,
      description: l.description,
      item_id: l.itemId ?? null,
      vendor_id: l.vendorId ?? null,
      target_location_id: l.targetLocationId ?? null,
      requested_qty: l.requestedQty,
      allocated_qty: l.allocatedQty,
      buy_qty: l.buyQty,
      unit_price_rp: Number(l.unitPriceRp),
      subtotal_rp: Number(l.subtotalRp),
      change_reason: l.changeReason ?? null,
    })),
    decisions: r.decisions.map((d) => ({
      id: d.id,
      stage: d.stage,
      result: d.result,
      mode: d.mode,
      actor_id: d.actorId,
      actor_role: d.actorRole,
      delegated_from_id: d.delegatedFromId ?? null,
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
    revision_history: (r.revisionHistory ?? []).map((h) => ({
      revision: h.revision,
      total_rp: Number(h.totalRp),
      reason: h.reason ?? null,
      changed_at: h.changedAt,
    })),
  };
}

function serializeTemplate(t: RequestTemplate, requests: RequestService, store: AccessStore) {
  const owner = store.users.get(t.ownerId);
  return {
    id: t.id,
    owner_id: t.ownerId,
    owner_name: owner?.displayName ?? t.ownerId,
    kind: t.kind,
    title: t.title,
    reason: t.reason ?? null,
    frequency: t.frequency,
    trigger_mode: t.triggerMode ?? 'manual',
    schedule_day_of_week: t.scheduleDayOfWeek ?? null,
    schedule_day_of_month: t.scheduleDayOfMonth ?? null,
    active: t.active ?? true,
    favorite: t.favorite,
    approved: t.approved,
    approval_status: requests.getTemplateApprovalStatus(t),
    approver_role: requests.getTemplateApproverRole(t),
    approved_by: t.approvedBy ?? null,
    approved_at: t.approvedAt ?? null,
    rejection_reason: t.rejectionReason ?? null,
    rejected_at: t.rejectedAt ?? null,
    last_run_ymd: t.lastRunYmd ?? null,
    version: t.version,
    total_rp: Number(t.totalRp),
    bank_account_id: t.bankAccountId ?? null,
    manual_bank_account: t.manualBankAccount ?? null,
    created_at: t.createdAt,
    updated_at: t.updatedAt ?? t.createdAt,
    lines: t.lines.map((l) => ({
      description: l.description,
      requested_qty: l.requestedQty,
      unit_price_rp: Number(l.unitPriceRp),
      target_location_id: l.targetLocationId ?? null,
      vendor_id: l.vendorId ?? null,
    })),
  };
}

function canViewRequest(actor: ActorContext, req: RequestRecord, requests: RequestService, store: AccessStore): boolean {
  if (req.applicantId === actor.user.id) return true;
  if (req.status === 'draft') return false;
  if (
    hasRolePermission(actor.activeRole, 'budget.read') ||
    hasRolePermission(actor.activeRole, 'goods.technical.review') ||
    hasRolePermission(actor.activeRole, 'payment.execute') ||
    hasRolePermission(actor.activeRole, 'capex.physical.confirm') ||
    hasRolePermission(actor.activeRole, 'audit.read')
  ) {
    return true;
  }
  const { actionTasks, ccTasks } = requests.getOpenTasksForActor(actor, store);
  return (
    actionTasks.some((t) => t.request.id === req.id) ||
    ccTasks.some((t) => t.request.id === req.id)
  );
}

export function createWorkspaceRoutes(deps: WorkspaceServices) {
  const {
    store,
    requests,
    finance,
    inventory,
    reconciliation,
    notifications,
    apiKeyManager,
    attachments,
  } = deps;
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth(store));

  function syncPaymentsToRequests(actorId: string) {
    for (const pay of finance.payments.values()) {
      const req = requests.requests.get(pay.requestId);
      if (!req) continue;
      if (pay.state === 'waiting_budget') {
        requests.syncStatus(req.id, 'waiting_budget', actorId, 'Pagu bulan berjalan tidak mencukupi');
      } else if (pay.state === 'waiting_cash') {
        requests.syncStatus(req.id, 'waiting_cash', actorId, 'Saldo rekening sumber kurang; menunggu transfer kas');
      } else if (pay.state === 'ready' && ['approved', 'waiting_budget', 'waiting_cash'].includes(req.status)) {
        requests.syncStatus(req.id, 'ready', actorId, 'Pagu & saldo siap; dicadangkan untuk eksekusi');
      }
    }
  }

  const appUrl = process.env.APP_URL ?? '';

  function notifyLowStockIfNeeded() {
    const newlyLow = inventory.evaluateLowStockTransitions();
    if (newlyLow.length === 0) return [];
    const recipients = [...store.users.values()]
      .filter(
        (u) =>
          u.status === 'active' &&
          (u.roles.includes('sarpras') || u.roles.includes('kepsek')),
      )
      .map((u) => ({
        userId: u.id,
        discordId: u.discordId,
      }));
    if (recipients.length > 0) {
      for (const alert of newlyLow) {
        notifications.enqueueLowStockAlert({
          eventId: crypto.randomUUID(),
          itemCode: alert.item.code,
          itemName: alert.item.name,
          unit: alert.item.unit,
          totalOnHand: alert.totalOnHand,
          minStock: alert.item.minStock,
          recipients,
          appUrl,
        });
      }
    }
    return newlyLow;
  }

  // 1. Dashboard summary
  router.get('/dashboard', (c) => {
    const actor = c.get('actor');
    const allRequests = [...requests.requests.values()].filter((r) => !r.deletedAt);
    const myRequests = allRequests.filter((r) => r.applicantId === actor.user.id);
    const { actionTasks, ccTasks } = requests.getOpenTasksForActor(actor, store);
    const pendingTemplates = requests.getPendingTemplateApprovalsForActor(actor);
    const unreadNotifs = notifications.inbox.filter(
      (n) => n.userId === actor.user.id && !n.read,
    ).length;

    const canReadBudget = hasRolePermission(actor.activeRole, 'budget.read');
    const monthStart = currentWibMonthStart();
    const activePeriod = finance.periods.get(monthStart);

    return c.json({
      active_role: actor.activeRole,
      counts: {
        open_tasks: actionTasks.length + pendingTemplates.length,
        cc_tasks: ccTasks.length,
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
      recent_requests: myRequests.slice(-5).reverse().map((r) => serializeRequest(r, attachments, finance)),
    });
  });

  // 2. Tasks (Tugas saya: Perlu Tindakan vs Tembusan CC, mendukung Delegasi D14)
  router.get('/tugas', (c) => {
    const actor = c.get('actor');
    const { actionTasks, ccTasks } = requests.getOpenTasksForActor(actor, store);
    const serializeTask = (
      t: (typeof actionTasks)[number]['task'],
      req: RequestRecord,
      delegatedFromId?: string,
    ) => ({
      id: t.id,
      request_id: t.requestId,
      request_number: req.number ?? null,
      request_title: req.title,
      request_kind: req.kind,
      request_total_rp: Number(req.totalRp),
      urgent: req.urgent,
      urgency_reason: req.urgencyReason ?? null,
      stage: t.stage,
      assignee_role: t.assigneeRole,
      assigned_at: t.assignedAt,
      delegated_from_id: delegatedFromId ?? null,
      delegated_from_name: delegatedFromId ? (store.users.get(delegatedFromId)?.displayName ?? delegatedFromId) : null,
      lines: req.lines.map((l) => ({
        line_no: l.lineNo,
        description: l.description,
        requested_qty: l.requestedQty,
        allocated_qty: l.allocatedQty,
        buy_qty: l.buyQty,
        unit_price_rp: Number(l.unitPriceRp),
        target_location_id: l.targetLocationId ?? null,
        vendor_id: l.vendorId ?? null,
      })),
    });

    const actionItems = actionTasks.map((x) => serializeTask(x.task, x.request, x.delegatedFromId));
    const ccItems = ccTasks.map((x) => serializeTask(x.task, x.request));
    const templateItems = requests
      .getPendingTemplateApprovalsForActor(actor)
      .map((t) => serializeTemplate(t, requests, store));
    return c.json({
      items: [...actionItems, ...ccItems],
      action_items: actionItems,
      cc_items: ccItems,
      template_items: templateItems,
    });
  });

  router.post('/tugas/:requestId/teknis', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      lines?: Array<{
        line_no: number;
        allocated_qty: number;
        buy_qty: number;
        unit_price_rp: number;
        vendor_id?: string;
        target_location_id?: string;
        change_reason?: string;
      }>;
      reason?: string;
    } | null;

    if (!Array.isArray(body?.lines) || body.lines.length === 0) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Rincian pemeriksaan teknis wajib diisi.', request_id: reqId },
        422,
      );
    }

    const res = requests.completeTechnicalReview(
      actor,
      c.req.param('requestId'),
      {
        lines: body.lines.map((l) => ({
          lineNo: l.line_no,
          allocatedQty: Math.max(0, Math.trunc(Number(l.allocated_qty) || 0)),
          buyQty: Math.max(0, Math.trunc(Number(l.buy_qty) || 0)),
          unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
          vendorId: l.vendor_id?.trim() || undefined,
          targetLocationId: l.target_location_id?.trim() || undefined,
          changeReason: l.change_reason?.trim() || undefined,
        })),
        reason: body.reason?.trim(),
      },
      { store },
    );

    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Pemeriksaan teknis gagal.', request_id: reqId }, 409);
    }

    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'request.technical_review',
      targetId: res.request.id,
      outcome: 'success',
      afterSummary: {
        status: res.request.status,
        total_rp: Number(res.request.totalRp),
        full_stock_only: Boolean(res.request.fullStockOnly),
      },
    });

    notifications.enqueueStatusUpdate({
      eventId: crypto.randomUUID(),
      requestId: res.request.id,
      requestNumber: res.request.number ?? res.request.id.slice(0, 8),
      newStatusLabel: res.request.status,
      applicantId: res.request.applicantId,
      groupChannelId: 'default-group',
      appUrl: '',
    });

    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  router.post('/tugas/:requestId/keputusan', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      result?: 'approve' | 'reject' | 'revise';
      reason?: string;
      stage?: 'approval' | 'micro_exception';
    } | null;
    if (!body?.result || !['approve', 'reject', 'revise'].includes(body.result)) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Keputusan harus approve, reject, atau revise.', request_id: reqId },
        422,
      );
    }
    const res = requests.decide(actor, c.req.param('requestId'), body.result, body.reason, {
      store,
      stage: body.stage,
    });
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Keputusan gagal.', request_id: reqId }, 409);
    }

    // Q5 / F02 / F06: Otomatisasi pasca-approval
    if (body.result === 'approve' && body.stage !== 'micro_exception') {
      const monthStart = currentWibMonthStart();
      if (res.request.kind === 'budget_increase') {
        finance.applyBudgetIncrease({
          monthStart: res.request.budgetPeriod ?? monthStart,
          amountRp: res.request.totalRp,
          requestId: res.request.id,
          reason: res.request.reason ?? 'Penambahan anggaran disetujui Yayasan',
          businessOn: todayWibYmd(),
        });
        requests.syncStatus(res.request.id, 'completed', actor.user.id, 'Pagu periode berjalan ditambah');
        syncPaymentsToRequests(actor.user.id);
      } else {
        const evalRes = finance.evaluateApprovedRequest({
          requestId: res.request.id,
          kind: res.request.kind,
          approvedRp: res.request.totalRp,
          currentMonthStart: monthStart,
          isPersonalFinance: res.request.isPersonalFinance,
        });
        if (evalRes.payment) {
          syncPaymentsToRequests(actor.user.id);
        }
      }
    }

    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: body.stage === 'micro_exception' ? 'request.micro_exception' : 'request.decision',
      targetId: res.request.id,
      outcome: 'success',
      afterSummary: {
        result: body.result,
        status: res.request.status,
      },
    });

    notifications.enqueueStatusUpdate({
      eventId: crypto.randomUUID(),
      requestId: res.request.id,
      requestNumber: res.request.number ?? res.request.id.slice(0, 8),
      newStatusLabel: res.request.status,
      applicantId: res.request.applicantId,
      groupChannelId: 'default-group',
      appUrl: '',
    });
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  // 3. Requests (Pengajuan Saya — ketat hanya milik akun sendiri)
  router.get('/pengajuan', (c) => {
    const actor = c.get('actor');
    const list = [...requests.requests.values()]
      .filter((r) => !r.deletedAt && r.applicantId === actor.user.id)
      .reverse()
      .map((r) => serializeRequest(r, attachments, finance));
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
      bank_account_id?: string;
      manual_bank_account?: string;
      activity_end_ymd?: string;
      is_micro_emergency?: boolean;
      is_personal_finance?: boolean;
      budget_period?: string;
      budget_cause?: string;
      budget_allocation?: string;
      template_id?: string;
      attachment_ids?: string[];
      submit_now?: boolean;
      lines?: Array<{
        description: string;
        item_id?: string;
        vendor_id?: string;
        target_location_id?: string;
        requested_qty: number;
        allocated_qty?: number;
        buy_qty?: number;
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

    const requiredPerm = REQUEST_KIND_CREATE_PERMISSION[body.kind];
    if (!requiredPerm || !hasRolePermission(actor.activeRole, requiredPerm)) {
      return c.json(
        {
          code: 'FORBIDDEN',
          message: `Peran Anda tidak memiliki izin membuat pengajuan jenis ${body.kind}.`,
          request_id: reqId,
        },
        403,
      );
    }

    const monthStart = body.budget_period ?? currentWibMonthStart();
    const remainingBudget =
      body.kind === 'budget_increase' ? finance.getAvailableBudget(monthStart) : undefined;

    const draft = requests.createDraft(actor, {
      kind: body.kind,
      title: body.title.trim(),
      reason: body.reason?.trim(),
      urgent: Boolean(body.urgent),
      urgencyReason: body.urgency_reason?.trim(),
      bankAccountId: body.bank_account_id?.trim() || undefined,
      manualBankAccount: body.manual_bank_account?.trim() || undefined,
      activityEndYmd: body.activity_end_ymd?.trim() || undefined,
      isMicroEmergency: Boolean(body.is_micro_emergency),
      isPersonalFinance: body.is_personal_finance,
      budgetPeriod: body.kind === 'budget_increase' ? monthStart : undefined,
      budgetCause: body.budget_cause?.trim() || undefined,
      budgetAllocation: body.budget_allocation?.trim() || undefined,
      remainingBudgetAtCreationRp: remainingBudget,
      templateId: body.template_id?.trim() || undefined,
      attachmentIds: Array.isArray(body.attachment_ids) ? body.attachment_ids : [],
      lines: body.lines.map((l) => ({
        description: l.description.trim(),
        itemId: l.item_id?.trim() || undefined,
        vendorId: l.vendor_id?.trim() || undefined,
        targetLocationId: l.target_location_id?.trim() || undefined,
        requestedQty: Math.max(1, Number(l.requested_qty) || 1),
        allocatedQty: l.allocated_qty !== undefined ? Math.max(0, Number(l.allocated_qty) || 0) : 0,
        buyQty: l.buy_qty !== undefined ? Math.max(0, Number(l.buy_qty) || 0) : undefined,
        unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
      })),
    });

    if (draft.manualBankAccount) {
      store.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'request.manual_bank_account',
        targetId: draft.id,
        outcome: 'success',
        afterSummary: { kind: draft.kind, masked: `•••• ${draft.manualBankAccount.slice(-4)}` },
      });
    }

    if (body.submit_now) {
      const submitted = requests.submit(actor, draft.id, {
        availableBudgetRp: finance.getAvailableBudget(currentWibMonthStart()),
      });
      if (submitted.error || !submitted.request) {
        return c.json({ code: 'CONFLICT', message: submitted.error ?? 'Pengiriman gagal.', request_id: reqId }, 409);
      }
      if (submitted.request.status === 'approved') {
        finance.evaluateApprovedRequest({
          requestId: submitted.request.id,
          kind: submitted.request.kind,
          approvedRp: submitted.request.totalRp,
          currentMonthStart: currentWibMonthStart(),
          isPersonalFinance: submitted.request.isPersonalFinance,
        });
        syncPaymentsToRequests(actor.user.id);
      }
      notifications.enqueueNewSubmission({
        eventId: crypto.randomUUID(),
        requestId: submitted.request.id,
        requestNumber: submitted.request.number ?? submitted.request.id.slice(0, 8),
        groupChannelId: 'default-group',
        appUrl: '',
      });
      return c.json({ request: serializeRequest(submitted.request, attachments, finance) }, 201);
    }

    return c.json({ request: serializeRequest(draft, attachments, finance) }, 201);
  });

  router.get('/pengajuan/:id', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const record = requests.requests.get(c.req.param('id'));
    if (!record || record.deletedAt) {
      return c.json({ code: 'NOT_FOUND', message: 'Pengajuan tidak ditemukan.', request_id: reqId }, 404);
    }
    if (!canViewRequest(actor, record, requests, store)) {
      return c.json({ code: 'FORBIDDEN', message: 'Anda tidak berwenang melihat pengajuan ini.', request_id: reqId }, 403);
    }
    return c.json({
      request: serializeRequest(record, attachments, finance),
      current_available_budget_rp: Number(finance.getAvailableBudget(currentWibMonthStart())),
    });
  });

  router.patch('/pengajuan/:id', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      title?: string;
      reason?: string;
      urgent?: boolean;
      urgency_reason?: string;
      bank_account_id?: string;
      manual_bank_account?: string;
      activity_end_ymd?: string;
      is_micro_emergency?: boolean;
      budget_cause?: string;
      budget_allocation?: string;
      attachment_ids?: string[];
      lines?: Array<{
        description: string;
        item_id?: string;
        vendor_id?: string;
        target_location_id?: string;
        requested_qty: number;
        allocated_qty?: number;
        buy_qty?: number;
        unit_price_rp: number;
      }>;
    } | null;
    if (!body) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Body tidak valid.', request_id: reqId }, 422);
    }
    const res = requests.updateDraft(actor, c.req.param('id'), {
      title: body.title,
      reason: body.reason,
      urgent: body.urgent,
      urgencyReason: body.urgency_reason,
      bankAccountId: body.bank_account_id,
      manualBankAccount: body.manual_bank_account,
      activityEndYmd: body.activity_end_ymd,
      isMicroEmergency: body.is_micro_emergency,
      budgetCause: body.budget_cause,
      budgetAllocation: body.budget_allocation,
      attachmentIds: body.attachment_ids,
      lines: body.lines?.map((l) => ({
        description: l.description.trim(),
        itemId: l.item_id?.trim() || undefined,
        vendorId: l.vendor_id?.trim() || undefined,
        targetLocationId: l.target_location_id?.trim() || undefined,
        requestedQty: Math.max(1, Number(l.requested_qty) || 1),
        allocatedQty: l.allocated_qty !== undefined ? Math.max(0, Number(l.allocated_qty) || 0) : 0,
        buyQty: l.buy_qty !== undefined ? Math.max(0, Number(l.buy_qty) || 0) : undefined,
        unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
      })),
    });
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Gagal mengubah draf.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  router.delete('/pengajuan/:id', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const res = requests.deleteDraft(actor, c.req.param('id'));
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    return c.json({ ok: true });
  });

  router.post('/pengajuan/:id/kirim', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const res = requests.submit(actor, c.req.param('id'));
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Pengiriman gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  router.post('/pengajuan/:id/revisi', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      reason?: string;
      lines?: Array<{
        description: string;
        requested_qty: number;
        unit_price_rp: number;
        target_location_id?: string;
        vendor_id?: string;
      }>;
    } | null;
    if (!body?.reason?.trim() || !Array.isArray(body.lines) || body.lines.length === 0) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Alasan revisi dan rincian item wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = requests.reviseAndResubmit(
      actor,
      c.req.param('id'),
      body.lines.map((l) => ({
        description: l.description.trim(),
        requestedQty: Math.max(1, Number(l.requested_qty) || 1),
        unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
        targetLocationId: l.target_location_id?.trim() || undefined,
        vendorId: l.vendor_id?.trim() || undefined,
      })),
      body.reason.trim(),
    );
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Revisi gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  router.post('/pengajuan/:id/batal', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { reason?: string } | null;
    if (!body?.reason?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Alasan pembatalan wajib diisi.', request_id: reqId },
        422,
      );
    }
    const targetId = c.req.param('id');
    const linkedPay = [...finance.payments.values()].find((p) => p.requestId === targetId);
    if (linkedPay && ['pending', 'waiting_budget', 'waiting_cash', 'ready'].includes(linkedPay.state)) {
      finance.cancelBeforePayment(linkedPay.id);
    }
    const res = requests.cancelBeforePayment(actor, targetId, body.reason.trim());
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Pembatalan gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  router.post('/pengajuan/:id/lpj', requirePermission(store, 'lpj.submit'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      attachment_ids?: string[];
      surplus_rp?: number;
    } | null;
    const attIds = Array.isArray(body?.attachment_ids) ? body.attachment_ids : [];
    const surplusRp = BigInt(Math.max(0, Math.round(Number(body?.surplus_rp) || 0)));
    const targetId = c.req.param('id') ?? '';
    const res = requests.submitLpj(actor, targetId, attIds, { hasSurplus: surplusRp > 0n });
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Gagal mengirim LPJ.', request_id: reqId }, 409);
    }
    let refundCreated: { id: string; expected_rp: number } | null = null;
    if (surplusRp > 0n) {
      const linkedPay = [...finance.payments.values()].find(
        (p) => p.requestId === targetId && p.state === 'paid',
      );
      if (linkedPay) {
        const refRes = inventory.createManualRefund({ originPaymentId: linkedPay.id, expectedRp: surplusRp });
        if (refRes.refund) {
          refundCreated = { id: refRes.refund.id, expected_rp: Number(refRes.refund.expectedRp) };
        }
      }
    }
    return c.json({
      request: serializeRequest(res.request, attachments, finance),
      late_escalated: Boolean(res.lateEscalated),
      refund: refundCreated,
    });
  });

  router.post('/pengajuan/:id/audit-fisik', requirePermission(store, 'capex.physical.confirm'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { attachment_ids?: string[] } | null;
    const attIds = Array.isArray(body?.attachment_ids) ? body.attachment_ids : [];
    const res = requests.confirmPhysicalAudit(actor, c.req.param('id') ?? '', attIds);
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Audit fisik gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  router.post('/pengajuan/:id/serah-terima-stok', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { attachment_ids?: string[] } | null;
    const attIds = Array.isArray(body?.attachment_ids) ? body.attachment_ids : [];
    const targetId = c.req.param('id') ?? '';
    const res = requests.confirmFullStockHandover(actor, targetId, attIds);
    if (res.error || !res.request) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Konfirmasi serah terima gagal.', request_id: reqId }, 409);
    }
    for (const line of res.request.lines) {
      if (line.allocatedQty > 0 && line.itemId && line.targetLocationId) {
        inventory.recordFullStockHandover({
          eventKey: `fullstock:${res.request.id}:${line.lineNo}`,
          itemId: line.itemId,
          locationId: line.targetLocationId,
          qty: line.allocatedQty,
        });
      }
    }
    notifyLowStockIfNeeded();
    return c.json({ request: serializeRequest(res.request, attachments, finance) });
  });

  // 3b. Attachments (Cloudinary signed upload + T9/T10 validation)
  router.post('/lampiran/sign', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      request_id?: string;
      category?: AttachmentCategory;
      file_name?: string;
      mime?: string;
      size_bytes?: number;
    } | null;
    if (!body?.file_name || !body.mime || !body.size_bytes) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Nama berkas, MIME, dan ukuran wajib diisi.', request_id: reqId },
        422,
      );
    }
    const signed = attachments.signUpload({
      ownerId: actor.user.id,
      requestId: body.request_id,
      category: body.category ?? 'other',
      fileName: body.file_name,
      mime: body.mime,
      sizeBytes: Number(body.size_bytes),
    });
    if (signed.error || !signed.upload) {
      return c.json({ code: 'VALIDATION_ERROR', message: signed.error ?? 'Lampiran ditolak.', request_id: reqId }, 422);
    }
    return c.json({ upload: signed.upload });
  });

  router.post('/lampiran', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      request_id?: string;
      category?: AttachmentCategory;
      file_name?: string;
      mime?: string;
      size_bytes?: number;
      public_id?: string;
      url?: string;
    } | null;
    if (!body?.file_name || !body.mime || !body.size_bytes || !body.public_id) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Metadata lampiran tidak lengkap.', request_id: reqId },
        422,
      );
    }
    const reg = attachments.register({
      ownerId: actor.user.id,
      requestId: body.request_id,
      category: body.category ?? 'other',
      fileName: body.file_name,
      mime: body.mime,
      sizeBytes: Number(body.size_bytes),
      publicId: body.public_id,
      url: body.url,
    });
    if (reg.error || !reg.attachment) {
      return c.json({ code: 'VALIDATION_ERROR', message: reg.error ?? 'Gagal menyimpan lampiran.', request_id: reqId }, 422);
    }
    if (body.request_id) {
      const targetReq = requests.requests.get(body.request_id);
      if (targetReq && !targetReq.attachmentIds.includes(reg.attachment.id)) {
        targetReq.attachmentIds.push(reg.attachment.id);
      }
    }
    return c.json({ attachment: reg.attachment }, 201);
  });

  router.get('/lampiran/:id', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const att = attachments.records.get(c.req.param('id') ?? '');
    if (!att) {
      return c.json({ code: 'NOT_FOUND', message: 'Lampiran tidak ditemukan.', request_id: reqId }, 404);
    }
    if (att.ownerId !== actor.user.id && att.requestId) {
      const req = requests.requests.get(att.requestId);
      if (req && !canViewRequest(actor, req, requests, store)) {
        return c.json({ code: 'FORBIDDEN', message: 'Tidak berwenang mengunduh lampiran ini.', request_id: reqId }, 403);
      }
    }
    const dl = attachments.getDownloadUrl(att.id);
    return c.json({ attachment: att, download_url: dl.url });
  });

  // 4. Receipts, LPJ & Refunds (Penerimaan, LPJ & Refund)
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
      is_budget_eligible: r.isBudgetEligible,
      expected_rp: Number(r.expectedRp),
      verified_rp: Number(r.verifiedRp),
      state: r.state,
      receipts: [...inventory.refundReceipts.values()]
        .filter((rc) => rc.refundId === r.id)
        .map((rc) => ({
          id: rc.id,
          method: rc.method,
          amount_rp: Number(rc.amountRp),
          returned_on: rc.returnedOn,
          reference: rc.reference,
          submitted_by: rc.submittedBy,
          verified_by: rc.verifiedBy ?? null,
          verified_on: rc.verifiedOn ?? null,
        })),
    }));
    return c.json({
      paid_payments: paidPayments,
      refunds,
      is_single_finance: store.isSingleFinance(),
    });
  });

  router.post('/penerimaan', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      payment_id?: string;
      item_id?: string;
      location_id?: string;
      paid_qty?: number;
      unit_price_rp?: number;
      received_qty?: number;
      handover_to_applicant?: boolean;
      proof_attachment_ids?: string[];
    } | null;

    if (!body?.payment_id || !body.item_id?.trim() || !body.location_id?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'ID pembayaran, barang, dan lokasi wajib diisi.', request_id: reqId },
        422,
      );
    }
    if (!Array.isArray(body.proof_attachment_ids) || body.proof_attachment_ids.length === 0) {
      return c.json(
        {
          code: 'PROOF_REQUIRED',
          message: 'Nota pembelian dan foto barang wajib diunggah sebelum konfirmasi penerimaan.',
          request_id: reqId,
        },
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
    const pay = finance.payments.get(body.payment_id);
    if (pay) {
      const nextStatus = res.refund && res.refund.expectedRp > 0n ? 'partial' : 'completed';
      requests.syncStatus(pay.requestId, nextStatus, actor.user.id, 'Konfirmasi penerimaan barang');
    }
    notifyLowStockIfNeeded();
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

  router.post('/refund', requirePermission(store, 'refund.submit'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      origin_payment_id?: string;
      expected_rp?: number;
    } | null;
    if (!body?.origin_payment_id || !body.expected_rp || body.expected_rp <= 0) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'ID pembayaran asal dan nominal refund positif wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = inventory.createManualRefund({
      originPaymentId: body.origin_payment_id,
      expectedRp: BigInt(Math.round(body.expected_rp)),
    });
    if (res.error || !res.refund) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Gagal membuat refund.', request_id: reqId }, 409);
    }
    return c.json(
      {
        refund: {
          id: res.refund.id,
          expected_rp: Number(res.refund.expectedRp),
          is_budget_eligible: res.refund.isBudgetEligible,
          state: res.refund.state,
        },
      },
      201,
    );
  });

  router.post('/refund/:id/bukti', requirePermission(store, 'refund.submit'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      method?: 'cash' | 'transfer';
      amount_rp?: number;
      returned_on?: string;
      reference?: string;
    } | null;
    if (
      !body?.method ||
      !['cash', 'transfer'].includes(body.method) ||
      !body.amount_rp ||
      !body.returned_on ||
      !body.reference?.trim()
    ) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Metode (cash/transfer), nominal, tanggal pengembalian, dan nomor bukti/kuitansi wajib diisi.',
          request_id: reqId,
        },
        422,
      );
    }
    const res = inventory.submitRefundReceipt({
      refundId: c.req.param('id') ?? '',
      method: body.method,
      amountRp: BigInt(Math.round(body.amount_rp)),
      returnedOn: body.returned_on,
      reference: body.reference.trim(),
      submittedBy: actor.user.id,
    });
    if (res.error || !res.receipt) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Gagal mengirim bukti refund.', request_id: reqId }, 409);
    }
    return c.json({ receipt: { id: res.receipt.id, reference: res.receipt.reference } }, 201);
  });

  router.post('/refund/bukti/:receiptId/verifikasi', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const receiptId = c.req.param('receiptId') ?? '';
    const receipt = inventory.refundReceipts.get(receiptId);
    if (!receipt) {
      return c.json({ code: 'NOT_FOUND', message: 'Bukti refund tidak ditemukan.', request_id: reqId }, 404);
    }
    // D19 / Q11: Finance memverifikasi refund; pada kondisi Finance tunggal & pengembali adalah Finance,
    // Kepsek atau Yayasan berwenang memverifikasi sebagai pejabat pengganti.
    const submitter = store.users.get(receipt.submittedBy);
    const submitterIsFinance = Boolean(submitter?.roles.includes('finance'));
    const isSingleFinanceSubstitute =
      store.isSingleFinance() &&
      submitterIsFinance &&
      (actor.activeRole === 'kepsek' || actor.activeRole === 'yayasan');
    const canVerify = hasRolePermission(actor.activeRole, 'refund.verify') || isSingleFinanceSubstitute;

    if (!canVerify) {
      return c.json(
        { code: 'FORBIDDEN', message: 'Anda tidak memiliki izin memverifikasi refund ini.', request_id: reqId },
        403,
      );
    }
    const res = inventory.verifyRefundReceipt({
      receiptId,
      verifierId: actor.user.id,
      verifiedOn: todayWibYmd(),
    });
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'refund.verify',
      targetId: receiptId,
      outcome: 'success',
      afterSummary: {
        credited_period: res.creditedPeriod ?? null,
        credited_rp: Number(res.creditedRp),
        substitute_verifier: isSingleFinanceSubstitute,
      },
    });
    return c.json({
      ok: true,
      credited_period: res.creditedPeriod ?? null,
      credited_rp: Number(res.creditedRp),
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
    const actor = c.get('actor');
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
    const prevMonth = previousMonthStart(body.month_start);
    const period = finance.openPeriod(
      body.month_start,
      prevMonth,
      BigInt(Math.max(0, Math.round(Number(body.topup_rp ?? 10_000_000)))),
    );
    syncPaymentsToRequests(actor.user.id);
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

  router.post('/anggaran/penyesuaian', requirePermission(store, 'budget.adjust'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      month_start?: string;
      delta_rp?: number;
      reason?: string;
    } | null;
    if (!body?.month_start || !body.delta_rp || !body.reason?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Periode, nominal penyesuaian, dan alasan wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = finance.adjustBudget({
      monthStart: body.month_start,
      deltaRp: BigInt(Math.round(body.delta_rp)),
      reason: body.reason.trim(),
      businessOn: todayWibYmd(),
    });
    if (res.error || !res.period) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Penyesuaian pagu gagal.', request_id: reqId }, 409);
    }
    syncPaymentsToRequests(actor.user.id);
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'budget.adjust',
      targetId: res.period.monthStart,
      outcome: 'success',
      beforeSummary: { book_balance_rp: Number(res.beforeRp ?? 0n) },
      afterSummary: { book_balance_rp: Number(res.afterRp ?? 0n), reason: body.reason.trim() },
    });
    return c.json({
      period: {
        month_start: res.period.monthStart,
        book_balance_rp: Number(res.period.bookBalanceRp),
        available_rp: Number(finance.getAvailableBudget(res.period.monthStart)),
      },
    });
  });

  // 6. Payments (Pembayaran & Pembelian Sarpras)
  router.get('/pembayaran', (c) => {
    const actor = c.get('actor');
    if (
      !hasRolePermission(actor.activeRole, 'payment.execute') &&
      !hasRolePermission(actor.activeRole, 'purchase.execute') &&
      !hasRolePermission(actor.activeRole, 'payment.personal.verify')
    ) {
      return c.json({ code: 'FORBIDDEN', message: 'Izin tidak mencukupi.' }, 403);
    }
    const isSarprasOnly =
      actor.activeRole === 'sarpras' && !hasRolePermission(actor.activeRole, 'payment.execute');
    const payments = [...finance.payments.values()]
      .filter((p) => (!isSarprasOnly ? true : p.kind === 'goods' && p.sourceAccountId === 'acc-sarpras'))
      .map((p) => ({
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
        proof_id: p.proofId ?? null,
        executor_id: p.executorId ?? null,
        is_personal_finance: Boolean(p.isPersonalFinance),
        personal_verified_by: p.personalVerifiedBy ?? null,
      }));
    const approvedRequests = [...requests.requests.values()]
      .filter((r) => ['approved', 'waiting_budget', 'waiting_cash'].includes(r.status))
      .map((r) => serializeRequest(r, attachments, finance));
    const accounts = [...finance.accounts.values()].map((a) => ({
      id: a.id,
      code: a.code,
      label: a.label,
      kind: a.kind,
      balance_rp: Number(a.balanceRp),
      reserved_rp: Number(a.reservedRp),
    }));
    return c.json({
      payments,
      approved_requests: approvedRequests,
      accounts,
      is_single_finance: store.isSingleFinance(),
    });
  });

  router.post('/pembayaran/siapkan', requirePermission(store, 'payment.execute'), async (c) => {
    const actor = c.get('actor');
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
      currentMonthStart: currentWibMonthStart(),
      isPersonalFinance: req.isPersonalFinance,
    });
    if (prepared.error || !prepared.payment) {
      return c.json({ code: 'CONFLICT', message: prepared.error ?? 'Gagal menyiapkan pembayaran.', request_id: reqId }, 409);
    }
    syncPaymentsToRequests(actor.user.id);
    return c.json({ payment: { id: prepared.payment.id, state: prepared.payment.state } }, 201);
  });

  router.post('/pembayaran/:id/selesai', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const paymentId = c.req.param('id') ?? '';
    const payment = finance.payments.get(paymentId);
    if (!payment) {
      return c.json({ code: 'NOT_FOUND', message: 'Pembayaran tidak ditemukan.', request_id: reqId }, 404);
    }
    const canExecPayment = hasRolePermission(actor.activeRole, 'payment.execute');
    const canExecSarprasPurchase =
      hasRolePermission(actor.activeRole, 'purchase.execute') &&
      payment.kind === 'goods' &&
      payment.sourceAccountId === 'acc-sarpras';
    if (!canExecPayment && !canExecSarprasPurchase) {
      return c.json({ code: 'FORBIDDEN', message: 'Anda tidak berwenang mengeksekusi pembayaran ini.', request_id: reqId }, 403);
    }

    // F15 / D19: Jika transaksi pribadi Finance & ada Finance lain aktif, pengaju tidak boleh mengeksekusi sendiri
    const req = requests.requests.get(payment.requestId);
    if (payment.isPersonalFinance && req?.applicantId === actor.user.id && !store.isSingleFinance()) {
      return c.json(
        {
          code: 'FORBIDDEN',
          message: 'Transaksi pribadi Finance wajib dieksekusi oleh petugas Finance lain karena tersedia lebih dari satu Finance.',
          request_id: reqId,
        },
        403,
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      actual_rp?: number;
      outcome?: 'paid' | 'uncertain' | 'failed';
      proof_id?: string;
    };
    const outcome = body.outcome ?? 'paid';
    if (outcome === 'paid' && !body.proof_id?.trim()) {
      return c.json(
        {
          code: 'PROOF_REQUIRED',
          message: 'Bukti transfer atau nota pembelian wajib diunggah sebelum menyelesaikan pembayaran.',
          request_id: reqId,
        },
        422,
      );
    }

    const started = finance.startPayment(paymentId, actor.user.id);
    if (started.error) {
      return c.json({ code: 'CONFLICT', message: started.error, request_id: reqId }, 409);
    }
    const paid = finance.recordPaymentResult({
      paymentId,
      outcome,
      actualRp: body.actual_rp !== undefined ? BigInt(Math.max(0, Math.round(body.actual_rp))) : undefined,
      paidOn: todayWibYmd(),
      proofId: body.proof_id?.trim(),
    });
    if (paid.error) {
      // Kembalikan state ke ready jika gagal validasi D8 agar user dapat mengajukan ulang nilai baru
      if (payment.state === 'processing') payment.state = 'ready';
      return c.json({ code: 'PRICE_EXCEEDED', message: paid.error, request_id: reqId }, 409);
    }

    if (req && outcome === 'paid') {
      if (req.kind === 'advance') {
        requests.syncStatus(req.id, 'awaiting_report', actor.user.id, 'Dana cair; menunggu LPJ H+2');
      } else if (req.kind === 'goods' || req.kind === 'capex_goods' || req.kind === 'capex_service') {
        requests.syncStatus(req.id, 'awaiting_receipt', actor.user.id, 'Pembayaran selesai; menunggu konfirmasi penerimaan/audit fisik');
      } else if (payment.isPersonalFinance && req.applicantId === actor.user.id && !payment.personalVerifiedBy) {
        requests.syncStatus(req.id, 'reconciling', actor.user.id, 'Menunggu verifikasi bukti reimburse pribadi oleh approver');
      } else {
        requests.syncStatus(req.id, 'completed', actor.user.id, 'Pembayaran selesai');
      }
    }

    return c.json({ payment: { id: paymentId, state: paid.payment?.state } });
  });

  router.post('/pembayaran/:id/eskalasi-harga', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const payment = finance.payments.get(c.req.param('id') ?? '');
    if (!payment) {
      return c.json({ code: 'NOT_FOUND', message: 'Pembayaran tidak ditemukan.', request_id: reqId }, 404);
    }
    const body = (await c.req.json().catch(() => null)) as {
      new_total_rp?: number;
      reason?: string;
    } | null;
    if (!body?.new_total_rp || !body.reason?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Nominal baru dan alasan kenaikan harga wajib diisi.', request_id: reqId },
        422,
      );
    }
    finance.cancelBeforePayment(payment.id);
    const esc = requests.escalatePriceIncrease(
      actor,
      payment.requestId,
      BigInt(Math.round(body.new_total_rp)),
      body.reason.trim(),
    );
    if (esc.error || !esc.request) {
      return c.json({ code: 'CONFLICT', message: esc.error ?? 'Eskalasi gagal.', request_id: reqId }, 409);
    }
    return c.json({ request: serializeRequest(esc.request, attachments, finance) });
  });

  router.post(
    '/pembayaran/:id/verifikasi-pribadi',
    requirePermission(store, 'payment.personal.verify'),
    (c) => {
      const actor = c.get('actor');
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const paymentId = c.req.param('id') ?? '';
      const res = finance.verifyPersonalFinanceProof(paymentId, actor.user.id);
      if (res.error || !res.payment) {
        return c.json({ code: 'CONFLICT', message: res.error ?? 'Verifikasi gagal.', request_id: reqId }, 409);
      }
      requests.syncStatus(
        res.payment.requestId,
        'completed',
        actor.user.id,
        'Bukti reimburse pribadi Finance tunggal diverifikasi approver',
      );
      return c.json({ ok: true });
    },
  );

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

  router.post('/kas/transfer-internal', requirePermission(store, 'cash.manage'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      source_account_id?: string;
      destination_account_id?: string;
      amount_rp?: number;
      reason?: string;
      proof_id?: string;
    } | null;
    if (!body?.source_account_id || !body.destination_account_id || !body.amount_rp || !body.reason?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Rekening sumber, tujuan, nominal, dan alasan wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = finance.executeInternalTransfer({
      sourceAccountId: body.source_account_id,
      destinationAccountId: body.destination_account_id,
      amountRp: BigInt(Math.round(body.amount_rp)),
      executorId: actor.user.id,
      reason: body.reason.trim(),
      paidOn: todayWibYmd(),
      proofId: body.proof_id?.trim(),
      currentMonthStart: currentWibMonthStart(),
    });
    if (res.error || !res.payment) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Transfer internal gagal.', request_id: reqId }, 409);
    }
    syncPaymentsToRequests(actor.user.id);
    return c.json({ payment: { id: res.payment.id, state: res.payment.state } }, 201);
  });

  // 8. Inventory (Inventori: saldo, master barang/lokasi, peringatan stok minimum, mutasi antarlokasi F13)
  router.get('/inventori', (c) => {
    const actor = c.get('actor');
    if (
      !hasRolePermission(actor.activeRole, 'inventory.manage') &&
      !hasRolePermission(actor.activeRole, 'inventory.lookup')
    ) {
      return c.json({ code: 'FORBIDDEN', message: 'Izin tidak mencukupi.' }, 403);
    }
    const balances = [...inventory.balances.values()];
    const moves = [...inventory.moves].reverse().slice(0, 200);
    const items = [...inventory.items.values()];
    const locations = [...inventory.locations.values()];
    const lowStockAlerts = inventory.getLowStockAlerts().map((a) => ({
      item_code: a.item.code,
      item_name: a.item.name,
      unit: a.item.unit,
      category: a.item.category,
      min_stock: a.item.minStock,
      total_on_hand: a.totalOnHand,
    }));
    const staffOptions = [...store.users.values()]
      .filter((u) => u.status === 'active')
      .map((u) => ({
        id: u.id,
        full_name: u.displayName,
        roles: u.roles,
      }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
    return c.json({
      balances,
      moves,
      items,
      locations,
      low_stock_alerts: lowStockAlerts,
      staff_options: staffOptions,
    });
  });

  router.post('/inventori/barang', requirePermission(store, 'inventory.manage'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      code?: string;
      name?: string;
      category?: string;
      unit?: string;
      kind?: 'consumable' | 'asset';
      min_stock?: number;
      condition?: string;
      pic?: string;
      initial_stock?: number;
      initial_location_id?: string;
    } | null;
    if (!body?.code?.trim() || !body.name?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Kode dan nama barang wajib diisi.', request_id: reqId },
        422,
      );
    }
    const item = inventory.registerItem({
      code: body.code,
      name: body.name,
      category: body.category ?? 'Umum',
      unit: body.unit ?? 'unit',
      kind: body.kind === 'asset' ? 'asset' : 'consumable',
      minStock: body.min_stock !== undefined ? Math.max(0, Math.trunc(Number(body.min_stock) || 0)) : 0,
      condition: body.condition,
      pic: body.pic,
    });
    const initQty = Math.trunc(Number(body.initial_stock) || 0);
    if (initQty > 0 && body.initial_location_id?.trim()) {
      const adj = inventory.adjustStock({
        itemId: item.code,
        locationId: body.initial_location_id.trim(),
        mode: 'delta',
        deltaQty: initQty,
        reason: 'Stok awal saat pendaftaran barang',
        actorId: actor.user.id,
        actorName: actor.user.displayName,
      });
      if (adj.error) {
        return c.json({ code: 'CONFLICT', message: adj.error, request_id: reqId }, 409);
      }
    }
    const notified = notifyLowStockIfNeeded();
    return c.json({ item, low_stock_notified: notified.length }, 201);
  });

  router.patch('/inventori/barang/:id', requirePermission(store, 'inventory.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const itemId = c.req.param('id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      category?: string;
      unit?: string;
      kind?: 'consumable' | 'asset';
      min_stock?: number;
      condition?: string;
      pic?: string;
      archived?: boolean;
    } | null;
    if (!body) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Data perubahan tidak valid.', request_id: reqId }, 422);
    }
    const res = inventory.updateItem(itemId, {
      name: body.name,
      category: body.category,
      unit: body.unit,
      kind: body.kind,
      minStock: body.min_stock !== undefined ? Number(body.min_stock) : undefined,
      condition: body.condition,
      pic: body.pic,
      archived: body.archived,
    });
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    const notified = notifyLowStockIfNeeded();
    return c.json({ item: res.item, low_stock_notified: notified.length });
  });

  router.post('/inventori/lokasi', requirePermission(store, 'inventory.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      code?: string;
      name?: string;
      kind?: 'warehouse' | 'room' | 'staff_custody';
      pic?: string;
      notes?: string;
    } | null;
    if (!body?.code?.trim() || !body.name?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Kode dan nama lokasi wajib diisi.', request_id: reqId },
        422,
      );
    }
    const kind =
      body.kind === 'room' || body.kind === 'staff_custody' ? body.kind : 'warehouse';
    if (kind === 'staff_custody' && !body.pic?.trim()) {
      return c.json(
        {
          code: 'VALIDATION_ERROR',
          message: 'Nama staf pemegang (PIC) wajib diisi untuk lokasi bertipe Dipegang Staf.',
          request_id: reqId,
        },
        422,
      );
    }
    const location = inventory.registerLocation({
      code: body.code,
      name: body.name,
      kind,
      pic: body.pic,
      notes: body.notes,
    });
    return c.json({ location }, 201);
  });

  router.patch('/inventori/lokasi/:id', requirePermission(store, 'inventory.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const locId = c.req.param('id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      kind?: 'warehouse' | 'room' | 'staff_custody';
      pic?: string;
      notes?: string;
      archived?: boolean;
    } | null;
    if (!body) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Data perubahan tidak valid.', request_id: reqId }, 422);
    }
    const res = inventory.updateLocation(locId, {
      name: body.name,
      kind: body.kind,
      pic: body.pic,
      notes: body.notes,
      archived: body.archived,
    });
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    return c.json({ location: res.location });
  });

  router.post('/inventori/mutasi', requirePermission(store, 'inventory.manage'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      item_id?: string;
      from_location_id?: string;
      to_location_id?: string;
      qty?: number;
      reason?: string;
    } | null;
    if (!body?.item_id?.trim() || !body.from_location_id?.trim() || !body.to_location_id?.trim() || !body.qty) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Barang, lokasi asal/tujuan, dan kuantitas wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = inventory.transferStock({
      itemId: body.item_id.trim(),
      fromLocationId: body.from_location_id.trim(),
      toLocationId: body.to_location_id.trim(),
      qty: Math.trunc(Number(body.qty)),
      reason: body.reason?.trim(),
      actorId: actor.user.id,
      actorName: actor.user.displayName,
    });
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    const notified = notifyLowStockIfNeeded();
    return c.json({ ok: true, low_stock_notified: notified.length }, 201);
  });

  router.post('/inventori/opname', requirePermission(store, 'inventory.manage'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      item_id?: string;
      location_id?: string;
      mode?: 'set' | 'delta';
      target_qty?: number;
      delta_qty?: number;
      reason?: string;
    } | null;
    const mode = body?.mode === 'set' ? 'set' : 'delta';
    const hasQty =
      mode === 'set'
        ? body?.target_qty !== undefined && Number.isFinite(body.target_qty)
        : body?.delta_qty !== undefined && Number.isFinite(body.delta_qty);
    if (!body?.item_id?.trim() || !body.location_id?.trim() || !hasQty) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Barang, lokasi, dan kuantitas penyesuaian wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = inventory.adjustStock({
      itemId: body.item_id.trim(),
      locationId: body.location_id.trim(),
      mode,
      targetQty: body.target_qty,
      deltaQty: body.delta_qty,
      reason: body.reason?.trim() || 'Penyesuaian stok / opname',
      actorId: actor.user.id,
      actorName: actor.user.displayName,
    });
    if (res.error) {
      return c.json({ code: 'CONFLICT', message: res.error, request_id: reqId }, 409);
    }
    const notified = notifyLowStockIfNeeded();
    return c.json({ balance: res.balance, move: res.move, low_stock_notified: notified.length }, 201);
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
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'period.close',
      targetId: body.month_start,
      outcome: 'success',
    });
    return c.json({ ok: true });
  });

  router.post('/rekonsiliasi/jurnal', requirePermission(store, 'journal.correct'), async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      period_month_start?: string;
      kind?: 'standard' | 'correction';
      corrects_id?: string;
      reason?: string;
      lines?: Array<{ ledger_code: string; debit_rp: number; credit_rp: number }>;
    } | null;
    if (!body?.period_month_start || !body.kind || !Array.isArray(body.lines)) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Periode, jenis jurnal, dan baris jurnal wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = reconciliation.postJournal({
      periodMonthStart: body.period_month_start,
      postedOn: todayWibYmd(),
      postedBy: actor.user.id,
      kind: body.kind,
      correctsId: body.corrects_id?.trim() || undefined,
      reason: body.reason?.trim() || undefined,
      lines: body.lines.map((l) => ({
        ledgerCode: l.ledger_code.trim(),
        debitRp: BigInt(Math.max(0, Math.round(Number(l.debit_rp) || 0))),
        creditRp: BigInt(Math.max(0, Math.round(Number(l.credit_rp) || 0))),
      })),
    });
    if (res.error || !res.journal) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Gagal mencatat jurnal.', request_id: reqId }, 409);
    }
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: body.kind === 'correction' ? 'journal.correction' : 'journal.post',
      targetId: res.journal.id,
      outcome: 'success',
      afterSummary: {
        period: res.journal.periodMonthStart,
        corrects_id: res.journal.correctsId ?? null,
        reason: res.journal.reason ?? null,
      },
    });
    return c.json({ journal: { id: res.journal.id, kind: res.journal.kind } }, 201);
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

  router.get('/laporan/ekspor', requirePermission(store, 'report.export'), (c) => {
    const actor = c.get('actor');
    const format = c.req.query('format') === 'csv' ? 'csv' : 'json';
    const allRequests = [...requests.requests.values()].filter((r) => !r.deletedAt);
    store.forensicAudit.append({
      actorId: actor.user.id,
      actorUsername: actor.user.username ?? actor.user.displayName,
      actorRole: actor.activeRole,
      action: 'report.export',
      targetId: `laporan-${todayWibYmd()}`,
      outcome: 'success',
      afterSummary: { format, count: allRequests.length },
    });
    if (format === 'csv') {
      const header = 'nomor,jenis,judul,status,nominal_rp,tanggal_kirim';
      const rows = allRequests.map((r) =>
        [
          r.number ?? r.id.slice(0, 8),
          r.kind,
          `"${r.title.replace(/"/g, '""')}"`,
          r.status,
          Number(r.totalRp),
          r.firstSentAt ?? '',
        ].join(','),
      );
      c.header('Content-Type', 'text/csv; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="laporan-anggaran-${todayWibYmd()}.csv"`);
      return c.body([header, ...rows].join('\n'));
    }
    return c.json({
      exported_at: new Date().toISOString(),
      items: allRequests.map((r) => serializeRequest(r, attachments, finance)),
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

  // API key management requires a user session (router-level requireAuth) and this permission.
  router.get('/integrasi/keys', requirePermission(store, 'api.keys.manage'), (c) => {
    const keys = [...apiKeyManager.keys.values()].map((k) => ({
      id: k.id,
      client_name: k.clientName,
      prefix: k.prefix,
      scopes: [...k.scopes],
      access: Object.entries(V1_KEY_SCOPES).find(
        ([, scopes]) => scopes.length === k.scopes.size && scopes.every((scope) => k.scopes.has(scope)),
      )?.[0] ?? null,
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
      access?: string;
      scopes?: string[];
      expires_in_days?: number | null;
    } | null;
    const legacy = body?.access === undefined && body?.scopes !== undefined;
    const access = body?.access === undefined ? 'read' : body.access;
    const expiry = body?.expires_in_days;
    if (
      typeof body?.client_name !== 'string' || !body.client_name.trim() ||
      (access !== 'read' && access !== 'read_write') ||
      (legacy && (!Array.isArray(body.scopes) || !body.scopes.length || body.scopes.some((scope) => typeof scope !== 'string'))) ||
      (!legacy && expiry != null && ![1, 7, 15, 30].includes(expiry))
    ) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Periksa nama klien, akses, dan masa berlaku API key.', request_id: reqId },
        422,
      );
    }
    const days = legacy ? Math.max(1, Math.min(365, Number(expiry) || 90)) : expiry;
    const expiresAt = days == null ? null : new Date(Date.now() + days * 86_400_000).toISOString();
    const { record, rawSecret } = apiKeyManager.issueKey({
      clientName: body.client_name.trim(),
      scopes: legacy ? (body.scopes ?? []) : V1_KEY_SCOPES[access],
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

  // 13. Tahap 2: Persetujuan Massal (F17), Templat Berulang & Auto-Approve (F07/D5), Duplikasi
  router.post('/tugas/keputusan-massal', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      request_ids?: string[];
      result?: 'approve' | 'reject' | 'revise';
      reason?: string;
    } | null;
    if (!Array.isArray(body?.request_ids) || body.request_ids.length === 0 || !body.result) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Daftar ID pengajuan dan keputusan wajib diisi.', request_id: reqId },
        422,
      );
    }
    const results: Array<{ request_id: string; ok: boolean; status?: string; error?: string }> = [];
    const monthStart = currentWibMonthStart();

    for (const targetId of body.request_ids) {
      const targetReq = requests.requests.get(targetId);
      if (targetReq?.kind === 'budget_increase' || targetReq?.isMicroEmergency || targetReq?.isPersonalFinance) {
        results.push({
          request_id: targetId,
          ok: false,
          error: 'Pengajuan ini wajib ditinjau secara individual.',
        });
        continue;
      }
      const res = requests.decide(actor, targetId, body.result, body.reason, { store });
      if (res.error || !res.request) {
        results.push({ request_id: targetId, ok: false, error: res.error ?? 'Gagal diputus.' });
        continue;
      }
      if (body.result === 'approve') {
        finance.evaluateApprovedRequest({
          requestId: res.request.id,
          kind: res.request.kind,
          approvedRp: res.request.totalRp,
          currentMonthStart: monthStart,
          isPersonalFinance: res.request.isPersonalFinance,
        });
        syncPaymentsToRequests(actor.user.id);
      }
      results.push({ request_id: targetId, ok: true, status: res.request.status });
    }
    return c.json({ results });
  });

  router.get('/templat', (c) => {
    const actor = c.get('actor');
    const items = [...requests.templates.values()]
      .filter((t) => !t.deletedAt && t.ownerId === actor.user.id)
      .sort((a, b) => Number(b.favorite) - Number(a.favorite))
      .map((t) => serializeTemplate(t, requests, store));
    return c.json({ items });
  });

  router.post('/templat', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      kind?: RequestKind;
      title?: string;
      reason?: string;
      frequency?: 'once' | 'weekly' | 'monthly';
      trigger_mode?: TemplateTriggerMode;
      schedule_day_of_week?: number;
      schedule_day_of_month?: number;
      active?: boolean;
      favorite?: boolean;
      bank_account_id?: string;
      manual_bank_account?: string;
      lines?: Array<{
        description: string;
        requested_qty: number;
        unit_price_rp: number;
        target_location_id?: string;
        vendor_id?: string;
      }>;
    } | null;
    if (!body?.kind || !body.title?.trim() || !Array.isArray(body.lines) || body.lines.length === 0) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Jenis, judul, dan rincian templat wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = requests.saveTemplate(actor, {
      kind: body.kind,
      title: body.title,
      reason: body.reason,
      frequency: body.frequency,
      triggerMode: body.trigger_mode,
      scheduleDayOfWeek: body.schedule_day_of_week,
      scheduleDayOfMonth: body.schedule_day_of_month,
      active: body.active,
      favorite: body.favorite,
      bankAccountId: body.bank_account_id?.trim() || undefined,
      manualBankAccount: body.manual_bank_account?.trim() || undefined,
      lines: body.lines.map((l) => ({
        description: l.description.trim(),
        requestedQty: Math.max(1, Number(l.requested_qty) || 1),
        unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
        targetLocationId: l.target_location_id?.trim() || undefined,
        vendorId: l.vendor_id?.trim() || undefined,
      })),
    });
    if (res.error || !res.template) {
      return c.json(
        { code: res.forbidden ? 'FORBIDDEN' : 'VALIDATION_ERROR', message: res.error ?? 'Gagal menyimpan templat.', request_id: reqId },
        res.forbidden ? 403 : 422,
      );
    }
    return c.json({ template: serializeTemplate(res.template, requests, store) }, 201);
  });

  router.patch('/templat/:id', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      title?: string;
      reason?: string;
      frequency?: 'weekly' | 'monthly';
      trigger_mode?: TemplateTriggerMode;
      schedule_day_of_week?: number;
      schedule_day_of_month?: number;
      active?: boolean;
      bank_account_id?: string;
      manual_bank_account?: string;
      lines?: Array<{
        description: string;
        requested_qty: number;
        unit_price_rp: number;
        target_location_id?: string;
        vendor_id?: string;
      }>;
    } | null;
    if (!body) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Data perubahan tidak valid.', request_id: reqId }, 422);
    }
    const res = requests.updateTemplate(actor, c.req.param('id') ?? '', {
      title: body.title,
      reason: body.reason,
      frequency: body.frequency,
      triggerMode: body.trigger_mode,
      scheduleDayOfWeek: body.schedule_day_of_week,
      scheduleDayOfMonth: body.schedule_day_of_month,
      active: body.active,
      bankAccountId: body.bank_account_id,
      manualBankAccount: body.manual_bank_account,
      lines: body.lines?.map((l) => ({
        description: l.description.trim(),
        requestedQty: Math.max(1, Number(l.requested_qty) || 1),
        unitPriceRp: BigInt(Math.max(0, Math.round(Number(l.unit_price_rp) || 0))),
        targetLocationId: l.target_location_id?.trim() || undefined,
        vendorId: l.vendor_id?.trim() || undefined,
      })),
    });
    if (res.error || !res.template) {
      const status = res.forbidden ? 403 : res.error?.includes('tidak ditemukan') ? 404 : 422;
      return c.json(
        { code: res.forbidden ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR', message: res.error ?? 'Gagal memperbarui templat.', request_id: reqId },
        status,
      );
    }
    return c.json({ template: serializeTemplate(res.template, requests, store) });
  });

  router.post(
    '/templat/:id/sahkan',
    requirePermission(store, 'approval.automation.configure'),
    (c) => {
      const actor = c.get('actor');
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const res = requests.approveTemplate(actor, c.req.param('id') ?? '');
      if (res.error || !res.template) {
        return c.json(
          { code: res.forbidden ? 'FORBIDDEN' : 'NOT_FOUND', message: res.error ?? 'Templat tidak ditemukan.', request_id: reqId },
          res.forbidden ? 403 : 404,
        );
      }
      store.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'template.approve',
        targetId: res.template.id,
        outcome: 'success',
        afterSummary: { version: res.template.version, approved: true },
      });
      return c.json({ template: serializeTemplate(res.template, requests, store) });
    },
  );

  router.post(
    '/templat/:id/tolak',
    requirePermission(store, 'approval.automation.configure'),
    async (c) => {
      const actor = c.get('actor');
      const reqId = c.res.headers.get('X-Request-Id') ?? '';
      const body = (await c.req.json().catch(() => null)) as { reason?: string } | null;
      if (!body?.reason?.trim()) {
        return c.json(
          { code: 'VALIDATION_ERROR', message: 'Alasan penolakan wajib diisi.', request_id: reqId },
          422,
        );
      }
      const res = requests.rejectTemplate(actor, c.req.param('id') ?? '', body.reason);
      if (res.error || !res.template) {
        return c.json(
          { code: res.forbidden ? 'FORBIDDEN' : 'NOT_FOUND', message: res.error ?? 'Templat tidak ditemukan.', request_id: reqId },
          res.forbidden ? 403 : 404,
        );
      }
      store.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'template.reject',
        targetId: res.template.id,
        outcome: 'success',
        afterSummary: { reason: res.template.rejectionReason },
      });
      return c.json({ template: serializeTemplate(res.template, requests, store) });
    },
  );

  router.post('/templat/:id/ajukan', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => ({}))) as { attachment_ids?: string[] } | null;
    const monthStart = currentWibMonthStart();
    const res = requests.submitFromTemplate(actor, c.req.param('id') ?? '', {
      availableBudgetRp: finance.getAvailableBudget(monthStart),
      attachmentIds: Array.isArray(body?.attachment_ids) ? body.attachment_ids : undefined,
    });
    if (res.error || !res.request) {
      const status = res.forbidden ? 403 : res.error?.includes('tidak ditemukan') ? 404 : 422;
      return c.json(
        { code: res.forbidden ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'VALIDATION_ERROR', message: res.error ?? 'Gagal mengajukan dari templat.', request_id: reqId },
        status,
      );
    }
    if (res.request.status === 'approved') {
      finance.evaluateApprovedRequest({
        requestId: res.request.id,
        kind: res.request.kind,
        approvedRp: res.request.totalRp,
        currentMonthStart: monthStart,
        isPersonalFinance: res.request.isPersonalFinance,
      });
      syncPaymentsToRequests(actor.user.id);
    }
    notifications.enqueueNewSubmission({
      eventId: crypto.randomUUID(),
      requestId: res.request.id,
      requestNumber: res.request.number ?? res.request.id.slice(0, 8),
      groupChannelId: 'default-group',
      appUrl: '',
    });
    return c.json({ request: serializeRequest(res.request, attachments, finance) }, 201);
  });

  router.post('/templat/:id/favorit', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const res = requests.toggleFavoriteTemplate(actor, c.req.param('id') ?? '');
    if (res.error || !res.template) {
      return c.json(
        { code: res.forbidden ? 'FORBIDDEN' : 'NOT_FOUND', message: res.error ?? 'Templat tidak ditemukan.', request_id: reqId },
        res.forbidden ? 403 : 404,
      );
    }
    return c.json({ template: { id: res.template.id, favorite: res.template.favorite } });
  });

  router.delete('/templat/:id', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const res = requests.deleteTemplate(actor, c.req.param('id') ?? '');
    if (res.error) {
      return c.json(
        { code: res.forbidden ? 'FORBIDDEN' : 'NOT_FOUND', message: res.error, request_id: reqId },
        res.forbidden ? 403 : 404,
      );
    }
    return c.json({ ok: true });
  });

  router.post('/pengajuan/:id/duplikasi', (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const res = requests.duplicateRequest(actor, c.req.param('id') ?? '');
    if (res.error || !res.request) {
      return c.json({ code: 'NOT_FOUND', message: res.error ?? 'Pengajuan tidak ditemukan.', request_id: reqId }, 404);
    }
    return c.json({ request: serializeRequest(res.request, attachments, finance) }, 201);
  });

  router.get('/akun/otomatisasi', (c) => {
    const actor = c.get('actor');
    const key = `${actor.user.id}:${actor.activeRole}`;
    const setting = requests.autoApproveSettings.get(key);
    return c.json({
      allowed: hasRolePermission(actor.activeRole, 'approval.automation.configure'),
      technical_enabled: setting?.technicalEnabled ?? false,
      approval_enabled: setting?.approvalEnabled ?? false,
    });
  });

  router.patch(
    '/akun/otomatisasi',
    requirePermission(store, 'approval.automation.configure'),
    async (c) => {
      const actor = c.get('actor');
      const body = (await c.req.json().catch(() => ({}))) as {
        technical_enabled?: boolean;
        approval_enabled?: boolean;
      };
      const updated = requests.setAutoApproveSetting(actor.user.id, actor.activeRole as import('../../shared/permissions.js').RoleCode, {
        technicalEnabled: body.technical_enabled,
        approvalEnabled: body.approval_enabled,
      });
      store.forensicAudit.append({
        actorId: actor.user.id,
        actorUsername: actor.user.username ?? actor.user.displayName,
        actorRole: actor.activeRole,
        action: 'approval.automation.configure',
        targetId: updated.key,
        outcome: 'success',
        afterSummary: {
          technical_enabled: updated.technicalEnabled,
          approval_enabled: updated.approvalEnabled,
        },
      });
      return c.json({
        technical_enabled: updated.technicalEnabled,
        approval_enabled: updated.approvalEnabled,
      });
    },
  );

  // 14. Tahap 2: Impor Mutasi Bank CSV & Pencocokan (F14)
  router.get('/kas/mutasi', requirePermission(store, 'cash.manage'), (c) => {
    const mutations = [...reconciliation.bankMutations.values()].map((m) => ({
      id: m.id,
      account_id: m.accountId,
      tx_date: m.txDate,
      reference: m.reference,
      description: m.description,
      debit_rp: Number(m.debitRp),
      credit_rp: Number(m.creditRp),
      matched_payment_id: m.matchedPaymentId ?? null,
      status: m.status,
      imported_at: m.importedAt,
    }));
    return c.json({ mutations });
  });

  router.post('/kas/impor-mutasi', requirePermission(store, 'cash.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      account_id?: string;
      csv_content?: string;
    } | null;
    if (!body?.account_id || !body.csv_content?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Rekening dan isi CSV mutasi wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = reconciliation.importBankCsv({
      accountId: body.account_id,
      csvContent: body.csv_content,
    });
    return c.json(res, res.duplicate ? 200 : 201);
  });

  router.post('/kas/mutasi/:id/cocokkan', requirePermission(store, 'cash.manage'), async (c) => {
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as { payment_id?: string } | null;
    if (!body?.payment_id) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'ID pembayaran internal wajib diisi.', request_id: reqId },
        422,
      );
    }
    const res = reconciliation.matchMutation(c.req.param('id') ?? '', body.payment_id);
    if (res.error || !res.mutation) {
      return c.json({ code: 'CONFLICT', message: res.error ?? 'Pencocokan gagal.', request_id: reqId }, 409);
    }
    return c.json({ ok: true, status: res.mutation.status });
  });

  // 15. Tahap 2: Langganan Web Push per Perangkat (F10)
  router.get('/notifikasi/push', (c) => {
    const actor = c.get('actor');
    const subs = notifications.listPushSubscriptions(actor.user.id).map((s) => ({
      id: s.id,
      endpoint: s.endpoint,
      created_at: s.createdAt,
    }));
    return c.json({
      subscriptions: subs,
      vapid_public_key: process.env.VAPID_PUBLIC_KEY?.trim() || null,
    });
  });

  router.post('/notifikasi/push', async (c) => {
    const actor = c.get('actor');
    const reqId = c.res.headers.get('X-Request-Id') ?? '';
    const body = (await c.req.json().catch(() => null)) as {
      endpoint?: string;
      p256dh?: string;
      auth?: string;
    } | null;
    if (!body?.endpoint?.trim() || !body.p256dh?.trim() || !body.auth?.trim()) {
      return c.json(
        { code: 'VALIDATION_ERROR', message: 'Data langganan Web Push tidak lengkap.', request_id: reqId },
        422,
      );
    }
    const sub = notifications.subscribePush({
      userId: actor.user.id,
      endpoint: body.endpoint,
      p256dh: body.p256dh,
      auth: body.auth,
      userAgent: c.req.header('user-agent'),
    });
    return c.json({ subscription: { id: sub.id, endpoint: sub.endpoint } }, 201);
  });

  router.delete('/notifikasi/push', async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => ({}))) as { endpoint?: string };
    const removed = notifications.unsubscribePush(actor.user.id, body.endpoint);
    return c.json({ ok: true, removed });
  });

  return router;
}
