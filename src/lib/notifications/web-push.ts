import { sendNotification, setVapidDetails } from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface WebPushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  icon?: string;
  badge?: string;
}

interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

let vapidConfigured = false;

function ensureVapid(): boolean {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() || "mailto:support@weave365.com";
  if (!publicKey || !privateKey) return false;
  if (!vapidConfigured) {
    setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
  }
  return true;
}

export function isWebPushConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() &&
      process.env.VAPID_PRIVATE_KEY?.trim(),
  );
}

export interface PushSendResult {
  sent: number;
  failed: number;
  removed: number;
}

async function deliverToRows(
  db: SupabaseClient,
  rows: SubscriptionRow[],
  payload: WebPushPayload,
): Promise<PushSendResult> {
  if (!rows.length || !ensureVapid()) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  const serialized = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag: payload.tag,
    icon: payload.icon ?? "/icons/icon-192.png",
    badge: payload.badge ?? "/icons/badge-96.png",
  });

  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];

  await Promise.allSettled(
    rows.map(async (row) => {
      try {
        await sendNotification(
          {
            endpoint: row.endpoint,
            keys: { p256dh: row.p256dh, auth: row.auth },
          },
          serialized,
          { TTL: 86_400, urgency: "high" },
        );
        sent += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(row.id);
        } else {
          failed += 1;
          console.error("[web-push] send failed:", statusCode || err);
        }
      }
    }),
  );

  if (expiredIds.length > 0) {
    const { error } = await db
      .from("push_subscriptions")
      .delete()
      .in("id", expiredIds);
    if (error) {
      console.error("[web-push] failed to prune expired subscriptions:", error.message);
    }
  }

  return { sent, failed, removed: expiredIds.length };
}

/**
 * Send a Web Push alert to every subscribed device belonging to an account.
 * Never throws so inbound webhook processing is never disrupted.
 */
export async function sendPushToAccount(
  db: SupabaseClient,
  accountId: string,
  payload: WebPushPayload,
): Promise<PushSendResult> {
  if (!ensureVapid()) return { sent: 0, failed: 0, removed: 0 };
  try {
    const { data, error } = await db
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("account_id", accountId);
    if (error) {
      console.error("[web-push] failed to load account subscriptions:", error.message);
      return { sent: 0, failed: 0, removed: 0 };
    }
    return await deliverToRows(db, (data ?? []) as SubscriptionRow[], payload);
  } catch (err) {
    console.error("[web-push] unexpected error:", err);
    return { sent: 0, failed: 0, removed: 0 };
  }
}

/**
 * Send a Web Push alert only to one user's subscribed devices (used by the
 * Settings → Send test notification button).
 */
export async function sendPushToUser(
  db: SupabaseClient,
  userId: string,
  payload: WebPushPayload,
): Promise<PushSendResult> {
  if (!ensureVapid()) return { sent: 0, failed: 0, removed: 0 };
  const { data, error } = await db
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) {
    console.error("[web-push] failed to load user subscriptions:", error.message);
    return { sent: 0, failed: 0, removed: 0 };
  }
  return deliverToRows(db, (data ?? []) as SubscriptionRow[], payload);
}
