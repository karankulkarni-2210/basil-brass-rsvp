import { NextResponse } from "next/server";
import { applyReply, type G } from "@/lib/engine";
import { Correction, deidentify, previewCorrection, toParsed } from "@/lib/feedback";
import { PARSER_VERSION } from "@/lib/reply";
import { db, liveDeps } from "@/lib/server";
import { eventByToken } from "@/lib/view";

export const maxDuration = 60;

/** GET: this event's corrections, each with its de-identified replay case (for review and export). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const ev = await eventByToken((await params).token);
  if (!ev) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const r = await db().from("corrections").select("at,actor,reason,parser_version,outcome,original,corrected,before,after,replay_case").eq("event_id", ev.id).order("at");
  return NextResponse.json({ ok: true, corrections: r.data ?? [] });
}

/** POST { guest_id, intent, party_size, diets, reason, actor, preview? }. Preview never writes. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const ev = await eventByToken((await params).token);
  if (!ev) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  const parsed = Correction.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues.map((i) => i.message).join(" ") }, { status: 400 });
  const c = parsed.data;

  const guests = (await db().from("guests").select("*").eq("event_id", ev.id).order("position")).data as G[];
  const g = guests.find((x) => x.guest_code === c.guest_id);
  if (!g) return NextResponse.json({ ok: false, error: "Unknown guest." }, { status: 400 });
  const now = new Date().toISOString();
  const preview = previewCorrection(guests, ev.capacity, g.id, c, now);
  if (body?.preview) return NextResponse.json({ ok: true, preview, will: ev.status === "closed" ? "record" : "apply" });

  const last = (await db().from("inbound").select("authored_text,parsed").eq("guest_id", g.id).eq("status", "processed").order("received_at", { ascending: false }).limit(1).maybeSingle()).data;
  const row = {
    event_id: ev.id, guest_id: g.id, at: now, actor: c.actor, reason: c.reason, parser_version: PARSER_VERSION,
    original: { excerpt: last?.authored_text ?? null, parsed: last?.parsed ?? null, state: g.state, party_size: g.party_size, diets: g.diets },
    corrected: { intent: c.intent, party_size: c.party_size, diets: c.diets },
    before: preview.before, after: preview.after, outcome: ev.status === "closed" ? "recorded" : "applied",
    replay_case: { reply: last?.authored_text ? deidentify(last.authored_text, guests.map((x) => x.name)) : null, context: {}, expected: { intent: c.intent, party_size: c.party_size, diets: c.diets } },
  };

  if (ev.status === "closed") { // the frozen report is never touched
    await db().from("corrections").insert(row);
    return NextResponse.json({ ok: true, outcome: "recorded", preview });
  }
  const d = liveDeps();
  if (!(await d.store.lease(ev.id))) return NextResponse.json({ ok: false, error: "The event is being updated; try again in a few seconds." }, { status: 409 });
  try {
    const fresh = await d.store.event(ev.id);
    if (fresh.status === "closed") { await db().from("corrections").insert({ ...row, outcome: "recorded" }); return NextResponse.json({ ok: true, outcome: "recorded", preview }); }
    await applyReply(d, fresh, g, toParsed(c), now, `Host correction: ${c.reason}`); // same allocator, same suppression rules
    await d.store.decide({ event_id: ev.id, guest_id: g.id, at: now, rule: `Corrected by ${c.actor}: ${c.reason}`, detail: { correction: row.corrected, parser: PARSER_VERSION } });
    await db().from("corrections").insert(row);
  } finally { await d.store.release(ev.id); }
  return NextResponse.json({ ok: true, outcome: "applied", preview });
}
