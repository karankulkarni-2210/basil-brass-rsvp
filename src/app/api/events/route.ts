import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, NextResponse } from "next/server";
import { runEvent } from "@/lib/engine";
import { baseUrl, db, liveDeps, newAlias, newToken, sha256, tick } from "@/lib/server";
import * as T from "@/lib/templates";
import { parseWorkbook } from "@/lib/workbook";

export const maxDuration = 60;
const MAX_BYTES = 5 * 1024 * 1024;

/** POST /api/events  multipart: file=<.xlsx>, optional sample=1, optional header Idempotency-Key. */
export async function POST(req: Request) {
  // Accept the workbook however a client sends it: any multipart file field, or the raw .xlsx bytes as the body.
  const type = req.headers.get("content-type") ?? "";
  let form: FormData = new FormData();
  let bytes: Uint8Array | null = null;
  let tooBig = false;
  if (type.includes("multipart/form-data") || type.includes("application/x-www-form-urlencoded")) {
    try { form = await req.formData(); } catch {
      return NextResponse.json({ ok: false, errors: [{ sheet: "(request)", problem: "The upload could not be read.", fix: "Send the workbook as multipart/form-data (field \"file\") or as the raw .xlsx body." }] }, { status: 400 });
    }
    const files = [form.get("file"), ...form.values()].filter((v): v is File => v instanceof File && v.size > 0);
    if (files[0]) { tooBig = files[0].size > MAX_BYTES; if (!tooBig) bytes = new Uint8Array(await files[0].arrayBuffer()); }
  } else {
    const raw = new Uint8Array(await req.arrayBuffer());
    tooBig = raw.length > MAX_BYTES;
    if (raw.length && !tooBig) bytes = raw;
  }
  const sample = form.get("sample") === "1";
  if (sample) bytes = new Uint8Array(await readFile(path.join(process.cwd(), "public", "BasilBrass_Input_Template.xlsx")));
  if (!bytes) return NextResponse.json({ ok: false, errors: [{ sheet: "(file)", problem: tooBig ? "File is larger than 5 MB." : "No file was attached.", fix: "Attach the guest list .xlsx (multipart field \"file\", or the raw file as the request body)." }] }, { status: 400 });

  const parsed = parseWorkbook(bytes);
  const submission = (req.headers.get("idempotency-key") || String(form.get("submission_id") ?? "")).slice(0, 100) || null;

  if (!parsed.ok) {
    let host_notified = false;
    if (parsed.hostEmail && parsed.eventCode && !sample) { // never guess a recipient
      const m = T.validation(parsed.eventCode, parsed.issues);
      const r = await db().from("jobs").upsert({ event_id: null, kind: "validation", business_key: `validation:${submission ?? newToken()}`, to_email: parsed.hostEmail, subject: m.subject, body: m.text }, { onConflict: "business_key", ignoreDuplicates: true });
      host_notified = !r.error;
      after(() => tick(20_000));
    }
    return NextResponse.json({ ok: false, errors: parsed.issues, host_notified, guest_emails_sent: 0 }, { status: 422 });
  }

  const token = newToken();
  const { event: e, guests } = parsed;
  const ins = await db().from("events").insert({
    token_hash: sha256(token), submission_key: submission, mode: sample ? "sample" : "live",
    event_code: e.event_id, event_name: e.event_name, capacity: e.venue_capacity, host_email: e.host_email,
    gap_minutes: e.reminder_gap_minutes, window_minutes: e.rsvp_window_minutes,
  }).select("id").single();
  if (ins.error) {
    if (ins.error.code === "23505") return NextResponse.json({ ok: false, duplicate: true, errors: [{ sheet: "(request)", problem: "This submission was already received; no second set of invitations was sent.", fix: "Use the event link from the first response, or start a new run." }] }, { status: 409 });
    return NextResponse.json({ ok: false, errors: [{ sheet: "(server)", problem: "Could not save the event.", fix: "Try again in a minute." }] }, { status: 503 });
  }
  const id = ins.data.id as string;
  const rows = guests.map((g, i) => ({ event_id: id, position: i + 1, guest_code: g.guest_id, name: g.name, email: g.email, vip: g.vip, reply_alias: newAlias() }));
  const gi = await db().from("guests").insert(rows).select("id,position");
  if (gi.error) { await db().from("events").delete().eq("id", id); return NextResponse.json({ ok: false, errors: [{ sheet: "(server)", problem: "Could not save guests.", fix: "Try again." }] }, { status: 503 }); }
  await db().from("jobs").insert(gi.data.map((g) => ({ event_id: id, guest_id: g.id, kind: "invite", business_key: `invite:${g.id}` })));
  after(() => runEvent(liveDeps(), id)); // start now; the cron worker is the backstop

  const status_url = `${baseUrl()}/e/${token}`;
  return NextResponse.json({
    ok: true, mode: sample ? "sample" : "live", event_id: e.event_id, guests: guests.length, access_token: token,
    warnings: parsed.warnings, status_url, api_status_url: `${baseUrl()}/api/events/${token}`, report_url: `${baseUrl()}/api/events/${token}/report`,
  }, { status: 201, headers: { Location: status_url } });
}
