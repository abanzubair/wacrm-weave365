import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, resolveProfileAccountId } from "@/lib/auth/session-user";

const MAX_ENDPOINT_LEN = 2048;
const MAX_KEY_LEN = 512;

function isValidPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string") return false;
  if (endpoint.length === 0 || endpoint.length > MAX_ENDPOINT_LEN) return false;
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  const auth = await getSessionUser();
  if (!auth.ok) return auth.response;

  const accountId = await resolveProfileAccountId(auth.supabase, auth.user.id);
  if (!accountId) {
    return NextResponse.json({ error: "Account not found" }, { status: 400 });
  }

  let body: {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const endpoint = body.endpoint;
  const p256dh = body.keys?.p256dh;
  const authKey = body.keys?.auth;

  if (
    !isValidPushEndpoint(endpoint) ||
    typeof p256dh !== "string" ||
    !p256dh ||
    p256dh.length > MAX_KEY_LEN ||
    typeof authKey !== "string" ||
    !authKey ||
    authKey.length > MAX_KEY_LEN
  ) {
    return NextResponse.json(
      { error: "Invalid push subscription payload" },
      { status: 400 },
    );
  }

  const userAgent = request.headers.get("user-agent")?.slice(0, 300) ?? null;

  const { error } = await auth.supabase.from("push_subscriptions").upsert(
    {
      account_id: accountId,
      user_id: auth.user.id,
      endpoint,
      p256dh,
      auth: authKey,
      user_agent: userAgent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );

  if (error) {
    console.error("[api/push/subscribe] upsert failed:", error.message);
    return NextResponse.json(
      { error: "Failed to save subscription" },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const auth = await getSessionUser();
  if (!auth.ok) return auth.response;

  let body: { endpoint?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!isValidPushEndpoint(body.endpoint)) {
    return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
  }

  const { error } = await auth.supabase
    .from("push_subscriptions")
    .delete()
    .eq("user_id", auth.user.id)
    .eq("endpoint", body.endpoint);

  if (error) {
    console.error("[api/push/subscribe] delete failed:", error.message);
    return NextResponse.json(
      { error: "Failed to delete subscription" },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}
