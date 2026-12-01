import { allocate, buildReport, normalizeDiet, type Report, type SeatGuest } from "./allocate";
import { authoredText, isAutoReply, PARSER_VERSION, type ParseFn, type Parsed } from "./reply";
import * as T from "./templates";
import { MIN_GAP_MINUTES } from "./workbook";

export type Ev = {
  id: string; mode: "live" | "sample"; event_code: string; event_name: string; capacity: number; host_email: string;
  gap_minutes: number; window_minutes: number; uploaded_at: string; first_sent_at: string | null;
  closes_at: string | null; closed_at: string | null; status: "open" | "closed"; report: Report | null;
};
export type G = SeatGuest & {
  event_id: string; name: string; email: string; reply_alias: string; reason: string | null;
  no_requirements: boolean | null; suppressed: boolean; last_reply_at: string | null; clarify_sent: boolean;
  allocation: "seated" | "waitlisted" | null; notified: string | null;
};
export type Job = {
  id: number; event_id: string | null; guest_id: string | null; kind: string; business_key: string; due_at: string;
  status: string; attempts: number; to_email: string | null; subject: string | null; body: string | null;
  provider_id: string | null; sent_at: string | null; lag_ms: number | null; last_error: string | null;
};
export type NewJob = Pick<Job, "event_id" | "guest_id" | "kind" | "business_key" | "due_at"> & Partial<Pick<Job, "to_email" | "subject" | "body">>;
export type In = {
  id: number; resend_email_id: string; event_id: string | null; guest_id: string | null; received_at: string;
  status: string; attempts: number; authored_text: string | null; parsed: unknown; note: string | null;
};

export interface Store {
  lease(eventId: string): Promise<boolean>;
  release(eventId: string): Promise<void>;
  event(id: string): Promise<Ev>;
  updateEvent(id: string, patch: Partial<Ev>): Promise<void>;
  guests(eventId: string): Promise<G[]>;
  updateGuest(id: string, patch: Partial<G>): Promise<void>;
  insertJobs(jobs: NewJob[]): Promise<void>; // duplicate business_key = no-op
  dueJobs(eventId: string, now: string): Promise<Job[]>;
  updateJob(id: number, patch: Partial<Job>): Promise<void>;
  cancelJobs(filter: { guestId?: string; eventId?: string; kinds?: string[] }): Promise<void>; // pending -> skipped
  pendingInbound(eventId: string): Promise<In[]>; // status pending|failed, ordered by received_at, id
  updateInbound(id: number, patch: Partial<In>): Promise<void>;
  decide(row: { event_id: string; guest_id: string | null; at: string; rule: string; detail: unknown }): Promise<void>;
}
export class MailError extends Error { constructor(msg: string, public retryable: boolean) { super(msg); } }
export type Mailer = (m: { to: string; subject: string; text: string; replyTo?: string; idempotencyKey: string }) => Promise<{ id: string }>;
export type Fetcher = (emailId: string) => Promise<{ text: string; headers: Record<string, string> | null; subject: string }>;
export type Deps = { store: Store; mail: Mailer; parse: ParseFn; fetchInbound: Fetcher; now: () => Date; inboundDomain: string };

const iso = (d: Date) => d.toISOString();
const addMin = (t: string, m: number) => new Date(Date.parse(t) + m * 60_000).toISOString();
const GUEST_KINDS = ["invite", "reminder", "clarify", "waitlist", "seat", "confirm", "declined"];
const MAX_SEND_ATTEMPTS = 6, MAX_PARSE_ATTEMPTS = 5;
export const RESERVED = /@([a-z0-9-]+\.)*(example\.(com|org|net)|[a-z0-9-]+\.(test|example|invalid|localhost))$/i;

