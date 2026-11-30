import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import { MailError, runEvent, send, type Deps, type Job, type Store } from "./engine";
import { parseReply } from "./reply";

export const REQUIRED_ENV = [
  "SUPABASE_URL", "SUPABASE_SECRET_KEY", "RESEND_API_KEY", "RESEND_WEBHOOK_SECRET",
  "RESEND_FROM_EMAIL", "RESEND_INBOUND_DOMAIN", "GEMINI_API_KEY", "APP_BASE_URL",
] as const;

let _db: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!_db) {
    const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new Error("Server not configured: SUPABASE_URL / SUPABASE_SECRET_KEY missing");
    _db = createClient(url, key, { auth: { persistSession: false } });
  }
  return _db;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const must = (r: { data: unknown; error: { message: string } | null }): any => { if (r.error) throw new Error(r.error.message); return r.data; };

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(24).toString("base64url");
export const newAlias = () => "r" + randomBytes(9).toString("hex");
export const baseUrl = () => (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

export const supabaseStore = (): Store => ({
  async lease(id) { return must(await db().rpc("take_event_lease", { p_event: id, p_seconds: 120 })) as boolean; },
  async release(id) { must(await db().rpc("release_event_lease", { p_event: id })); },
  async event(id) { return must(await db().from("events").select("*").eq("id", id).single()); },
  async updateEvent(id, p) { must(await db().from("events").update(p).eq("id", id)); },
  async guests(eid) { return must(await db().from("guests").select("*").eq("event_id", eid).order("position")); },
  async updateGuest(id, p) { must(await db().from("guests").update(p).eq("id", id)); },
  async insertJobs(jobs) { if (jobs.length) must(await db().from("jobs").upsert(jobs, { onConflict: "business_key", ignoreDuplicates: true })); },
  async dueJobs(eid, now) {
    return must(await db().from("jobs").select("*").eq("event_id", eid).eq("status", "pending").lte("due_at", now).order("due_at").order("id").limit(300));
  },
  async updateJob(id, p) { must(await db().from("jobs").update(p).eq("id", id)); },
  async cancelJobs({ guestId, eventId, kinds }) {
    let q = db().from("jobs").update({ status: "skipped", last_error: "cancelled by state change" }).eq("status", "pending");
    if (guestId) q = q.eq("guest_id", guestId);
    if (eventId) q = q.eq("event_id", eventId);
    if (kinds) q = q.in("kind", kinds);
    must(await q);
  },
  async pendingInbound(eid) {
    return must(await db().from("inbound").select("*").eq("event_id", eid).in("status", ["pending", "failed"]).order("received_at").order("id"));
  },
  async updateInbound(id, p) { must(await db().from("inbound").update(p).eq("id", id)); },
  async decide(r) { must(await db().from("decisions").insert(r)); },
});

let _resend: Resend | null = null;
const resend = () => {
  if (!process.env.RESEND_API_KEY) throw new MailError("RESEND_API_KEY is not set: email not sent", true);
  return (_resend ??= new Resend(process.env.RESEND_API_KEY));
};

// shortcut: pacing is per serverless instance (~2 sends/s); a shared rate limiter is needed only for multi-instance bursts.
let lastSend = 0;
async function pace() {
  const wait = lastSend + 550 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSend = Date.now();
}

let _gmail: ReturnType<typeof nodemailer.createTransport> | null = null;
const gmail = () => (_gmail ??= nodemailer.createTransport({
  host: "smtp.gmail.com", port: 465, secure: true,
  // Google shows app passwords as "abcd efgh ijkl mnop"; pasted quotes or spaces must not break the login.
  auth: { user: process.env.GMAIL_USER?.trim(), pass: (process.env.GMAIL_APP_PASSWORD ?? "").replace(/[\s"'\u201c\u201d\u2018\u2019]/g, "") },
}));
export const outbound = () => (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD ? "gmail" : "resend");

/** Gmail SMTP: delivers to any inbox without a verified domain. No idempotency key, so the Message-ID is stable per job. */
async function sendGmail(m: Parameters<Deps["mail"]>[0]): Promise<{ id: string }> {
  try {
    const r = await gmail().sendMail({
      from: { name: "Basil & Brass Events", address: process.env.GMAIL_USER! }, to: m.to, replyTo: m.replyTo,
      subject: m.subject, text: m.text, messageId: `<${sha256(m.idempotencyKey).slice(0, 32)}@basil-brass-rsvp>`,
    });
    return { id: r.messageId };
  } catch (e) {
    const code = (e as { responseCode?: number }).responseCode ?? 0;
    throw new MailError(`Gmail: ${(e as Error).message}`.slice(0, 300), code === 0 || (code >= 400 && code < 500));
  }
}

export function liveDeps(): Deps {
  return {
    store: supabaseStore(),
    now: () => new Date(),
    inboundDomain: process.env.RESEND_INBOUND_DOMAIN || "inbound.invalid",
    parse: parseReply,
    async mail(m) {
      await pace();
      if (outbound() === "gmail") {
        try { return await sendGmail(m); } catch (e) {
          // Bad Gmail credentials must not stop every email: fall back to Resend and keep the reason visible in logs.
          if (!/Invalid login|535/.test(String((e as Error).message))) throw e;
          console.error("Gmail login refused; falling back to Resend");
        }
      }
      if (!process.env.RESEND_FROM_EMAIL) throw new MailError("RESEND_FROM_EMAIL is not set: email not sent", true);
      const { data, error } = await resend().emails.send(
        { from: process.env.RESEND_FROM_EMAIL, to: m.to, subject: m.subject, text: m.text, replyTo: m.replyTo },
        { idempotencyKey: m.idempotencyKey });
      if (error || !data) {
        const code = (error as { statusCode?: number } | null)?.statusCode ?? 0;
        throw new MailError(error?.message ?? "Resend returned no id", code === 0 || code === 429 || code >= 500);
      }
      return { id: data.id };
    },
    async fetchInbound(id) {
      const { data, error } = await resend().emails.receiving.get(id);
      if (error || !data) throw new Error(error?.message ?? "no email content");
      const text = data.text ?? (data.html ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
      return { text, headers: data.headers, subject: data.subject ?? "" };
    },
  };
}

/** One worker tick: every event with due work, plus orphan validation notices. */
export async function tick(budgetMs = 45_000) {
  const d = liveDeps();
  const started = Date.now();
  const ids = must(await db().rpc("events_with_work")) as string[];
  const done: Record<string, string> = {};
  for (const id of ids) {
    if (Date.now() - started > budgetMs) break;
    try { done[id] = await runEvent(d, id); } catch (e) { done[id] = `error: ${String(e)}`; }
  }
  const orphans: Job[] = must(await db().from("jobs").select("*").is("event_id", null).eq("status", "pending").lte("due_at", new Date().toISOString()).limit(50));
  for (const j of orphans) await send(d, null, j, j.to_email!, j.subject!, j.body!, undefined, Date.now() - Date.parse(j.due_at));
  return { events: done, orphans: orphans.length };
}
