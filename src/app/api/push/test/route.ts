import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session-user";
import {
  isWebPushConfigured,
  sendPushToUser,
} from "@/lib/notifications/web-push";

export async function POST() {
  const auth = await getSessionUser();
  if (!auth.ok) return auth.response;

  if (!isWebPushConfigured()) {
    return NextResponse.json(
      { error: "Web Push is not configured on the server" },
      { status: 503 },
    );
  }

  const result = await sendPushToUser(auth.supabase, auth.user.id, {
    title: "Weave 365",
    body: "Mobile push notifications are working! New WhatsApp messages will arrive here even when the browser is closed.",
    url: "/inbox",
    tag: "weave365-test-push",
  });

  return NextResponse.json(result);
}
