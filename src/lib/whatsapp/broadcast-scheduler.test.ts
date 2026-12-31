import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { BroadcastError, type BroadcastPlan } from './broadcast-core';
import {
  claimScheduledBroadcast,
  loadDueScheduledBroadcasts,
  processDueBroadcasts,
} from './broadcast-scheduler';

const mocks = vi.hoisted(() => ({
  deliverBroadcast: vi.fn(),
  finalizeBroadcastStatus: vi.fn(),
  planBroadcastResume: vi.fn(),
  releaseBroadcastDelivery: vi.fn(),
}));

vi.mock('./broadcast-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./broadcast-core')>();
  return {
    ...actual,
    deliverBroadcast: mocks.deliverBroadcast,
    finalizeBroadcastStatus: mocks.finalizeBroadcastStatus,
  };
});

vi.mock('./broadcast-resume', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./broadcast-resume')>();
  return {
    ...actual,
    planBroadcastResume: mocks.planBroadcastResume,
    releaseBroadcastDelivery: mocks.releaseBroadcastDelivery,
  };
});

interface RecordedOp {
  table: string;
  op: 'select' | 'update';
  patch?: Record<string, unknown>;
  filters: Record<string, unknown>;
  notNull: string[];
  lte: Record<string, unknown>;
  or?: string;
}

