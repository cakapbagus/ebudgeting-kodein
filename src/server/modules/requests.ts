import {
  addWorkdaysMonFri,
  type RequestKind,
  type RequestStatus,
  resolveApproverRoute,
  todayWibYmd,
} from '../../shared/domain.js';
import type { AllRoleCode, PermissionCode, RoleCode } from '../../shared/permissions.js';
import type { AccessStore, ActorContext } from '../access/store.js';

export interface RequestLine {
  lineNo: number;
  description: string;
  itemId?: string;
  vendorId?: string;
  targetLocationId?: string;
  requestedQty: number;
  allocatedQty: number;
  buyQty: number;
  unitPriceRp: bigint;
  subtotalRp: bigint;
  changeReason?: string;
}

export interface TaskItem {
  id: string;
  requestId: string;
  revision: number;
  stage: 'technical' | 'approval' | 'cc' | 'micro_exception';
  assigneeRole: RoleCode;
  state: 'open' | 'closed';
  assignedAt: string;
}

export interface DecisionRecord {
  id: string;
  requestId: string;
  revision: number;
  stage: 'technical' | 'approval' | 'micro_exception';
  result: 'approve' | 'reject' | 'revise';
  mode: 'manual' | 'combined' | 'recurring';
  actorId: string;
  actorRole: AllRoleCode;
  delegatedFromId?: string;
  reason?: string;
  decidedAt: string;
}

export interface StatusEventRecord {
  seq: number;
  fromState?: RequestStatus;
  toState: RequestStatus;
  actorId: string;
  reason?: string;
  occurredAt: string;
}

export interface RevisionSnapshot {
  revision: number;
  totalRp: bigint;
  reason?: string;
  changedAt: string;
}

export interface RequestTemplate {
  id: string;
  ownerId: string;
  kind: RequestKind;
  title: string;
  frequency: 'once' | 'weekly' | 'monthly';
  favorite: boolean;
  approved: boolean;
  version: number;
  totalRp: bigint;
  bankAccountId?: string;
  manualBankAccount?: string;
  lines: Array<{
    description: string;
    itemId?: string;
    vendorId?: string;
    targetLocationId?: string;
    requestedQty: number;
    unitPriceRp: bigint;
  }>;
  createdAt: string;
}

export interface AutoApproveSetting {
  key: string; // `${userId}:${role}`
  userId: string;
  role: RoleCode;
  technicalEnabled: boolean;
  approvalEnabled: boolean;
  updatedAt: string;
}

export interface RequestRecord {
  id: string;
  number?: string;
  kind: RequestKind;
  applicantId: string;
  applicantRole: AllRoleCode;
  title: string;
  reason?: string;
  activityId?: string;
  beneficiaryId?: string;
  isPersonalFinance?: boolean;
  bankAccountId?: string;
  manualBankAccount?: string;
  activityEndYmd?: string;
  isMicroEmergency?: boolean;
  microExceptionApprovedBy?: string;
  budgetPeriod?: string;
  budgetCause?: string;
  budgetAllocation?: string;
  remainingBudgetAtCreationRp?: bigint;
  urgent: boolean;
  urgencyReason?: string;
  templateId?: string;
  templateApproved?: boolean;
  fullStockOnly?: boolean;
  status: RequestStatus;
  revision: number;
  version: number;
  totalRp: bigint;
  lines: RequestLine[];
  attachmentIds: string[];
  firstSentAt?: string;
  lpjDueOn?: string;
  lpjSubmittedAt?: string;
  lpjAttachmentIds?: string[];
  lpjLateEscalated?: boolean;
  reimburseDueOn?: string;
  physicalAuditConfirmedBy?: string;
  physicalAuditConfirmedAt?: string;
  physicalAuditAttachmentIds?: string[];
  fullStockHandoverConfirmedBy?: string;
  fullStockHandoverAttachmentIds?: string[];
  antiSplitFlagged: boolean;
  autoApproveFallbackReason?: string;
  deletedAt?: string;
  decisions: DecisionRecord[];
  statusEvents: StatusEventRecord[];
  revisionHistory: RevisionSnapshot[];
}

function approvalPermissionForRequest(req: RequestRecord, approverRole: RoleCode): PermissionCode {
  if (req.kind === 'budget_increase') return 'budget.increase.approve';
  if (req.kind === 'capex_goods' || req.kind === 'capex_service') return 'capex.approve';
  return approverRole === 'kepsek' ? 'operating.approve.school' : 'operating.approve.foundation';
}

export class RequestService {
  requests = new Map<string, RequestRecord>();
  tasks = new Map<string, TaskItem>();
  templates = new Map<string, RequestTemplate>();
  autoApproveSettings = new Map<string, AutoApproveSetting>();
  private seqCounter = 0;

