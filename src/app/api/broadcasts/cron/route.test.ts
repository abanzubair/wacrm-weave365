import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  processDueBroadcasts: vi.fn(),
  adminClient: { tag: 'admin' },
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => h.adminClient,
}));

vi.mock('@/lib/whatsapp/broadcast-scheduler', () => ({
  processDueBroadcasts: h.processDueBroadcasts,
}));

import { GET } from './route';

const originalSecret = process.env.AUTOMATION_CRON_SECRET;
const originalCronSecret = process.env.CRON_SECRET;

function call(headers: Record<string, string> = {}) {
  return GET(new Request('http://localhost/api/broadcasts/cron', { headers }));
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTOMATION_CRON_SECRET = 'cron-secret';
  delete process.env.CRON_SECRET;
});

afterEach(() => {
  if (originalSecret === undefined) {
    delete process.env.AUTOMATION_CRON_SECRET;
  } else {
    process.env.AUTOMATION_CRON_SECRET = originalSecret;
  }
  if (originalCronSecret === undefined) {
    delete process.env.CRON_SECRET;
  } else {
    process.env.CRON_SECRET = originalCronSecret;
  }
});

describe('GET /api/broadcasts/cron', () => {
  it('returns 503 when neither secret is configured', async () => {
    delete process.env.AUTOMATION_CRON_SECRET;
    delete process.env.CRON_SECRET;
    const res = await call({ 'x-cron-secret': 'anything' });
    expect(res.status).toBe(503);
    expect(h.processDueBroadcasts).not.toHaveBeenCalled();
  });

  it('returns 401 when the secret header is missing or wrong', async () => {
    expect((await call()).status).toBe(401);
    expect((await call({ 'x-cron-secret': 'wrong-secret' })).status).toBe(401);
    expect(
      (await call({ authorization: 'Bearer wrong-secret' })).status,
    ).toBe(401);
    expect(h.processDueBroadcasts).not.toHaveBeenCalled();
  });

  it('accepts x-cron-secret matching AUTOMATION_CRON_SECRET', async () => {
    const summary = {
      processed: 2,
      failed: 0,
      remaining: 0,
      results: [
        { broadcast_id: 'bc-1', status: 'sent', sent: 10, remaining: 0, unsendable: 0 },
      ],
    };
    h.processDueBroadcasts.mockResolvedValueOnce(summary);

    const res = await call({ 'x-cron-secret': 'cron-secret' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(summary);
    expect(h.processDueBroadcasts).toHaveBeenCalledTimes(1);
    expect(h.processDueBroadcasts.mock.calls[0][0]).toBe(h.adminClient);
  });

  it('accepts Authorization: Bearer matching CRON_SECRET', async () => {
    delete process.env.AUTOMATION_CRON_SECRET;
    process.env.CRON_SECRET = 'vercel-cron-secret';
    const summary = { processed: 0, failed: 0, remaining: 0, results: [] };
    h.processDueBroadcasts.mockResolvedValueOnce(summary);

    expect(
      (await call({ authorization: 'Bearer wrong' })).status,
    ).toBe(401);

    const res = await call({ authorization: 'Bearer vercel-cron-secret' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(summary);
    expect(h.processDueBroadcasts).toHaveBeenCalledTimes(1);
  });

  it('returns 500 when scanning due broadcasts throws', async () => {
    h.processDueBroadcasts.mockRejectedValueOnce(new Error('db down'));
    const res = await call({ 'x-cron-secret': 'cron-secret' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'db down' });
  });
});