/** One serialised pass over an event: replies first, then due jobs. Safe to call repeatedly. */
export async function runEvent(d: Deps, eventId: string): Promise<"ok" | "busy"> {
  if (!(await d.store.lease(eventId))) return "busy";
  try {
    await processInbound(d, eventId);
    await processJobs(d, eventId);
    return "ok";
  } finally {
    await d.store.release(eventId);
  }
}

async function processInbound(d: Deps, eventId: string) {
  const blocked = new Set<string>(); // keep per-guest order: never apply a later reply over a stuck earlier one
  for (const m of await d.store.pendingInbound(eventId)) {
    const ev = await d.store.event(eventId);
    const g = (await d.store.guests(eventId)).find((x) => x.id === m.guest_id);
    if (!g || blocked.has(g.id)) continue;
    if (ev.status === "closed" || (ev.closes_at && m.received_at >= ev.closes_at)) {
      await d.store.updateInbound(m.id, { status: "late", note: "Received after close; original report kept." });
      continue;
    }
    let authored = m.authored_text;
    if (authored === null) {
      try {
        const e = await d.fetchInbound(m.resend_email_id);
        if (isAutoReply(e.headers, e.subject)) { await d.store.updateInbound(m.id, { status: "ignored", note: "Auto-reply" }); continue; }
        authored = authoredText(e.text);
        await d.store.updateInbound(m.id, { authored_text: authored });
      } catch (err) {
        await failInbound(d, m, g, `Could not fetch email: ${String(err)}`); blocked.add(g.id); continue;
      }
    }
    if (!authored) { await d.store.updateInbound(m.id, { status: "ignored", note: "No new text in reply" }); continue; }
    const ctx = g.state === "clarifying"
      ? { awaiting: g.party_size ? ("attendance" as const) : ("party_size" as const), known_party_size: g.party_size }
      : {};
    let p: Parsed;
    try { p = await d.parse(authored, ctx); } catch (err) {
      await failInbound(d, m, g, `Interpretation unavailable: ${String(err)}`); blocked.add(g.id); continue;
    }
    await applyReply(d, ev, g, p, m.received_at, authored);
    await d.store.updateInbound(m.id, { status: "processed", parsed: { ...p, parser: PARSER_VERSION } });
  }
}

async function failInbound(d: Deps, m: In, g: G, note: string) {
  const attempts = m.attempts + 1;
  if (attempts < MAX_PARSE_ATTEMPTS) return d.store.updateInbound(m.id, { status: "failed", attempts, note });
  await d.store.updateInbound(m.id, { status: "needs_review", attempts, note });
  // A reply we could not read is not silence: count zero, flag for the host.
  if (g.state === "pending" || g.state === "clarifying") {
    await d.store.updateGuest(g.id, { state: "declined", reason: "parse_failed", last_reply_at: m.received_at });
    await d.store.cancelJobs({ guestId: g.id, kinds: ["reminder", "clarify"] });
    await d.store.decide({ event_id: g.event_id, guest_id: g.id, at: iso(d.now()), rule: "Reply could not be interpreted after retries; counted as 0 and flagged for review", detail: { note } });
  }
}