  saveTemplate(
    actor: ActorContext,
    input: {
      kind: RequestKind;
      title: string;
      frequency?: 'once' | 'weekly' | 'monthly';
      favorite?: boolean;
      approved?: boolean;
      bankAccountId?: string;
      manualBankAccount?: string;
      lines: Array<{
        description: string;
        itemId?: string;
        vendorId?: string;
        targetLocationId?: string;
        requestedQty: number;
        unitPriceRp: bigint;
      }>;
    },
  ): RequestTemplate {
    const totalRp = input.lines.reduce(
      (sum, l) => sum + BigInt(Math.max(1, l.requestedQty)) * l.unitPriceRp,
      0n,
    );
    const tpl: RequestTemplate = {
      id: crypto.randomUUID(),
      ownerId: actor.user.id,
      kind: input.kind,
      title: input.title.trim(),
      frequency: input.frequency ?? 'monthly',
      favorite: Boolean(input.favorite),
      approved: Boolean(input.approved),
      version: 1,
      totalRp,
      bankAccountId: input.bankAccountId,
      manualBankAccount: input.manualBankAccount,
      lines: input.lines.map((l) => ({ ...l })),
      createdAt: new Date().toISOString(),
    };
    this.templates.set(tpl.id, tpl);
    return tpl;
  }

  approveTemplate(templateId: string): { template?: RequestTemplate; error?: string } {
    const tpl = this.templates.get(templateId);
    if (!tpl) return { error: 'Templat tidak ditemukan.' };
    tpl.approved = true;
    tpl.version += 1;
    return { template: tpl };
  }

  toggleFavoriteTemplate(templateId: string): { template?: RequestTemplate; error?: string } {
    const tpl = this.templates.get(templateId);
    if (!tpl) return { error: 'Templat tidak ditemukan.' };
    tpl.favorite = !tpl.favorite;
    return { template: tpl };
  }

  setAutoApproveSetting(
    userId: string,
    role: RoleCode,
    patch: { technicalEnabled?: boolean; approvalEnabled?: boolean },
  ): AutoApproveSetting {
    const key = `${userId}:${role}`;
    const existing = this.autoApproveSettings.get(key) ?? {
      key,
      userId,
      role,
      technicalEnabled: false,
      approvalEnabled: false,
      updatedAt: new Date().toISOString(),
    };
    if (patch.technicalEnabled !== undefined) existing.technicalEnabled = patch.technicalEnabled;
    if (patch.approvalEnabled !== undefined) existing.approvalEnabled = patch.approvalEnabled;
    existing.updatedAt = new Date().toISOString();
    this.autoApproveSettings.set(key, existing);
    return existing;
  }

  isStageAutoApproveEnabled(role: RoleCode, stage: 'technical' | 'approval'): boolean {
    for (const s of this.autoApproveSettings.values()) {
      if (s.role !== role) continue;
      if (stage === 'technical' && s.technicalEnabled) return true;
      if (stage === 'approval' && s.approvalEnabled) return true;
    }
    return false;
  }

  duplicateRequest(
    actor: ActorContext,
    sourceRequestId: string,
  ): { request?: RequestRecord; error?: string } {
    const src = this.requests.get(sourceRequestId);
    if (!src || src.deletedAt) return { error: 'Pengajuan asal tidak ditemukan.' };
    const copy = this.createDraft(actor, {
      kind: src.kind,
      title: `${src.title} (Salinan)`,
      reason: src.reason,
      activityId: src.activityId,
      bankAccountId: src.bankAccountId,
      manualBankAccount: src.manualBankAccount,
      templateId: src.templateId,
      templateApproved: src.templateApproved,
      lines: src.lines.map((l) => ({
        description: l.description,
        itemId: l.itemId,
        vendorId: l.vendorId,
        targetLocationId: l.targetLocationId,
        requestedQty: l.requestedQty,
        unitPriceRp: l.unitPriceRp,
      })),
    });
    return { request: copy };
  }

