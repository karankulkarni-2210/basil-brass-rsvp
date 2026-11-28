import { after, NextResponse } from "next/server";
import { Webhook } from "svix";
import { runEvent } from "@/lib/engine";
import { db, liveDeps } from "@/lib/server";

export const maxDuration = 60;
const addr = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

/** Resend webhook: email.received (guest replies) and delivery events for our sends. */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: "RESEND_WEBHOOK_SECRET not set" }, { status: 503 });
  let evt: { type: string; data: { email_id: string; to?: string[]; from?: string } };
  try {
    new Webhook(secret).verify(raw, {
      "svix-id": req.headers.get("svix-id") ?? "", "svix-timestamp": req.headers.get("svix-timestamp") ?? "", "svix-signature": req.headers.get("svix-signature") ?? "",
    }); // throws on a bad signature
    evt = JSON.parse(raw);
  } catch { return NextResponse.json({ ok: false }, { status: 401 }); }
  const receivedAt = new Date().toISOString(); // captured before any slow work

  if (evt.type === "email.received") {
    const d = evt.data;
    const aliases = (d.to ?? []).map((t) => addr(t).split("@")[0]).filter((a) => /^r[0-9a-f]{18}$/.test(a));
    const g = aliases.length ? (await db().from("guests").select("id,event_id,email").in("reply_alias", aliases).limit(1).maybeSingle()).data : null;
    const sender = addr(d.from ?? "");
    // Route by the opaque alias AND the expected sender; the subject line is never trusted.
    const known = g && sender === g.email.toLowerCase();
    await db().from("inbound").upsert({
      resend_email_id: d.email_id, received_at: receivedAt, from_email: sender,
      event_id: known ? g.event_id : null, guest_id: known ? g.id : null,
      status: known ? "pending" : "ignored", note: known ? null : g ? "Sender does not match the guest" : "Unknown reply address",
    }, { onConflict: "resend_email_id", ignoreDuplicates: true }); // redelivery is a no-op
    if (known) after(() => runEvent(liveDeps(), g.event_id));
  } else if (evt.type.startsWith("email.")) {
    const status = { "email.delivered": "delivered", "email.bounced": "bounced", "email.failed": "failed", "email.complained": "bounced" }[evt.type];
    if (status) await db().from("jobs").update({ status, last_error: status === "delivered" ? null : evt.type }).eq("provider_id", evt.data.email_id).in("status", ["accepted", "delivered"]);
  }
  return NextResponse.json({ ok: true });
}
