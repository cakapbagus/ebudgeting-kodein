import {
  type RequestKind,
  type RequestStatus,
  resolveApproverRoute,
} from '@shared/domain';

export type RoadmapStepState = 'done' | 'current' | 'upcoming' | 'warning' | 'error';

export interface RoadmapStep {
  id: string;
  label: string;
  roleLabel: string;
  state: RoadmapStepState;
  isCurrent: boolean;
  sublabel?: string;
  badge?: string;
  completedAt?: string;
  isBranch?: boolean;
}

export interface RoadmapInput {
  kind: string;
  status: string;
  revision: number;
  total_rp: number;
  full_stock_only?: boolean;
  status_events?: Array<{
    seq: number;
    to_state: string;
    reason: string | null;
    occurred_at: string;
  }>;
  decisions?: Array<{
    stage: string;
    result: string;
    actor_role: string;
    decided_at: string;
  }>;
}

export interface RoadmapResult {
  steps: RoadmapStep[];
  currentStepIndex: number;
  revisionCount: number;
  isTerminalNegative: boolean;
}

interface StageTemplate {
  id: string;
  label: string;
  roleLabel: string;
  statuses: RequestStatus[];
}

const SUB_STATUS_LABELS: Partial<Record<RequestStatus, string>> = {
  draft: 'Draf belum dikirim',
  submitted: 'Terkirim',
  technical: 'Menunggu cek teknis',
  review: 'Menunggu persetujuan',
  revision: 'Perlu revisi pengaju',
  approved: 'Disetujui',
  waiting_budget: 'Menunggu anggaran',
  waiting_cash: 'Menunggu kas',
  ready: 'Siap bayar',
  paying: 'Sedang dibayar',
  reconciling: 'Perlu rekonsiliasi',
  awaiting_receipt: 'Menunggu penerimaan',
  partial: 'Diterima sebagian',
  awaiting_report: 'Menunggu nota LPJ',
  awaiting_refund: 'Menunggu pengembalian sisa',
  syncing: 'Sinkronisasi',
  completed: 'Selesai',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
};

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function getApproverRoleLabel(kind: string, totalRp: number): string {
  const safeKind = kind as RequestKind;
  const amount = BigInt(Math.max(0, Math.round(totalRp || 0)));
  const route = resolveApproverRoute(safeKind, amount);
  return route.approverRole === 'yayasan' ? 'Yayasan' : 'Kepsek';
}

