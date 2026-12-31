import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { supabaseAdmin } from '@/lib/flows/admin-client';
import { processDueBroadcasts } from '@/lib/whatsapp/broadcast-scheduler';

// Match the resume endpoint's fan-out budget for large campaigns.
export const maxDuration = 300;

function matchesSecret(supplied: string, expected: string): boolean {
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  return (
    suppliedBuf.length === expectedBuf.length &&
    timingSafeEqual(suppliedBuf, expectedBuf)
  );
}

/**
 * Drain due scheduled `broadcasts` rows (`status = 'scheduled'` and
 * `scheduled_at <= now()`).
 *
 * Accepts either:
 *   - `x-cron-secret: <AUTOMATION_CRON_SECRET>` (external pingers, matching
 *     `/api/automations/cron` and `/api/flows/cron`), or
 *   - `authorization: Bearer <CRON_SECRET>` (Vercel Schedules `path` target).
 */
export async function GET(request: Request) {
  const expectedCronHeader = process.env.AUTOMATION_CRON_SECRET;
  const expectedBearer = process.env.CRON_SECRET;
  if (!expectedCronHeader && !expectedBearer) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  }

  const suppliedCronHeader = request.headers.get('x-cron-secret') ?? '';
  const suppliedAuth = request.headers.get('authorization') ?? '';

  const authorizedByHeader = Boolean(
    expectedCronHeader && matchesSecret(suppliedCronHeader, expectedCronHeader),
  );
  const authorizedByBearer = Boolean(
    expectedBearer && matchesSecret(suppliedAuth, `Bearer ${expectedBearer}`),
  );

  if (!authorizedByHeader && !authorizedByBearer) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await processDueBroadcasts(supabaseAdmin(), new Date());
    return NextResponse.json(summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[broadcasts-cron] scan failed:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
