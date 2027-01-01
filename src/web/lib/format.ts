export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export const REQUEST_KIND_LABELS: Record<string, string> = {
  goods: 'Pengadaan Barang',
  advance: 'Uang Muka Kegiatan',
  reimbursement: 'Reimbursement',
  capex_goods: 'CapEx Barang',
  capex_service: 'CapEx Jasa',
  budget_increase: 'Tambahan Pagu',
  internal_transfer: 'Transfer Internal',
};

export const REQUEST_STATUS_LABELS: Record<string, string> = {
  draft: 'Draf',
  submitted: 'Terkirim',
  technical_review: 'Tinjauan Teknis',
  pending_approval: 'Menunggu Persetujuan',
  needs_revision: 'Perlu Revisi',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
  completed: 'Selesai',
};

export const PAYMENT_STATE_LABELS: Record<string, string> = {
  pending: 'Menunggu',
  waiting_budget: 'Menunggu Anggaran',
  waiting_cash: 'Menunggu Kas',
  ready: 'Siap Bayar',
  processing: 'Diproses',
  uncertain: 'Perlu Rekonsiliasi',
  paid: 'Dibayar',
  cancelled: 'Dibatalkan',
};

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string } & T;
  if (!res.ok) {
    throw new Error(data.message ?? `Permintaan gagal (HTTP ${res.status})`);
  }
  return data;
}