function makeDb(handlers: {
  dueRows?: unknown[];
  dueError?: { message: string } | null;
  claimMatched?: Record<string, boolean>;
  recipientCount?: Record<string, number>;
}): { db: SupabaseClient; ops: RecordedOp[] } {
  const ops: RecordedOp[] = [];
  const db = {
    from(table: string) {
      const rec: RecordedOp = {
        table,
        op: 'select',
        filters: {},
        notNull: [],
        lte: {},
      };
      let isHeadCount = false;
      const b: Record<string, unknown> = {
        select: (_cols?: string, opts?: { head?: boolean }) => {
          if (opts?.head) isHeadCount = true;
          if (rec.op === 'update') {
            const matched =
              handlers.claimMatched?.[String(rec.filters.id)] ?? true;
            return Promise.resolve({
              data: matched ? [{ id: rec.filters.id }] : [],
              error: null,
            });
          }
          return b;
        },
        update: (patch: Record<string, unknown>) => {
          rec.op = 'update';
          rec.patch = patch;
          ops.push(rec);
          return b;
        },
        eq: (col: string, val: unknown) => {
          rec.filters[col] = val;
          return b;
        },
        not: (col: string, _op: string, val: unknown) => {
          if (val === null) rec.notNull.push(col);
          return b;
        },
        lte: (col: string, val: unknown) => {
          rec.lte[col] = val;
          return b;
        },
        order: () => b,
        limit: async () => {
          ops.push(rec);
          return {
            data: handlers.dueRows ?? [],
            error: handlers.dueError ?? null,
          };
        },
        or: (expr: string) => {
          rec.or = expr;
          return b;
        },
        then: (resolve: (value: unknown) => unknown) => {
          if (isHeadCount) {
            const count =
              handlers.recipientCount?.[String(rec.filters.broadcast_id)] ?? 0;
            return Promise.resolve({ count, error: null }).then(resolve);
          }
          if (rec.op !== 'update') ops.push(rec);
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;

  return { db, ops };
}

function makePlan(broadcastId: string, count = 2): BroadcastPlan {
  return {
    broadcastId,
    accountId: 'acct-1',
    templateName: 'community',
    templateLanguage: 'en',
    phoneNumberId: 'pn-1',
    accessToken: 'tok',
    templateRow: null,
    planned: Array.from({ length: count }, (_, i) => ({
      recipientRowId: `rec-${i}`,
      phone: `91987654321${i}`,
      params: ['Alice'],
    })),
    rejected: 0,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('loadDueScheduledBroadcasts', () => {
  it('filters strictly for scheduled rows due at or before now', async () => {
    const now = new Date('2026-12-31T18:00:00.000Z');
    const { db, ops } = makeDb({
      dueRows: [
        { id: 'bc-1', account_id: 'acct-1', scheduled_at: '2026-12-31T17:59:00.000Z' },
      ],
    });

    const result = await loadDueScheduledBroadcasts(db, now);
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      table: 'broadcasts',
      op: 'select',
      filters: { status: 'scheduled' },
      notNull: ['scheduled_at'],
      lte: { scheduled_at: now.toISOString() },
    });
  });
});

describe('claimScheduledBroadcast', () => {
  it('atomically transitions scheduled -> sending and locks delivery', async () => {
    const now = new Date('2026-12-31T18:00:00.000Z');
    const { db, ops } = makeDb({ claimMatched: { 'bc-1': true } });

    const claimed = await claimScheduledBroadcast(db, 'acct-1', 'bc-1', now);
    expect(claimed).toBe(true);
    expect(ops[0]).toMatchObject({
      table: 'broadcasts',
      op: 'update',
      patch: {
        status: 'sending',
        delivery_locked_at: now.toISOString(),
        delivery_lease_until: null,
        updated_at: now.toISOString(),
      },
      filters: {
        id: 'bc-1',
        account_id: 'acct-1',
        status: 'scheduled',
      },
      notNull: ['scheduled_at'],
      lte: { scheduled_at: now.toISOString() },
    });
    expect(ops[0].or).toContain('delivery_locked_at.is.null');
    expect(ops[0].or).toContain('delivery_lease_until.is.null');
  });

  it('returns false when the conditional update matches no rows', async () => {
    const { db } = makeDb({ claimMatched: { 'bc-1': false } });
    expect(
      await claimScheduledBroadcast(db, 'acct-1', 'bc-1', new Date()),
    ).toBe(false);
  });
});

describe('processDueBroadcasts', () => {
  it('delivers claimed broadcasts and releases the lock', async () => {
    const plan = makePlan('bc-1', 3);
    mocks.planBroadcastResume.mockResolvedValueOnce({
      plan,
      remaining: 0,
      unsendable: 1,
    });
    mocks.deliverBroadcast.mockResolvedValueOnce(undefined);
    mocks.releaseBroadcastDelivery.mockResolvedValueOnce(undefined);

    const { db } = makeDb({
      dueRows: [
        { id: 'bc-1', account_id: 'acct-1', scheduled_at: '2026-12-31T17:59:00.000Z' },
      ],
      claimMatched: { 'bc-1': true },
    });

    const summary = await processDueBroadcasts(db, new Date('2026-12-31T18:00:00.000Z'));
    expect(summary).toEqual({
      processed: 1,
      failed: 0,
      remaining: 0,
      results: [
        {
          broadcast_id: 'bc-1',
          status: 'sent',
          sent: 3,
          remaining: 0,
          unsendable: 1,
        },
      ],
    });
    expect(mocks.planBroadcastResume).toHaveBeenCalledWith(db, 'acct-1', 'bc-1', 'pending');
    expect(mocks.deliverBroadcast).toHaveBeenCalledWith(db, plan);
    expect(mocks.releaseBroadcastDelivery).toHaveBeenCalledWith(db, 'bc-1');
  });

  it('skips broadcasts already claimed, canceled, or rescheduled', async () => {
    const { db } = makeDb({
      dueRows: [
        { id: 'bc-1', account_id: 'acct-1', scheduled_at: '2026-12-31T17:59:00.000Z' },
      ],
      claimMatched: { 'bc-1': false },
    });

    const summary = await processDueBroadcasts(db, new Date('2026-12-31T18:00:00.000Z'));
    expect(summary).toEqual({
      processed: 0,
      failed: 0,
      remaining: 0,
      results: [{ broadcast_id: 'bc-1', status: 'skipped' }],
    });
    expect(mocks.planBroadcastResume).not.toHaveBeenCalled();
    expect(mocks.deliverBroadcast).not.toHaveBeenCalled();
  });

  it('marks broadcast failed and releases lock when planning fails', async () => {
    mocks.planBroadcastResume.mockRejectedValueOnce(
      new BroadcastError('whatsapp_not_configured', 'Not configured', 400),
    );
    mocks.releaseBroadcastDelivery.mockResolvedValueOnce(undefined);

    const { db, ops } = makeDb({
      dueRows: [
        { id: 'bc-err', account_id: 'acct-1', scheduled_at: '2026-12-31T17:59:00.000Z' },
      ],
      claimMatched: { 'bc-err': true },
    });

    const summary = await processDueBroadcasts(db, new Date('2026-12-31T18:00:00.000Z'));
    expect(summary).toEqual({
      processed: 0,
      failed: 1,
      remaining: 0,
      results: [
        {
          broadcast_id: 'bc-err',
          status: 'failed',
          error: 'Not configured',
        },
      ],
    });
    const failedUpdate = ops.find(
      (op) => op.op === 'update' && op.patch?.status === 'failed',
    );
    expect(failedUpdate?.filters).toEqual({ id: 'bc-err' });
    expect(mocks.releaseBroadcastDelivery).toHaveBeenCalledWith(db, 'bc-err');
  });

  it('marks broadcast failed when it has zero recipients', async () => {
    mocks.planBroadcastResume.mockRejectedValueOnce(
      new BroadcastError('nothing_to_resume', 'No recipients left', 400),
    );
    mocks.releaseBroadcastDelivery.mockResolvedValueOnce(undefined);

    const { db, ops } = makeDb({
      dueRows: [
        { id: 'bc-empty', account_id: 'acct-1', scheduled_at: '2026-12-31T17:59:00.000Z' },
      ],
      claimMatched: { 'bc-empty': true },
      recipientCount: { 'bc-empty': 0 },
    });

    const summary = await processDueBroadcasts(db, new Date('2026-12-31T18:00:00.000Z'));
    expect(summary.failed).toBe(1);
    expect(summary.results[0].status).toBe('failed');
    expect(
      ops.some((op) => op.op === 'update' && op.patch?.status === 'failed'),
    ).toBe(true);
    expect(mocks.finalizeBroadcastStatus).not.toHaveBeenCalled();
    expect(mocks.releaseBroadcastDelivery).toHaveBeenCalledWith(db, 'bc-empty');
  });

  it('reports partial status when remaining recipients exceed one pass', async () => {
    mocks.planBroadcastResume.mockResolvedValueOnce({
      plan: makePlan('bc-big', 2),
      remaining: 250,
      unsendable: 0,
    });
    mocks.deliverBroadcast.mockResolvedValueOnce(undefined);
    mocks.releaseBroadcastDelivery.mockResolvedValueOnce(undefined);

    const { db } = makeDb({
      dueRows: [
        { id: 'bc-big', account_id: 'acct-1', scheduled_at: '2026-12-31T17:59:00.000Z' },
      ],
      claimMatched: { 'bc-big': true },
    });

    const summary = await processDueBroadcasts(db, new Date('2026-12-31T18:00:00.000Z'));
    expect(summary).toEqual({
      processed: 1,
      failed: 0,
      remaining: 250,
      results: [
        {
          broadcast_id: 'bc-big',
          status: 'partial',
          sent: 2,
          remaining: 250,
          unsendable: 0,
        },
      ],
    });
  });
});