export async function applyReply(d: Deps, ev: Ev, g: G, p: Parsed, at: string, authored: string) {
  const patch: Partial<G> = { last_reply_at: at };
  await d.store.cancelJobs({ guestId: g.id, kinds: ["reminder"] }); // any reply stops ordinary reminders
  let rule: string;
  const diets = p.diets.map((x) => ({ ...x, label: normalizeDiet(x.label) }));
  const clarify = async (missing: "attendance" | "party_size") => {
    if (g.clarify_sent) {
      Object.assign(patch, { state: "declined", reason: "unclear" });
      rule = "Still unclear after one clarification: counted as not attending (0)";
      await d.store.cancelJobs({ guestId: g.id, kinds: ["clarify"] });
    } else {
      Object.assign(patch, { state: "clarifying", clarify_sent: true, party_size: p.party_size ?? g.party_size, diets: diets.length ? diets : g.diets });
      rule = missing === "party_size" ? "Attending but party size unknown: one clarification sent" : "Tentative or unclear reply: one clarification sent";
      await d.store.insertJobs([{ event_id: ev.id, guest_id: g.id, kind: "clarify", business_key: `clarify:${g.id}`, due_at: iso(d.now()), body: missing }]);
    }
  };
  if (p.intent === "opt_out" || p.intent === "decline") {
    Object.assign(patch, { state: "declined", reason: p.intent === "opt_out" ? "opt_out" : "declined", suppressed: true });
    rule = p.intent === "opt_out" ? "Asked not to be emailed: declined, all further guest emails suppressed" : "Declined: no further emails";
    await d.store.cancelJobs({ guestId: g.id, kinds: GUEST_KINDS });
    if (p.intent === "decline") await d.store.insertJobs([{ event_id: ev.id, guest_id: g.id, kind: "declined", business_key: `declined:${g.id}:${at}`, due_at: iso(d.now()) }]);
  } else if (p.intent === "accept") {
    const size = p.party_size ?? (g.state === "clarifying" ? g.party_size : null);
    if (size === null) await clarify("party_size");
    else {
      Object.assign(patch, {
        state: "accepted", reason: null, party_size: size, suppressed: g.suppressed && g.reason !== "declined", // a decliner who changes their mind hears from us again; an opt-out stays muted no_requirements: p.no_requirements,
        diets: diets.length ? diets : p.no_requirements ? [] : g.diets,
        first_accept_at: g.first_accept_at ?? at,
      });
      rule = `Accepted, party of ${size}`;
      await d.store.cancelJobs({ guestId: g.id, kinds: ["clarify"] });
    }
  } else await clarify("attendance");

  const before = await d.store.guests(ev.id);
  await d.store.updateGuest(g.id, patch);
  await d.store.decide({
    event_id: ev.id, guest_id: g.id, at: iso(d.now()), rule: rule!,
    detail: { received_at: at, excerpt: authored.slice(0, 500), facts: p, parser: PARSER_VERSION, before: before.find((x) => x.id === g.id)?.allocation ?? null },
  });
  await reallocate(d, ev, before.find((x) => x.id === g.id)!.guest_code);
  // Every accepted reply gets an answer: seated guests a confirmation; waitlist and seat-opened notices are queued by reallocate.
  const now = (await d.store.guests(ev.id)).find((x) => x.id === g.id)!;
  if (now.state === "accepted" && now.allocation === "seated" && now.notified !== "waitlisted" && !now.suppressed)
    await d.store.insertJobs([{ event_id: ev.id, guest_id: g.id, kind: "confirm", business_key: `confirm:${g.id}:${at}`, due_at: iso(d.now()) }]);
}

/** Recomputes provisional seating and queues waitlist / seat-opened notices on transitions. */
export async function reallocate(d: Deps, ev: Ev, cause: string) {
  const guests = await d.store.guests(ev.id);
  const alloc = allocate(guests, ev.capacity);
  const at = iso(d.now());
  for (const g of guests) {
    const next = alloc.get(g.id) ?? null;
    if (next === g.allocation) continue;
    await d.store.updateGuest(g.id, { allocation: next });
    await d.store.decide({ event_id: ev.id, guest_id: g.id, at, rule: `Seating recomputed after ${cause}'s reply (VIP first, then reply time)`, detail: { before: g.allocation, after: next } });
    if (g.suppressed) continue;
    if (next === "waitlisted" && g.notified !== "waitlisted")
      await d.store.insertJobs([{ event_id: ev.id, guest_id: g.id, kind: "waitlist", business_key: `waitlist:${g.id}:${at}`, due_at: at }]);
    if (next === "seated" && g.notified === "waitlisted")
      await d.store.insertJobs([{ event_id: ev.id, guest_id: g.id, kind: "seat", business_key: `seat:${g.id}:${at}`, due_at: at }]);
  }
}