  createDraft(
    actor: ActorContext,
    input: {
      kind: RequestKind;
      title: string;
      reason?: string;
      activityId?: string;
      beneficiaryId?: string;
      isPersonalFinance?: boolean;
      bankAccountId?: string;
      manualBankAccount?: string;
      isMicroEmergency?: boolean;
      budgetPeriod?: string;
      budgetCause?: string;
      budgetAllocation?: string;
      remainingBudgetAtCreationRp?: bigint;
      urgent?: boolean;
      urgencyReason?: string;
      templateId?: string;
      templateApproved?: boolean;
      activityEndYmd?: string;
      attachmentIds?: string[];
      lines: Array<{
        description: string;
        itemId?: string;
        vendorId?: string;
        targetLocationId?: string;
        requestedQty: number;
        allocatedQty?: number;
        buyQty?: number;
        unitPriceRp: bigint;
      }>;
    },
  ): RequestRecord {
    const lines: RequestLine[] = input.lines.map((line, idx) => {
      const allocatedQty = line.allocatedQty ?? 0;
      const buyQty = line.buyQty ?? Math.max(0, line.requestedQty - allocatedQty);
      const subtotalRp = BigInt(Math.round(buyQty)) * line.unitPriceRp;
      return {
        lineNo: idx + 1,
        description: line.description,
        itemId: line.itemId,
        vendorId: line.vendorId,
        targetLocationId: line.targetLocationId,
        requestedQty: line.requestedQty,
        allocatedQty,
        buyQty,
        unitPriceRp: line.unitPriceRp,
        subtotalRp,
      };
    });
    const totalRp = lines.reduce((sum, l) => sum + l.subtotalRp, 0n);
    const isPersonalFinance =
      input.isPersonalFinance ??
      (actor.activeRole === 'finance' &&
        (input.kind === 'reimbursement' || input.beneficiaryId === actor.user.id));

    const record: RequestRecord = {
      id: crypto.randomUUID(),
      kind: input.kind,
      applicantId: actor.user.id,
      applicantRole: actor.activeRole,
      title: input.title,
      reason: input.reason,
      activityId: input.activityId,
      beneficiaryId: input.beneficiaryId,
      isPersonalFinance,
      bankAccountId: input.bankAccountId,
      manualBankAccount: input.manualBankAccount,
      activityEndYmd: input.activityEndYmd,
      isMicroEmergency: Boolean(input.isMicroEmergency),
      budgetPeriod: input.budgetPeriod,
      budgetCause: input.budgetCause,
      budgetAllocation: input.budgetAllocation,
      remainingBudgetAtCreationRp: input.remainingBudgetAtCreationRp,
      urgent: Boolean(input.urgent),
      urgencyReason: input.urgencyReason,
      templateId: input.templateId,
      templateApproved: input.templateApproved,
      status: 'draft',
      revision: 1,
      version: 1,
      totalRp,
      lines,
      attachmentIds: input.attachmentIds ? [...input.attachmentIds] : [],
      lpjDueOn:
        input.kind === 'advance' && input.activityEndYmd
          ? addWorkdaysMonFri(input.activityEndYmd, 2)
          : undefined,
      reimburseDueOn:
        input.kind === 'reimbursement' && input.activityEndYmd
          ? addWorkdaysMonFri(input.activityEndYmd, 5)
          : undefined,
      antiSplitFlagged: false,
      decisions: [],
      statusEvents: [],
      revisionHistory: [],
    };
    this.requests.set(record.id, record);
    return record;
  }