function buildTemplates(input: RoadmapInput): StageTemplate[] {
  const approver = getApproverRoleLabel(input.kind, input.total_rp);
  const events = input.status_events ?? [];
  const hasRefundStage =
    input.status === 'awaiting_refund' ||
    events.some((e) => e.to_state === 'awaiting_refund');

  switch (input.kind) {
    case 'goods': {
      if (input.full_stock_only) {
        return [
          { id: 'submit', label: 'Pengajuan', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
          { id: 'technical', label: 'Cek Teknis & Stok', roleLabel: 'Sarpras', statuses: ['technical'] },
          {
            id: 'approval',
            label: `Persetujuan ${approver}`,
            roleLabel: approver,
            statuses: ['review', 'approved'],
          },
          {
            id: 'handover',
            label: 'Serah Terima Stok',
            roleLabel: 'Sarpras / Pengaju',
            statuses: ['awaiting_receipt', 'partial'],
          },
          { id: 'completed', label: 'Selesai', roleLabel: 'Sistem', statuses: ['completed'] },
        ];
      }
      return [
        { id: 'submit', label: 'Pengajuan', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
        { id: 'technical', label: 'Cek Teknis & Stok', roleLabel: 'Sarpras', statuses: ['technical'] },
        {
          id: 'approval',
          label: `Persetujuan ${approver}`,
          roleLabel: approver,
          statuses: ['review'],
        },
        {
          id: 'payment',
          label: 'Pembayaran',
          roleLabel: 'Keuangan',
          statuses: ['approved', 'waiting_budget', 'waiting_cash', 'ready', 'paying', 'reconciling'],
        },
        {
          id: 'receipt',
          label: 'Penerimaan Barang',
          roleLabel: 'Sarpras / Pengaju',
          statuses: ['awaiting_receipt', 'partial'],
        },
        { id: 'completed', label: 'Selesai', roleLabel: 'Sistem', statuses: ['completed'] },
      ];
    }

    case 'advance': {
      const stages: StageTemplate[] = [
        { id: 'submit', label: 'Pengajuan', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
        {
          id: 'approval',
          label: `Persetujuan ${approver}`,
          roleLabel: approver,
          statuses: ['review'],
        },
        {
          id: 'payment',
          label: 'Pencairan Dana',
          roleLabel: 'Keuangan',
          statuses: ['approved', 'waiting_budget', 'waiting_cash', 'ready', 'paying', 'reconciling'],
        },
        {
          id: 'lpj',
          label: 'Laporan LPJ',
          roleLabel: 'Pengaju',
          statuses: ['awaiting_report'],
        },
      ];
      if (hasRefundStage) {
        stages.push({
          id: 'refund',
          label: 'Pengembalian Sisa',
          roleLabel: 'Pengaju / Keuangan',
          statuses: ['awaiting_refund'],
        });
      }
      stages.push({ id: 'completed', label: 'Selesai', roleLabel: 'Sistem', statuses: ['completed'] });
      return stages;
    }

    case 'capex_goods':
    case 'capex_service':
      return [
        { id: 'submit', label: 'Pengajuan CapEx', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
        {
          id: 'technical',
          label: 'Cek Teknis',
          roleLabel: 'Sarpras / PJ Proyek',
          statuses: ['technical'],
        },
        { id: 'approval', label: 'Persetujuan Yayasan', roleLabel: 'Yayasan', statuses: ['review'] },
        {
          id: 'payment',
          label: 'Pembayaran',
          roleLabel: 'Keuangan',
          statuses: ['approved', 'waiting_budget', 'waiting_cash', 'ready', 'paying', 'reconciling'],
        },
        {
          id: 'audit',
          label: 'Audit Fisik',
          roleLabel: 'PJ Proyek / Sarpras',
          statuses: ['awaiting_receipt', 'partial'],
        },
        { id: 'completed', label: 'Selesai', roleLabel: 'Sistem', statuses: ['completed'] },
      ];

    case 'budget_increase':
      return [
        { id: 'submit', label: 'Pengajuan Pagu', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
        {
          id: 'approval',
          label: 'Persetujuan Yayasan',
          roleLabel: 'Yayasan',
          statuses: ['review', 'approved'],
        },
        { id: 'completed', label: 'Pagu Diperbarui', roleLabel: 'Sistem', statuses: ['completed'] },
      ];

    case 'refund':
      return [
        { id: 'submit', label: 'Pengajuan Refund', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
        {
          id: 'approval',
          label: 'Verifikasi Keuangan',
          roleLabel: 'Keuangan',
          statuses: ['review', 'approved', 'awaiting_refund'],
        },
        { id: 'completed', label: 'Selesai', roleLabel: 'Sistem', statuses: ['completed'] },
      ];

    case 'funding':
    case 'reimbursement':
    case 'internal_transfer':
    default:
      return [
        { id: 'submit', label: 'Pengajuan', roleLabel: 'Pengaju', statuses: ['draft', 'submitted'] },
        {
          id: 'approval',
          label: `Persetujuan ${approver}`,
          roleLabel: approver,
          statuses: ['review'],
        },
        {
          id: 'payment',
          label: 'Pembayaran',
          roleLabel: 'Keuangan',
          statuses: ['approved', 'waiting_budget', 'waiting_cash', 'ready', 'paying', 'reconciling'],
        },
        { id: 'completed', label: 'Selesai', roleLabel: 'Sistem', statuses: ['completed'] },
      ];
  }
}

export function buildRequestRoadmap(input: RoadmapInput): RoadmapResult {
  const templates = buildTemplates(input);
  const events = [...(input.status_events ?? [])].sort((a, b) => a.seq - b.seq);
  const status = input.status as RequestStatus;

  const isNegativeTerminal = status === 'rejected' || status === 'cancelled';
  const isRevisionActive = status === 'revision';
  const isWarningStatus =
    status === 'waiting_budget' ||
    status === 'waiting_cash' ||
    status === 'reconciling' ||
    status === 'partial';

  const revisionEventCount = events.filter((e) => e.to_state === 'revision').length;
  const revisionCount = Math.max(input.revision > 1 ? input.revision - 1 : 0, revisionEventCount);

  // Map each status to its latest event timestamp
  const eventTimeByState = new Map<string, string>();
  for (const ev of events) {
    eventTimeByState.set(ev.to_state, ev.occurred_at);
  }

  // Find which template index the request is currently in (or last reached before branch/terminal)
  let matchedIndex = templates.findIndex((t) => t.statuses.includes(status));

  if (matchedIndex === -1) {
    // For revision / rejected / cancelled, find the highest template stage reached in status_events
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const evState = events[i].to_state as RequestStatus;
      const idx = templates.findIndex((t) => t.statuses.includes(evState));
      if (idx !== -1) {
        matchedIndex = idx;
        break;
      }
    }
    if (matchedIndex === -1) matchedIndex = 0;
  }

  const steps: RoadmapStep[] = [];

  for (let i = 0; i < templates.length; i += 1) {
    const tpl = templates[i];
    // Find timestamp if any status of this stage was recorded
    let stageTimestamp: string | undefined;
    for (const st of tpl.statuses) {
      const ts = eventTimeByState.get(st);
      if (ts) stageTimestamp = ts;
    }

    let state: RoadmapStepState = 'upcoming';
    let isCurrent = false;
    let sublabel: string | undefined;
    let badge: string | undefined;

    if (isNegativeTerminal) {
      state = i <= matchedIndex ? 'done' : 'upcoming';
    } else if (isRevisionActive) {
      state = i < matchedIndex ? 'done' : 'upcoming';
    } else if (status === 'completed') {
      state = 'done';
      isCurrent = i === templates.length - 1;
    } else if (i < matchedIndex) {
      state = 'done';
    } else if (i === matchedIndex) {
      state = isWarningStatus ? 'warning' : 'current';
      isCurrent = true;
      sublabel = SUB_STATUS_LABELS[status];
    } else {
      state = 'upcoming';
    }

    if (tpl.id === 'approval' && revisionCount > 0 && !isRevisionActive) {
      badge = `Revisi ke-${revisionCount}`;
    }

    steps.push({
      id: tpl.id,
      label: tpl.label,
      roleLabel: tpl.roleLabel,
      state,
      isCurrent,
      sublabel,
      badge,
      completedAt:
        state === 'done' && stageTimestamp ? formatShortDate(stageTimestamp) : undefined,
    });

    // Inject active revision node right before the stage where it was sent back (or after previous stage)
    if (isRevisionActive && i === matchedIndex) {
      const revTs = eventTimeByState.get('revision');
      steps.splice(steps.length - 1, 0, {
        id: 'revision-branch',
        label: 'Perlu Revisi',
        roleLabel: 'Pengaju',
        state: 'warning',
        isCurrent: true,
        sublabel: 'Perbaiki & kirim ulang',
        badge: revisionCount > 0 ? `Revisi #${revisionCount}` : undefined,
        completedAt: revTs ? formatShortDate(revTs) : undefined,
        isBranch: true,
      });
    }

    // Inject terminal negative node right after the last reached stage
    if (isNegativeTerminal && i === matchedIndex) {
      const termTs = eventTimeByState.get(status);
      steps.push({
        id: `${status}-terminal`,
        label: status === 'rejected' ? 'Ditolak' : 'Dibatalkan',
        roleLabel: status === 'rejected' ? 'Penyetuju' : 'Pengaju / Sistem',
        state: 'error',
        isCurrent: true,
        sublabel: SUB_STATUS_LABELS[status],
        completedAt: termTs ? formatShortDate(termTs) : undefined,
        isBranch: true,
      });
    }
  }

  const currentStepIndex = Math.max(
    0,
    steps.findIndex((s) => s.isCurrent),
  );

  return {
    steps,
    currentStepIndex,
    revisionCount,
    isTerminalNegative: isNegativeTerminal,
  };
}