async function processJobs(d: Deps, eventId: string) {
  let ev = await d.store.event(eventId);
  if (!ev.first_sent_at && ev.status === "open") ev = await start(d, ev);
  for (let round = 0; round < 3; round++) { // close queues final/escalations: send them in the same pass
    const due = await d.store.dueJobs(eventId, iso(d.now()));
    if (!due.length) break;
    for (const job of due) {
      await dispatch(d, ev, job);
      if (job.kind === "close") ev = await d.store.event(eventId);
    }
  }
}

/** Fixes the clock at the first invitation: close and reminders are relative to it. */
async function start(d: Deps, ev: Ev): Promise<Ev> {
  const first = iso(d.now());
  const closes = addMin(first, ev.window_minutes);
  await d.store.updateEvent(ev.id, { first_sent_at: first, closes_at: closes });
  const jobs: NewJob[] = [{ event_id: ev.id, guest_id: null, kind: "close", business_key: `close:${ev.id}`, due_at: closes }];
  const gap = Math.max(ev.gap_minutes, MIN_GAP_MINUTES);
  for (const g of await d.store.guests(ev.id))
    for (const k of [1, 2]) {
      const due = addMin(first, gap * k);
      if (due < closes) jobs.push({ event_id: ev.id, guest_id: g.id, kind: "reminder", business_key: `reminder:${g.id}:${k}`, due_at: due });
    }
  await d.store.insertJobs(jobs);
  return { ...ev, first_sent_at: first, closes_at: closes };
}

async function dispatch(d: Deps, ev: Ev, job: Job) {
  const now = iso(d.now());
  const lag = Date.parse(now) - Date.parse(job.due_at);
  const skip = (why: string) => d.store.updateJob(job.id, { status: "skipped", last_error: why, lag_ms: lag });
  if (job.kind === "close") {
    const r = await close(d, ev, job);
    if (r !== "postponed") await d.store.updateJob(job.id, { status: "done", sent_at: now, lag_ms: lag });
    return;
  }
  if (job.kind === "final" || job.kind === "escalation")
    return send(d, ev, job, ev.host_email, job.subject!, job.body!, undefined, lag);

  const g = (await d.store.guests(ev.id)).find((x) => x.id === job.guest_id);
  if (!g) return skip("guest missing");
  if (g.suppressed && !(job.kind === "declined" && g.reason === "declined")) return skip("guest declined or opted out");
  if (ev.status === "closed") return skip("event closed");
  const replyTo = `${g.reply_alias}@${d.inboundDomain}`;
  let mail: { subject: string; text: string };
  switch (job.kind) {
    case "invite": mail = T.invite(ev, g); break;
    case "reminder":
      if (g.last_reply_at) return skip("guest already replied");
      if (now >= ev.closes_at!) return skip("at or after close");
      mail = T.reminder(ev, g); break;
    case "clarify":
      if (g.state !== "clarifying") return skip("no longer needs clarification");
      mail = T.clarify(ev, g, job.body === "party_size" ? "party_size" : "attendance"); break;
    case "waitlist":
      if (g.allocation !== "waitlisted" || g.notified === "waitlisted") return skip("no longer waitlisted or already told");
      mail = T.waitlist(ev, g); break;
    case "seat":
      if (g.allocation !== "seated" || g.notified !== "waitlisted") return skip("no change to report");
      mail = T.seat(ev, g); break;
    case "confirm":
      if (g.state !== "accepted" || g.allocation !== "seated") return skip("no longer seated");
      mail = T.confirm(ev, g); break;
    case "declined":
      if (g.state !== "declined") return skip("no longer declined");
      mail = T.declined(ev, g); break;
    default: return skip(`unknown kind ${job.kind}`);
  }
  const ok = await send(d, ev, job, g.email, mail.subject, mail.text, replyTo, lag);
  if (ok && ["waitlist", "seat", "confirm"].includes(job.kind)) await d.store.updateGuest(g.id, { notified: job.kind === "waitlist" ? "waitlisted" : "seated" });
}