  updateDraft(
    actor: ActorContext,
    requestId: string,
    patch: {
      title?: string;
      reason?: string;
      urgent?: boolean;
      urgencyReason?: string;
      bankAccountId?: string;
      manualBankAccount?: string;
      activityEndYmd?: string;
      isMicroEmergency?: boolean;
      attachmentIds?: string[];
      lines?: Array<{
        description: string;
        itemId?: string;
        vendorId?: string;
        targetLocationId?: string;
        requestedQty: number;
        allocatedQty?: number;
        buyQty?: number;
        unitPriceRp: bigint;
      }>;
    },
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.applicantId !== actor.user.id) return { error: 'Hanya pengaju yang dapat mengubah draf.' };
    if (req.status !== 'draft' && req.status !== 'revision') {
      return { error: 'Pengajuan hanya dapat diubah saat berstatus draf atau revisi.' };
    }
    if (patch.title !== undefined) req.title = patch.title.trim();
    if (patch.reason !== undefined) req.reason = patch.reason;
    if (patch.urgent !== undefined) req.urgent = patch.urgent;
    if (patch.urgencyReason !== undefined) req.urgencyReason = patch.urgencyReason;
    if (patch.bankAccountId !== undefined) req.bankAccountId = patch.bankAccountId;
    if (patch.manualBankAccount !== undefined) req.manualBankAccount = patch.manualBankAccount;
    if (patch.isMicroEmergency !== undefined) req.isMicroEmergency = patch.isMicroEmergency;
    if (patch.attachmentIds !== undefined) req.attachmentIds = [...patch.attachmentIds];
    if (patch.activityEndYmd !== undefined) {
      req.activityEndYmd = patch.activityEndYmd;
      if (req.kind === 'advance' && patch.activityEndYmd) {
        req.lpjDueOn = addWorkdaysMonFri(patch.activityEndYmd, 2);
      }
      if (req.kind === 'reimbursement' && patch.activityEndYmd) {
        req.reimburseDueOn = addWorkdaysMonFri(patch.activityEndYmd, 5);
      }
    }
    if (patch.lines && patch.lines.length > 0) {
      req.lines = patch.lines.map((line, idx) => {
        const allocatedQty = line.allocatedQty ?? 0;
        const buyQty = line.buyQty ?? Math.max(0, line.requestedQty - allocatedQty);
        return {
          lineNo: idx + 1,
          description: line.description,
          itemId: line.itemId,
          vendorId: line.vendorId,
          targetLocationId: line.targetLocationId,
          requestedQty: line.requestedQty,
          allocatedQty,
          buyQty,
          unitPriceRp: line.unitPriceRp,
          subtotalRp: BigInt(Math.round(buyQty)) * line.unitPriceRp,
        };
      });
      req.totalRp = req.lines.reduce((sum, l) => sum + l.subtotalRp, 0n);
    }
    req.version += 1;
    return { request: req };
  }

  deleteDraft(actor: ActorContext, requestId: string): { ok?: true; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.applicantId !== actor.user.id) return { error: 'Hanya pengaju yang dapat menghapus draf.' };
    if (req.status !== 'draft') return { error: 'Hanya draf yang dapat dihapus.' };
    req.deletedAt = new Date().toISOString();
    req.version += 1;
    return { ok: true };
  }

  private pushStatus(req: RequestRecord, toState: RequestStatus, actorId: string, reason?: string) {
    const fromState = req.status;
    req.status = toState;
    req.version += 1;
    req.statusEvents.push({
      seq: req.statusEvents.length + 1,
      fromState,
      toState,
      actorId,
      reason,
      occurredAt: new Date().toISOString(),
    });
  }

  syncStatus(requestId: string, toState: RequestStatus, actorId: string, reason?: string) {
    const req = this.requests.get(requestId);
    if (!req || req.status === toState) return;
    this.pushStatus(req, toState, actorId, reason);
  }

  private closeOpenTasks(requestId: string, stageFilter?: TaskItem['stage']) {
    for (const task of this.tasks.values()) {
      if (
        task.requestId === requestId &&
        task.state === 'open' &&
        (!stageFilter || task.stage === stageFilter)
      ) {
        task.state = 'closed';
      }
    }
  }

  /**
   * D18: Deteksi indikasi pemecahan transaksi dalam jendela 7 hari
   * berdasarkan kesamaan kegiatan atau vendor.
   */
  detectAntiSplitting(candidate: RequestRecord, now = new Date()): boolean {
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const vendorIds = new Set(candidate.lines.map((l) => l.vendorId).filter(Boolean));
    for (const other of this.requests.values()) {
      if (other.id === candidate.id || other.deletedAt || !other.firstSentAt) continue;
      const diff = Math.abs(now.getTime() - new Date(other.firstSentAt).getTime());
      if (diff > sevenDaysMs) continue;
      if (candidate.activityId && other.activityId === candidate.activityId) return true;
      if (other.lines.some((l) => l.vendorId && vendorIds.has(l.vendorId))) return true;
    }
    return false;
  }

  private openNominalApprovalTasks(req: RequestRecord, actorId: string, now: Date) {
    const route = resolveApproverRoute(req.kind, req.totalRp);
    this.pushStatus(req, 'review', actorId);
    const taskId = crypto.randomUUID();
    this.tasks.set(taskId, {
      id: taskId,
      requestId: req.id,
      revision: req.revision,
      stage: 'approval',
      assigneeRole: route.approverRole,
      state: 'open',
      assignedAt: now.toISOString(),
    });
    for (const ccRole of route.ccRoles) {
      const ccId = crypto.randomUUID();
      this.tasks.set(ccId, {
        id: ccId,
        requestId: req.id,
        revision: req.revision,
        stage: 'cc',
        assigneeRole: ccRole,
        state: 'open',
        assignedAt: now.toISOString(),
      });
    }
    if (req.isMicroEmergency && !req.microExceptionApprovedBy) {
      const exId = crypto.randomUUID();
      this.tasks.set(exId, {
        id: exId,
        requestId: req.id,
        revision: req.revision,
        stage: 'micro_exception',
        assigneeRole: 'kepsek',
        state: 'open',
        assignedAt: now.toISOString(),
      });
    }
  }

  submit(
    actor: ActorContext,
    requestId: string,
    opts?: { now?: Date; autoApproveEnabled?: boolean; availableBudgetRp?: bigint },
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.applicantId !== actor.user.id) return { error: 'Hanya pengaju yang dapat mengirim.' };
    if (req.status !== 'draft' && req.status !== 'revision') {
      return { error: 'Status pengajuan tidak mengizinkan pengiriman.' };
    }
    if (req.urgent && (!req.urgencyReason || req.urgencyReason.trim().length === 0)) {
      return { error: 'Alasan wajib diisi untuk pengajuan mendesak (D15).' };
    }
    if (req.kind === 'budget_increase' && (!req.reason || req.reason.trim().length === 0)) {
      return { error: 'Alasan wajib diisi untuk penambahan anggaran.' };
    }
    if (
      (req.kind === 'reimbursement' || req.kind === 'funding') &&
      (!req.attachmentIds || req.attachmentIds.length === 0)
    ) {
      return {
        error:
          req.kind === 'reimbursement'
            ? 'Lampiran pendukung (struk/nota) wajib diunggah untuk reimbursement (F03).'
            : 'Lampiran pendukung (invoice/tagihan) wajib diunggah untuk pembayaran langsung / jasa (F03).',
      };
    }

    const now = opts?.now ?? new Date();
    if (req.kind === 'reimbursement' && req.reimburseDueOn) {
      const todayYmd = todayWibYmd(now);
      if (todayYmd > req.reimburseDueOn) {
        return {
          error: `Batas klaim reimburse H+5 hari kerja (${req.reimburseDueOn}) telah terlewati (D3).`,
        };
      }
    }

    if (!req.firstSentAt) {
      req.firstSentAt = now.toISOString();
      this.seqCounter += 1;
      const prefix = req.kind === 'budget_increase' ? 'TB' : 'PJ';
      const wibYmd = todayWibYmd(now);
      const ym = `${wibYmd.slice(0, 4)}${wibYmd.slice(5, 7)}`;
      req.number = `${prefix}-${ym}-${String(this.seqCounter).padStart(3, '0')}`;
    }

    req.antiSplitFlagged = this.detectAntiSplitting(req, now);
    this.closeOpenTasks(req.id);

    const isCombinedTech =
      (req.kind === 'goods' && actor.activeRole === 'sarpras') ||
      (req.kind === 'capex_goods' && actor.activeRole === 'finance');

    if (isCombinedTech) {
      const missingTarget = req.lines.some((l) => l.buyQty > 0 && !l.targetLocationId);
      if (missingTarget) {
        return { error: 'Target inventori/aset wajib diisi pada formulir gabungan.' };
      }
      req.decisions.push({
        id: crypto.randomUUID(),
        requestId: req.id,
        revision: req.revision,
        stage: 'technical',
        result: 'approve',
        mode: 'combined',
        actorId: actor.user.id,
        actorRole: actor.activeRole,
        reason: 'Persetujuan teknis otomatis (formulir gabungan D4/D19)',
        decidedAt: now.toISOString(),
      });
      if (req.kind === 'goods' && req.lines.every((l) => l.buyQty === 0)) {
        req.fullStockOnly = true;
        this.pushStatus(req, 'awaiting_receipt', actor.user.id, 'Stok penuh dari gudang (F02)');
        return { request: req };
      }
    } else if (req.kind === 'goods') {
      const tpl = req.templateId ? this.templates.get(req.templateId) : undefined;
      const isTplApproved = tpl ? tpl.approved : Boolean(req.templateApproved);
      const allHaveTarget = req.lines.every((l) => l.buyQty === 0 || Boolean(l.targetLocationId));
      const canAutoTech =
        Boolean(req.templateId) &&
        isTplApproved &&
        !req.antiSplitFlagged &&
        !req.isPersonalFinance &&
        allHaveTarget &&
        this.isStageAutoApproveEnabled('sarpras', 'technical');

      if (canAutoTech) {
        req.decisions.push({
          id: crypto.randomUUID(),
          requestId: req.id,
          revision: req.revision,
          stage: 'technical',
          result: 'approve',
          mode: 'recurring',
          actorId: 'system-auto',
          actorRole: 'sarpras',
          reason: 'Pemeriksaan teknis otomatis pengajuan berulang (F07/D5)',
          decidedAt: now.toISOString(),
        });
      } else {
        this.pushStatus(req, 'technical', actor.user.id);
        const techId = crypto.randomUUID();
        this.tasks.set(techId, {
          id: techId,
          requestId: req.id,
          revision: req.revision,
          stage: 'technical',
          assigneeRole: 'sarpras',
          state: 'open',
          assignedAt: now.toISOString(),
        });
        return { request: req };
      }
    }

    const route = resolveApproverRoute(req.kind, req.totalRp);
    const tpl = req.templateId ? this.templates.get(req.templateId) : undefined;
    const isTemplateApproved = tpl ? tpl.approved : Boolean(req.templateApproved);
    const stageEnabled =
      Boolean(opts?.autoApproveEnabled) ||
      this.isStageAutoApproveEnabled(route.approverRole, 'approval');

    const isOperating =
      req.kind !== 'capex_goods' &&
      req.kind !== 'capex_service' &&
      req.kind !== 'internal_transfer';

    let fallbackReason: string | undefined;
    if (req.templateId) {
      if (!isTemplateApproved) fallbackReason = 'Templat belum disahkan (D5).';
      else if (tpl && tpl.totalRp !== req.totalRp) fallbackReason = 'Nominal berubah dari templat (D5).';
      else if (tpl && (tpl.bankAccountId ?? '') !== (req.bankAccountId ?? ''))
        fallbackReason = 'Rekening tujuan berubah dari templat (D5).';
      else if (req.antiSplitFlagged) fallbackReason = 'Indikasi pemecahan transaksi dalam 7 hari (D18).';
      else if (req.isPersonalFinance) fallbackReason = 'Transaksi pribadi Finance wajib manual (D19).';
      else if (req.isMicroEmergency) fallbackReason = 'Nota mikro darurat wajib manual (F03).';
      else if (isOperating && opts?.availableBudgetRp !== undefined && opts.availableBudgetRp < req.totalRp)
        fallbackReason = 'Pagu operasional tersedia tidak mencukupi (D5).';
      else if (!stageEnabled) fallbackReason = 'Persetujuan otomatis tahap ini belum diaktifkan petugas.';
    }

    const canAutoApprove =
      stageEnabled &&
      Boolean(req.templateId) &&
      isTemplateApproved &&
      !fallbackReason &&
      !req.antiSplitFlagged &&
      !req.isPersonalFinance &&
      !req.isMicroEmergency &&
      req.kind !== 'budget_increase' &&
      req.kind !== 'refund';

    req.autoApproveFallbackReason = canAutoApprove ? undefined : fallbackReason;

    if (canAutoApprove) {
      req.decisions.push({
        id: crypto.randomUUID(),
        requestId: req.id,
        revision: req.revision,
        stage: 'approval',
        result: 'approve',
        mode: 'recurring',
        actorId: 'system-auto',
        actorRole: route.approverRole,
        reason: 'Persetujuan otomatis pengajuan berulang (F07/D5)',
        decidedAt: now.toISOString(),
      });
      this.pushStatus(req, 'approved', 'system-auto', 'Auto-approve F07');
      return { request: req };
    }

    this.openNominalApprovalTasks(req, actor.user.id, now);
    return { request: req };
  }

  completeTechnicalReview(
    actor: ActorContext,
    requestId: string,
    input: {
      lines: Array<{
        lineNo: number;
        allocatedQty: number;
        buyQty: number;
        unitPriceRp: bigint;
        vendorId?: string;
        targetLocationId?: string;
        changeReason?: string;
      }>;
      reason?: string;
    },
    opts?: { store?: AccessStore; now?: Date },
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.status !== 'technical') {
      return { error: 'Pengajuan tidak sedang menunggu pemeriksaan teknis.' };
    }
    const openTech = [...this.tasks.values()].find(
      (t) => t.requestId === req.id && t.state === 'open' && t.stage === 'technical',
    );
    if (!openTech) {
      return { error: 'Tidak ada tugas pemeriksaan teknis terbuka.' };
    }

    let delegatedFromId: string | undefined;
    if (actor.activeRole !== 'sarpras') {
      const check = opts?.store?.hasPermission(actor, 'goods.technical.review', {
        subjectOwnerId: req.applicantId,
      });
      if (!check?.allowed) {
        return { error: 'Hanya Kabid Sarpras atau delegasinya yang dapat melakukan pemeriksaan teknis.' };
      }
      delegatedFromId = check.viaDelegation?.grantorId;
    }

    for (const upd of input.lines) {
      const line = req.lines.find((l) => l.lineNo === upd.lineNo);
      if (!line) continue;
      if (upd.allocatedQty < 0 || upd.buyQty < 0) {
        return { error: 'Kuantitas alokasi/beli tidak boleh negatif.' };
      }
      if (upd.buyQty > 0 && !upd.targetLocationId?.trim()) {
        return { error: `Target inventori wajib diisi untuk item #${line.lineNo} yang dibeli.` };
      }
      if (upd.buyQty !== Math.max(0, line.requestedQty - upd.allocatedQty) && !upd.changeReason?.trim()) {
        return { error: `Alasan perubahan jumlah beli wajib diisi untuk item #${line.lineNo}.` };
      }
      line.allocatedQty = upd.allocatedQty;
      line.buyQty = upd.buyQty;
      line.unitPriceRp = upd.unitPriceRp;
      line.vendorId = upd.vendorId ?? line.vendorId;
      line.targetLocationId = upd.targetLocationId?.trim() || line.targetLocationId;
      line.changeReason = upd.changeReason;
      line.subtotalRp = BigInt(Math.round(line.buyQty)) * line.unitPriceRp;
    }

    req.totalRp = req.lines.reduce((sum, l) => sum + l.subtotalRp, 0n);
    const now = opts?.now ?? new Date();
    this.closeOpenTasks(req.id, 'technical');

    req.decisions.push({
      id: crypto.randomUUID(),
      requestId: req.id,
      revision: req.revision,
      stage: 'technical',
      result: 'approve',
      mode: 'manual',
      actorId: actor.user.id,
      actorRole: actor.activeRole,
      delegatedFromId,
      reason: input.reason ?? 'Pemeriksaan teknis selesai',
      decidedAt: now.toISOString(),
    });

    if (req.lines.every((l) => l.buyQty === 0)) {
      req.fullStockOnly = true;
      this.pushStatus(req, 'awaiting_receipt', actor.user.id, 'Stok penuh dari gudang (tanpa pembelian)');
      return { request: req };
    }

    this.openNominalApprovalTasks(req, actor.user.id, now);
    return { request: req };
  }

  reviseAndResubmit(
    actor: ActorContext,
    requestId: string,
    newTotalLines: Array<{
      description: string;
      requestedQty: number;
      unitPriceRp: bigint;
      targetLocationId?: string;
      vendorId?: string;
    }>,
    reason: string,
  ) {
    const req = this.requests.get(requestId);
    if (!req) return { error: 'Pengajuan tidak ditemukan.' };
    this.closeOpenTasks(req.id);
    req.revisionHistory.push({
      revision: req.revision,
      totalRp: req.totalRp,
      reason,
      changedAt: new Date().toISOString(),
    });
    req.revision += 1;
    req.lines = newTotalLines.map((l, i) => ({
      lineNo: i + 1,
      description: l.description,
      requestedQty: l.requestedQty,
      allocatedQty: 0,
      buyQty: l.requestedQty,
      unitPriceRp: l.unitPriceRp,
      targetLocationId: l.targetLocationId,
      vendorId: l.vendorId,
      subtotalRp: BigInt(l.requestedQty) * l.unitPriceRp,
    }));
    req.totalRp = req.lines.reduce((sum, l) => sum + l.subtotalRp, 0n);
    this.pushStatus(req, 'revision', actor.user.id, reason);
    return this.submit(actor, requestId);
  }

  escalatePriceIncrease(
    actor: ActorContext,
    requestId: string,
    newTotalRp: bigint,
    reason: string,
    now = new Date(),
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (newTotalRp <= req.totalRp) {
      return { error: 'Nominal baru harus lebih besar dari nominal disetujui sebelumnya.' };
    }
    if (!reason.trim()) {
      return { error: 'Alasan kenaikan harga wajib diisi (D8).' };
    }
    this.closeOpenTasks(req.id);
    req.revisionHistory.push({
      revision: req.revision,
      totalRp: req.totalRp,
      reason: `Kenaikan harga aktual (D8): ${reason}`,
      changedAt: now.toISOString(),
    });
    req.revision += 1;
    req.totalRp = newTotalRp;
    this.openNominalApprovalTasks(req, actor.user.id, now);
    return { request: req };
  }

  decide(
    actor: ActorContext,
    requestId: string,
    result: 'approve' | 'reject' | 'revise',
    reason?: string,
    opts?: { store?: AccessStore; stage?: 'approval' | 'micro_exception' },
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.applicantId === actor.user.id) {
      return { error: 'Tidak dapat memutuskan pengajuan sendiri.' };
    }

    const targetStage = opts?.stage ?? 'approval';
    const openTask = [...this.tasks.values()].find(
      (t) => t.requestId === req.id && t.state === 'open' && t.stage === targetStage,
    );
    if (!openTask) {
      return { error: 'Tidak ada tugas keputusan aktif untuk peran Anda (termasuk CC).' };
    }

    let delegatedFromId: string | undefined;
    if (openTask.assigneeRole !== actor.activeRole) {
      const perm: PermissionCode =
        targetStage === 'micro_exception'
          ? 'receipt.exception.approve'
          : approvalPermissionForRequest(req, openTask.assigneeRole);
      const check = opts?.store?.hasPermission(actor, perm, {
        amountRp: req.totalRp,
        subjectOwnerId: req.applicantId,
      });
      if (!check?.allowed) {
        return { error: 'Tidak ada tugas keputusan aktif untuk peran Anda (termasuk CC).' };
      }
      delegatedFromId = check.viaDelegation?.grantorId;
    }

    if (targetStage === 'micro_exception') {
      this.closeOpenTasks(req.id, 'micro_exception');
      req.decisions.push({
        id: crypto.randomUUID(),
        requestId: req.id,
        revision: req.revision,
        stage: 'micro_exception',
        result,
        mode: 'manual',
        actorId: actor.user.id,
        actorRole: actor.activeRole,
        delegatedFromId,
        reason,
        decidedAt: new Date().toISOString(),
      });
      if (result === 'approve') {
        req.microExceptionApprovedBy = actor.user.id;
      } else {
        this.closeOpenTasks(req.id);
        this.pushStatus(req, result === 'reject' ? 'rejected' : 'revision', actor.user.id, reason);
      }
      return { request: req };
    }

    if (result === 'approve' && req.isMicroEmergency && !req.microExceptionApprovedBy) {
      return {
        error: 'Pengecualian nota mikro darurat wajib disetujui Kepala Sekolah terlebih dahulu (F03).',
      };
    }

    this.closeOpenTasks(req.id);
    req.decisions.push({
      id: crypto.randomUUID(),
      requestId: req.id,
      revision: req.revision,
      stage: 'approval',
      result,
      mode: 'manual',
      actorId: actor.user.id,
      actorRole: actor.activeRole,
      delegatedFromId,
      reason,
      decidedAt: new Date().toISOString(),
    });

    const nextState: RequestStatus =
      result === 'approve' ? 'approved' : result === 'reject' ? 'rejected' : 'revision';
    this.pushStatus(req, nextState, actor.user.id, reason);
    return { request: req };
  }

  submitLpj(
    actor: ActorContext,
    requestId: string,
    attachmentIds: string[],
    opts?: { hasSurplus?: boolean; now?: Date },
  ): { request?: RequestRecord; lateEscalated?: boolean; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.kind !== 'advance') return { error: 'LPJ hanya berlaku untuk pengajuan uang muka.' };
    if (req.applicantId !== actor.user.id) return { error: 'Hanya pengaju yang dapat mengirim LPJ.' };
    if (attachmentIds.length === 0) return { error: 'Nota LPJ wajib dilampirkan (F03).' };

    const now = opts?.now ?? new Date();
    const todayYmd = todayWibYmd(now);
    const lateEscalated = Boolean(req.lpjDueOn && todayYmd > req.lpjDueOn);
    req.lpjSubmittedAt = now.toISOString();
    req.lpjAttachmentIds = [...attachmentIds];
    req.lpjLateEscalated = lateEscalated;
    this.pushStatus(
      req,
      opts?.hasSurplus ? 'awaiting_refund' : 'completed',
      actor.user.id,
      lateEscalated ? 'LPJ dikirim melewati batas H+2 (eskalasi Finance D13)' : 'LPJ diterima lengkap',
    );
    return { request: req, lateEscalated };
  }

  confirmPhysicalAudit(
    actor: ActorContext,
    requestId: string,
    attachmentIds: string[],
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.kind !== 'capex_goods' && req.kind !== 'capex_service') {
      return { error: 'Audit fisik hanya berlaku untuk Belanja Modal (CapEx).' };
    }
    if (attachmentIds.length === 0) {
      return {
        error:
          req.kind === 'capex_service'
            ? 'BAST/laporan progres dan foto hasil pekerjaan wajib diunggah (F04).'
            : 'Surat jalan dan foto fisik material wajib diunggah (F04).',
      };
    }
    req.physicalAuditConfirmedBy = actor.user.id;
    req.physicalAuditConfirmedAt = new Date().toISOString();
    req.physicalAuditAttachmentIds = [...attachmentIds];
    this.pushStatus(req, 'completed', actor.user.id, 'Audit fisik CapEx terkonfirmasi');
    return { request: req };
  }

  confirmFullStockHandover(
    actor: ActorContext,
    requestId: string,
    attachmentIds: string[],
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req || req.deletedAt) return { error: 'Pengajuan tidak ditemukan.' };
    if (!req.fullStockOnly) {
      return { error: 'Konfirmasi serah terima stok penuh hanya untuk pengajuan tanpa pembelian.' };
    }
    if (req.applicantId !== actor.user.id) {
      return { error: 'Hanya pengaju yang dapat mengonfirmasi penerimaan stok penuh.' };
    }
    if (attachmentIds.length === 0) {
      return { error: 'Foto atau berita acara serah terima wajib diunggah (F02).' };
    }
    req.fullStockHandoverConfirmedBy = actor.user.id;
    req.fullStockHandoverAttachmentIds = [...attachmentIds];
    this.pushStatus(req, 'completed', actor.user.id, 'Serah terima stok penuh selesai (D12)');
    return { request: req };
  }

  getOpenTasksForActor(actor: ActorContext, store?: AccessStore) {
    const activeDelegations = store ? store.getActiveDelegationsForGrantee(actor.user.id) : [];
    const actionTasks: Array<{ task: TaskItem; request: RequestRecord; delegatedFromId?: string }> = [];
    const ccTasks: Array<{ task: TaskItem; request: RequestRecord }> = [];

    for (const task of this.tasks.values()) {
      if (task.state !== 'open') continue;
      const request = this.requests.get(task.requestId);
      if (!request || request.deletedAt) continue;

      if (task.stage === 'cc') {
        if (task.assigneeRole === actor.activeRole) {
          ccTasks.push({ task, request });
        }
        continue;
      }

      if (task.assigneeRole === actor.activeRole) {
        actionTasks.push({ task, request });
        continue;
      }

      if (store && activeDelegations.length > 0 && request.applicantId !== actor.user.id) {
        const perm: PermissionCode =
          task.stage === 'technical'
            ? 'goods.technical.review'
            : task.stage === 'micro_exception'
              ? 'receipt.exception.approve'
              : approvalPermissionForRequest(request, task.assigneeRole);
        const check = store.hasPermission(actor, perm, {
          amountRp: request.totalRp,
          subjectOwnerId: request.applicantId,
        });
        if (check.allowed && check.viaDelegation) {
          actionTasks.push({ task, request, delegatedFromId: check.viaDelegation.grantorId });
        }
      }
    }
    return { actionTasks, ccTasks };
  }

  cancelBeforePayment(actor: ActorContext, requestId: string, reason: string) {
    const req = this.requests.get(requestId);
    if (!req) return { error: 'Pengajuan tidak ditemukan.' };
    if (!reason.trim()) return { error: 'Alasan pembatalan wajib diisi (D9).' };
    const blocked: RequestStatus[] = ['paying', 'reconciling', 'completed'];
    if (blocked.includes(req.status)) {
      return { error: 'Pengajuan yang sedang/sudah dibayar tidak dapat dibatalkan langsung.' };
    }
    this.closeOpenTasks(req.id);
    this.pushStatus(req, 'cancelled', actor.user.id, reason);
    return { request: req };
  }
}
