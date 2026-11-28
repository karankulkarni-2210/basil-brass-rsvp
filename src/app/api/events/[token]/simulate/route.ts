import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { runEvent } from "@/lib/engine";
import { authoredText } from "@/lib/reply";
import { db, liveDeps } from "@/lib/server";
import { eventByToken } from "@/lib/view";

export const maxDuration = 60;

/** Sample events ONLY: type a guest reply or close now. Refused on every live event. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const ev = await eventByToken((await params).token);
  if (!ev) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  if (ev.mode !== "sample") return NextResponse.json({ ok: false, error: "Simulation is only available on sample events." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  if (body.action === "close") {
    if (ev.status === "closed") return NextResponse.json({ ok: true });
    const now = new Date().toISOString();
    await db().from("events").update({ closes_at: now }).eq("id", ev.id);
    await db().from("jobs").update({ due_at: now }).eq("event_id", ev.id).eq("kind", "close");
  } else {
    const text = authoredText(String(body.text ?? "")).slice(0, 4000);
    const g = await db().from("guests").select("id").eq("event_id", ev.id).eq("guest_code", String(body.guest_id ?? "")).maybeSingle();
    if (!g.data || !text) return NextResponse.json({ ok: false, error: "Choose a guest and type a reply." }, { status: 400 });
    await db().from("inbound").insert({ resend_email_id: `sim-${randomUUID()}`, event_id: ev.id, guest_id: g.data.id, authored_text: text, from_email: "simulated" });
  }
  await runEvent(liveDeps(), ev.id);
  return NextResponse.json({ ok: true });
}
