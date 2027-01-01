import type { PermissionCode, RoleCode } from './permissions';

export const REQUEST_KINDS = [
  'goods',
  'funding',
  'advance',
  'reimbursement',
  'internal_transfer',
  'capex_goods',
  'capex_service',
  'refund',
  'budget_increase',
] as const;

export type RequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_KIND_CREATE_PERMISSION: Record<RequestKind, PermissionCode> = {
  goods: 'request.goods.create',
  funding: 'request.funds.create',
  advance: 'request.funds.create',
  reimbursement: 'request.funds.create',
  internal_transfer: 'request.funds.create',
  capex_goods: 'request.capex.create',
  capex_service: 'request.capex.create',
  refund: 'refund.submit',
  budget_increase: 'budget.increase.request',
};

/**
 * T8: Kalender bisnis Asia/Jakarta (WIB = UTC+7).
 */
export function todayWibYmd(now: Date = new Date()): string {
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  return new Date(wibMs).toISOString().slice(0, 10);
}

export function currentWibMonthStart(now: Date = new Date()): string {
  return `${todayWibYmd(now).slice(0, 7)}-01`;
}

export function previousMonthStart(monthStart: string): string {
  const [y, m] = monthStart.split('-').map(Number);
  if (!y || !m) return monthStart;
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export const REQUEST_STATUSES = [
  'draft',
  'submitted',
  'technical',
  'review',
  'revision',
  'approved',
  'waiting_budget',
  'waiting_cash',
  'ready',
  'paying',
  'reconciling',
  'awaiting_receipt',
  'partial',
  'awaiting_report',
  'awaiting_refund',
  'syncing',
  'completed',
  'rejected',
  'cancelled',
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const DEFAULT_SCHOOL_APPROVAL_THRESHOLD_RP = 1_000_000n;
export const SCHOOL_APPROVAL_THRESHOLD_RP = DEFAULT_SCHOOL_APPROVAL_THRESHOLD_RP;

export function getSchoolApprovalThresholdRp(
  envValue: string | undefined = typeof process !== 'undefined'
    ? process.env.SCHOOL_APPROVAL_THRESHOLD_RP
    : undefined,
): bigint {
  const trimmed = envValue?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return DEFAULT_SCHOOL_APPROVAL_THRESHOLD_RP;
  }
  const parsed = BigInt(trimmed);
  return parsed > 0n ? parsed : DEFAULT_SCHOOL_APPROVAL_THRESHOLD_RP;
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB (T9)
export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

/**
 * D3: Hitung jatuh tempo mulai hari setelah H, hanya Senin–Jumat.
 * Sabtu dan Minggu dilewati.
 */
export function addWorkdaysMonFri(baseDateYmd: string, workdays: number): string {
  const [y, m, d] = baseDateYmd.split('-').map(Number);
  if (!y || !m || !d) {
    throw new Error(`Tanggal tidak valid: ${baseDateYmd}`);
  }
  const cursor = new Date(Date.UTC(y, m - 1, d));
  let added = 0;
  while (added < workdays) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      added += 1;
    }
  }
  return cursor.toISOString().slice(0, 10);
}

export function resolveApproverRoute(
  kind: RequestKind,
  finalAmountRp: bigint,
  thresholdRp: bigint = getSchoolApprovalThresholdRp(),
): { approverRole: RoleCode; ccRoles: RoleCode[] } {
  if (kind === 'capex_goods' || kind === 'capex_service') {
    return { approverRole: 'yayasan', ccRoles: ['kepsek'] };
  }
  if (kind === 'budget_increase') {
    return { approverRole: 'yayasan', ccRoles: [] };
  }
  if (finalAmountRp <= thresholdRp) {
    return { approverRole: 'kepsek', ccRoles: [] };
  }
  return { approverRole: 'yayasan', ccRoles: ['kepsek'] };
}

export function validateAttachmentMeta(input: { mime: string; sizeBytes: number }): {
  valid: boolean;
  reason?: string;
} {
  if (input.sizeBytes <= 0 || input.sizeBytes > MAX_ATTACHMENT_BYTES) {
    return { valid: false, reason: 'Ukuran berkas melebihi batas maksimal 10 MB.' };
  }
  if (!ALLOWED_ATTACHMENT_MIMES.has(input.mime.toLowerCase())) {
    return { valid: false, reason: 'Format berkas harus PDF, JPG/JPEG, PNG, atau WebP.' };
  }
  return { valid: true };
}