/** Never relabels a failure as a send. Sample events record simulated mail only. */
export async function send(d: Deps, ev: Pick<Ev, "mode"> | null, job: Job, to: string, subject: string, text: string, replyTo: string | undefined, lag: number): Promise<boolean> {
  const now = iso(d.now());
  const base = { to_email: to, subject, body: text, lag_ms: lag };
  if (ev?.mode === "sample") { await d.store.updateJob(job.id, { ...base, status: "simulated", sent_at: now }); return true; }
  if (RESERVED.test(to)) { // RFC 2606 test domains can never receive mail: say so instead of reporting a failure
    await d.store.updateJob(job.id, { ...base, status: "skipped", last_error: "Not sent: reserved example address" });
    return false;
  }
  try {
    const r = await d.mail({ to, subject, text, replyTo, idempotencyKey: job.business_key });
    await d.store.updateJob(job.id, { ...base, status: "accepted", provider_id: r.id, sent_at: now, last_error: null });
    return true;
  } catch (e) {
    const attempts = job.attempts + 1;
    const retry = !(e instanceof MailError) || e.retryable;
    await d.store.updateJob(job.id, {
      ...base, attempts, last_error: String((e as Error).message ?? e),
      ...(retry && attempts < MAX_SEND_ATTEMPTS
        ? { status: "pending", due_at: new Date(Date.parse(now) + 30_000 * 2 ** attempts).toISOString() }
        : { status: "failed" }),
    });
    return false;
  }
}

/** Freezes one immutable snapshot, then queues exactly one final and one escalation per silent VIP. */
async function close(d: Deps, ev: Ev, job: Job): Promise<"closed" | "postponed" | "noop"> {
  if (ev.status === "closed") return "noop";
  const waiting = (await d.store.pendingInbound(ev.id)).filter((m) => m.received_at < ev.closes_at!);
  if (waiting.length) { // on-time replies still retrying: reconcile them before freezing counts
    await d.store.updateJob(job.id, { due_at: new Date(d.now().getTime() + 30_000).toISOString(), last_error: `${waiting.length} on-time replies still being processed` });
    return "postponed";
  }
  const now = iso(d.now());
  for (const g of await d.store.guests(ev.id))
    if (g.state === "clarifying") {
      await d.store.updateGuest(g.id, { state: "declined", reason: "unclear" });
      await d.store.decide({ event_id: ev.id, guest_id: g.id, at: now, rule: "Clarification unanswered at close: counted as not attending (0)", detail: {} });
    }
  const guests = await d.store.guests(ev.id);
  const report = buildReport(guests, ev.capacity);
  const alloc = allocate(guests, ev.capacity);
  for (const g of guests) if ((alloc.get(g.id) ?? null) !== g.allocation) await d.store.updateGuest(g.id, { allocation: alloc.get(g.id) ?? null });
  await d.store.cancelJobs({ eventId: ev.id, kinds: GUEST_KINDS });
  await d.store.updateEvent(ev.id, { status: "closed", closed_at: now, report });
  const final = T.final(ev, report);
  const jobs: NewJob[] = [{ event_id: ev.id, guest_id: null, kind: "final", business_key: `final:${ev.id}`, due_at: now, to_email: ev.host_email, subject: final.subject, body: final.text }];
  for (const g of guests)
    if (g.vip && g.state === "pending") {
      const m = T.escalation(ev, g);
      jobs.push({ event_id: ev.id, guest_id: g.id, kind: "escalation", business_key: `escalation:${ev.id}:${g.id}`, due_at: now, to_email: ev.host_email, subject: m.subject, body: m.text });
    }
  await d.store.insertJobs(jobs);
  return "closed";
}
