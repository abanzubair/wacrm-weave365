import type { SupabaseClient } from '@supabase/supabase-js';

import {
  BroadcastError,
  deliverBroadcast,
  finalizeBroadcastStatus,
} from '@/lib/whatsapp/broadcast-core';
import { DELIVERY_LOCK_STALE_MS } from '@/lib/whatsapp/broadcast-delivery-lease';
import {
  planBroadcastResume,
  releaseBroadcastDelivery,
} from '@/lib/whatsapp/broadcast-resume';

export const MAX_DUE_BROADCASTS = 20;

export interface DueBroadcastRow {
  id: string;
  account_id: string;
  scheduled_at: string;
}

export interface ScheduledBroadcastOutcome {
  broadcast_id: string;
  status: 'sent' | 'partial' | 'failed' | 'skipped';
  sent?: number;
  remaining?: number;
  unsendable?: number;
  error?: string;
}

export interface ProcessDueBroadcastsResult {
  processed: number;
  failed: number;
  remaining: number;
  results: ScheduledBroadcastOutcome[];
}

export async function loadDueScheduledBroadcasts(
  db: SupabaseClient,
  now: Date = new Date(),
  limit: number = MAX_DUE_BROADCASTS,
): Promise<{ data: DueBroadcastRow[] | null; error: { message: string } | null }> {
  const { data, error } = await db
    .from('broadcasts')
    .select('id, account_id, scheduled_at')
    .eq('status', 'scheduled')
    .not('scheduled_at', 'is', null)
    .lte('scheduled_at', now.toISOString())
    .order('scheduled_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit);

  if (error) {
    return { data: null, error: { message: error.message } };
  }
  return { data: (data ?? []) as DueBroadcastRow[], error: null };
}

/**
 * Atomically transition a due `scheduled` broadcast to `sending` and
 * acquire its delivery lock in one conditional UPDATE.
 *
 * Returns `false` if another cron run already claimed it, a user hit
 * "Send now", canceled it back to `draft`, rescheduled it into the
 * future, or deleted it.
 */
export async function claimScheduledBroadcast(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const nowIso = now.toISOString();
  const staleCutoff = new Date(
    now.getTime() - DELIVERY_LOCK_STALE_MS,
  ).toISOString();

  const { data, error } = await db
    .from('broadcasts')
    .update({
      status: 'sending',
      delivery_locked_at: nowIso,
      delivery_lease_until: null,
      updated_at: nowIso,
    })
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .eq('status', 'scheduled')
    .not('scheduled_at', 'is', null)
    .lte('scheduled_at', nowIso)
    .or(
      `and(or(delivery_locked_at.is.null,delivery_locked_at.lt.${staleCutoff}),or(delivery_lease_until.is.null,delivery_lease_until.lt.${nowIso}))`,
    )
    .select('id');

  if (error) {
    console.error('[broadcast-scheduler] claim failed:', error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

async function markBroadcastFailed(
  db: SupabaseClient,
  broadcastId: string,
): Promise<void> {
  await db
    .from('broadcasts')
    .update({
      status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', broadcastId);
}

/**
 * Claim and deliver every due scheduled broadcast.
 *
 * Reuses `planBroadcastResume(..., 'pending')` and `deliverBroadcast`
 * so scheduled sends share the exact same frozen-param loading,
 * phone-variant retry, and trigger-owned count updates as manual
 * resumes and public-API broadcasts.
 */
export async function processDueBroadcasts(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<ProcessDueBroadcastsResult> {
  const { data: due, error } = await loadDueScheduledBroadcasts(db, now);
  if (error) {
    throw new Error(error.message);
  }
  if (!due || due.length === 0) {
    return { processed: 0, failed: 0, remaining: 0, results: [] };
  }

  let processed = 0;
  let failed = 0;
  let totalRemaining = 0;
  const results: ScheduledBroadcastOutcome[] = [];

  for (const row of due) {
    const claimed = await claimScheduledBroadcast(
      db,
      row.account_id,
      row.id,
      now,
    );
    if (!claimed) {
      results.push({ broadcast_id: row.id, status: 'skipped' });
      continue;
    }

    try {
      const { plan, remaining, unsendable } = await planBroadcastResume(
        db,
        row.account_id,
        row.id,
        'pending',
      );

      await deliverBroadcast(db, plan);
      processed += 1;
      totalRemaining += remaining;
      results.push({
        broadcast_id: row.id,
        status: remaining > 0 ? 'partial' : 'sent',
        sent: plan.planned.length,
        remaining,
        unsendable,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      if (err instanceof BroadcastError && err.code === 'nothing_to_resume') {
        const { count: totalRecipients } = await db
          .from('broadcast_recipients')
          .select('id', { count: 'exact', head: true })
          .eq('broadcast_id', row.id);
        if ((totalRecipients ?? 0) === 0) {
          await markBroadcastFailed(db, row.id);
          failed += 1;
          results.push({
            broadcast_id: row.id,
            status: 'failed',
            error: 'No recipients found for scheduled broadcast',
          });
        } else {
          await finalizeBroadcastStatus(db, row.id);
          processed += 1;
          results.push({
            broadcast_id: row.id,
            status: 'sent',
            sent: 0,
            remaining: 0,
          });
        }
      } else {
        console.error(
          `[broadcast-scheduler] failed broadcast ${row.id}:`,
          message,
        );
        await markBroadcastFailed(db, row.id);
        failed += 1;
        results.push({
          broadcast_id: row.id,
          status: 'failed',
          error: message,
        });
      }
    } finally {
      await releaseBroadcastDelivery(db, row.id);
    }
  }

  return { processed, failed, remaining: totalRemaining, results };
}
