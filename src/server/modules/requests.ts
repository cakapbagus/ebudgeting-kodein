import {
  addWorkdaysMonFri,
  type RequestKind,
  type RequestStatus,
  resolveApproverRoute,
} from '../../shared/domain.js';
import type { AllRoleCode, RoleCode } from '../../shared/permissions.js';
import type { ActorContext } from '../access/store.js';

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
  stage: 'technical' | 'approval' | 'cc';
  assigneeRole: RoleCode;
  state: 'open' | 'closed';
  assignedAt: string;
}

export interface DecisionRecord {
  id: string;
  requestId: string;
  revision: number;
  stage: 'technical' | 'approval';
  result: 'approve' | 'reject' | 'revise';
  mode: 'manual' | 'combined' | 'recurring';
  actorId: string;
  actorRole: AllRoleCode;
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
  urgent: boolean;
  urgencyReason?: string;
  templateId?: string;
  templateApproved?: boolean;
  status: RequestStatus;
  revision: number;
  version: number;
  totalRp: bigint;
  lines: RequestLine[];
  firstSentAt?: string;
  lpjDueOn?: string;
  reimburseDueOn?: string;
  antiSplitFlagged: boolean;
  deletedAt?: string;
  decisions: DecisionRecord[];
  statusEvents: StatusEventRecord[];
}

export class RequestService {
  requests = new Map<string, RequestRecord>();
  tasks = new Map<string, TaskItem>();
  private seqCounter = 0;

  createDraft(
    actor: ActorContext,
    input: {
      kind: RequestKind;
      title: string;
      reason?: string;
      activityId?: string;
      beneficiaryId?: string;
      isPersonalFinance?: boolean;
      urgent?: boolean;
      urgencyReason?: string;
      templateId?: string;
      templateApproved?: boolean;
      activityEndYmd?: string;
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
    const record: RequestRecord = {
      id: crypto.randomUUID(),
      kind: input.kind,
      applicantId: actor.user.id,
      applicantRole: actor.activeRole,
      title: input.title,
      reason: input.reason,
      activityId: input.activityId,
      beneficiaryId: input.beneficiaryId,
      isPersonalFinance: input.isPersonalFinance,
      urgent: Boolean(input.urgent),
      urgencyReason: input.urgencyReason,
      templateId: input.templateId,
      templateApproved: input.templateApproved,
      status: 'draft',
      revision: 1,
      version: 1,
      totalRp,
      lines,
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
    };
    this.requests.set(record.id, record);
    return record;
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

  private closeOpenTasks(requestId: string) {
    for (const task of this.tasks.values()) {
      if (task.requestId === requestId && task.state === 'open') {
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

  submit(
    actor: ActorContext,
    requestId: string,
    opts?: { now?: Date; autoApproveEnabled?: boolean },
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

    const now = opts?.now ?? new Date();
    if (!req.firstSentAt) {
      req.firstSentAt = now.toISOString();
      this.seqCounter += 1;
      const prefix = req.kind === 'budget_increase' ? 'TB' : 'PJ';
      const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      req.number = `${prefix}-${ym}-${String(this.seqCounter).padStart(3, '0')}`;
    }

    req.antiSplitFlagged = this.detectAntiSplitting(req, now);
    this.closeOpenTasks(req.id);

    // D4 (Kabid Sarpras barang operasional) & D19 (Finance CapEx barang)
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
    } else if (req.kind === 'goods') {
      this.pushStatus(req, 'technical', actor.user.id);
      this.tasks.set(crypto.randomUUID(), {
        id: crypto.randomUUID(),
        requestId: req.id,
        revision: req.revision,
        stage: 'technical',
        assigneeRole: 'sarpras',
        state: 'open',
        assignedAt: now.toISOString(),
      });
      return { request: req };
    }

    // D5 / F07 auto-approve check (aktif hanya jika diaktifkan & semua syarat terpenuhi)
    const canAutoApprove =
      Boolean(opts?.autoApproveEnabled) &&
      Boolean(req.templateId) &&
      Boolean(req.templateApproved) &&
      !req.antiSplitFlagged &&
      !req.isPersonalFinance &&
      req.kind !== 'budget_increase' &&
      req.kind !== 'refund';

    if (canAutoApprove) {
      const route = resolveApproverRoute(req.kind, req.totalRp);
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

    const route = resolveApproverRoute(req.kind, req.totalRp);
    this.pushStatus(req, 'review', actor.user.id);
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
    return { request: req };
  }

  reviseAndResubmit(
    actor: ActorContext,
    requestId: string,
    newTotalLines: Array<{ description: string; requestedQty: number; unitPriceRp: bigint }>,
    reason: string,
  ) {
    const req = this.requests.get(requestId);
    if (!req) return { error: 'Pengajuan tidak ditemukan.' };
    this.closeOpenTasks(req.id);
    req.revision += 1;
    req.lines = newTotalLines.map((l, i) => ({
      lineNo: i + 1,
      description: l.description,
      requestedQty: l.requestedQty,
      allocatedQty: 0,
      buyQty: l.requestedQty,
      unitPriceRp: l.unitPriceRp,
      subtotalRp: BigInt(l.requestedQty) * l.unitPriceRp,
    }));
    req.totalRp = req.lines.reduce((sum, l) => sum + l.subtotalRp, 0n);
    this.pushStatus(req, 'revision', actor.user.id, reason);
    return this.submit(actor, requestId);
  }

  decide(
    actor: ActorContext,
    requestId: string,
    result: 'approve' | 'reject' | 'revise',
    reason?: string,
  ): { request?: RequestRecord; error?: string } {
    const req = this.requests.get(requestId);
    if (!req) return { error: 'Pengajuan tidak ditemukan.' };
    if (req.applicantId === actor.user.id) {
      return { error: 'Tidak dapat memutuskan pengajuan sendiri.' };
    }
    const openTask = [...this.tasks.values()].find(
      (t) =>
        t.requestId === req.id &&
        t.state === 'open' &&
        t.stage === 'approval' &&
        t.assigneeRole === actor.activeRole,
    );
    if (!openTask) {
      return { error: 'Tidak ada tugas keputusan aktif untuk peran Anda (termasuk CC).' };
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
      reason,
      decidedAt: new Date().toISOString(),
    });

    const nextState: RequestStatus =
      result === 'approve' ? 'approved' : result === 'reject' ? 'rejected' : 'revision';
    this.pushStatus(req, nextState, actor.user.id, reason);
    return { request: req };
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
