import { describe, expect, it } from 'bun:test';
import { buildRequestRoadmap } from '../src/web/lib/request-roadmap';

describe('buildRequestRoadmap', () => {
  it('builds dynamic goods flow with Kepsek approver for <= 1jt', () => {
    const res = buildRequestRoadmap({
      kind: 'goods',
      status: 'review',
      revision: 1,
      total_rp: 500_000,
      full_stock_only: false,
      status_events: [
        { seq: 1, to_state: 'submitted', reason: null, occurred_at: '2027-01-01T08:00:00Z' },
        { seq: 2, to_state: 'technical', reason: null, occurred_at: '2027-01-01T09:00:00Z' },
        { seq: 3, to_state: 'review', reason: null, occurred_at: '2027-01-01T10:00:00Z' },
      ],
    });

    expect(res.steps.map((s) => s.id)).toEqual([
      'submit',
      'technical',
      'approval',
      'payment',
      'receipt',
      'completed',
    ]);
    expect(res.steps[2].label).toBe('Persetujuan Kepsek');
    expect(res.steps[2].isCurrent).toBe(true);
    expect(res.steps[2].state).toBe('current');
    expect(res.steps[0].state).toBe('done');
    expect(res.steps[1].state).toBe('done');
    expect(res.steps[3].state).toBe('upcoming');
  });

  it('routes to Yayasan when total > 1jt and skips payment when full_stock_only is true', () => {
    const res = buildRequestRoadmap({
      kind: 'goods',
      status: 'awaiting_receipt',
      revision: 1,
      total_rp: 2_500_000,
      full_stock_only: true,
    });

    expect(res.steps.map((s) => s.id)).toEqual([
      'submit',
      'technical',
      'approval',
      'handover',
      'completed',
    ]);
    expect(res.steps[2].label).toBe('Persetujuan Yayasan');
    expect(res.steps[3].isCurrent).toBe(true);
    expect(res.steps[3].label).toBe('Serah Terima Stok');
  });

  it('injects warning branch when status is revision and shows badge after resubmission', () => {
    const activeRev = buildRequestRoadmap({
      kind: 'advance',
      status: 'revision',
      revision: 1,
      total_rp: 750_000,
      status_events: [
        { seq: 1, to_state: 'submitted', reason: null, occurred_at: '2027-01-01T08:00:00Z' },
        { seq: 2, to_state: 'review', reason: null, occurred_at: '2027-01-01T09:00:00Z' },
        { seq: 3, to_state: 'revision', reason: 'Lengkapi rincian', occurred_at: '2027-01-01T10:00:00Z' },
      ],
    });

    const revStep = activeRev.steps.find((s) => s.id === 'revision-branch');
    expect(revStep).toBeDefined();
    expect(revStep?.state).toBe('warning');
    expect(revStep?.isCurrent).toBe(true);

    const resubmitted = buildRequestRoadmap({
      kind: 'advance',
      status: 'review',
      revision: 2,
      total_rp: 750_000,
      status_events: [
        { seq: 1, to_state: 'submitted', reason: null, occurred_at: '2027-01-01T08:00:00Z' },
        { seq: 2, to_state: 'revision', reason: 'Lengkapi rincian', occurred_at: '2027-01-01T10:00:00Z' },
        { seq: 3, to_state: 'review', reason: null, occurred_at: '2027-01-01T11:00:00Z' },
      ],
    });

    expect(resubmitted.steps.find((s) => s.id === 'revision-branch')).toBeUndefined();
    const approvalStep = resubmitted.steps.find((s) => s.id === 'approval');
    expect(approvalStep?.badge).toBe('Revisi ke-1');
    expect(approvalStep?.isCurrent).toBe(true);
  });

  it('marks payment as warning when waiting_budget and shows refund step on advance when applicable', () => {
    const waiting = buildRequestRoadmap({
      kind: 'funding',
      status: 'waiting_budget',
      revision: 1,
      total_rp: 1_500_000,
    });
    const payStep = waiting.steps.find((s) => s.id === 'payment');
    expect(payStep?.state).toBe('warning');
    expect(payStep?.isCurrent).toBe(true);
    expect(payStep?.sublabel).toBe('Menunggu anggaran');

    const advRefund = buildRequestRoadmap({
      kind: 'advance',
      status: 'awaiting_refund',
      revision: 1,
      total_rp: 500_000,
    });
    expect(advRefund.steps.map((s) => s.id)).toEqual([
      'submit',
      'approval',
      'payment',
      'lpj',
      'refund',
      'completed',
    ]);
    expect(advRefund.steps[4].isCurrent).toBe(true);
  });

  it('injects error terminal node for rejected and cancelled requests', () => {
    const rejected = buildRequestRoadmap({
      kind: 'capex_service',
      status: 'rejected',
      revision: 1,
      total_rp: 5_000_000,
      status_events: [
        { seq: 1, to_state: 'submitted', reason: null, occurred_at: '2027-01-01T08:00:00Z' },
        { seq: 2, to_state: 'technical', reason: null, occurred_at: '2027-01-01T09:00:00Z' },
        { seq: 3, to_state: 'review', reason: null, occurred_at: '2027-01-01T10:00:00Z' },
        { seq: 4, to_state: 'rejected', reason: 'Ditunda', occurred_at: '2027-01-01T11:00:00Z' },
      ],
    });

    expect(rejected.isTerminalNegative).toBe(true);
    const term = rejected.steps.find((s) => s.id === 'rejected-terminal');
    expect(term?.state).toBe('error');
    expect(term?.isCurrent).toBe(true);
    expect(term?.label).toBe('Ditolak');
  });
});
