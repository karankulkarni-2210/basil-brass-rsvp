import "server-only";
import { allocate, buildReport, labelFor } from "./allocate";
import type { Ev, G, Job } from "./engine";
import { MIN_GAP_MINUTES } from "./workbook";
import { db, sha256 } from "./server";

export async function eventByToken(token: string): Promise<Ev | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const r = await db().from("events").select("*").eq("token_hash", sha256(token)).maybeSingle();
  return (r.data as Ev) ?? null;
}

/** The host's machine-readable view. After close, all counts come from the frozen snapshot. */
export async function eventView(ev: Ev) {
  const [g, j, dec, inb] = await Promise.all([
    db().from("guests").select("*").eq("event_id", ev.id).order("position"),
    db().from("jobs").select("id,guest_id,kind,status,due_at,sent_at,lag_ms,subject,to_email,last_error,provider_id").eq("event_id", ev.id).order("due_at"),
    db().from("decisions").select("guest_id,at,rule,detail").eq("event_id", ev.id).order("at"),
    db().from("inbound").select("guest_id,received_at,status,authored_text,note").eq("event_id", ev.id).order("received_at"),
  ]);
  const guests = (g.data ?? []) as G[];
  const jobs = (j.data ?? []) as Job[];
  const alloc = allocate(guests, ev.capacity);
  const live = buildReport(guests, ev.capacity);
  const report = ev.report ?? live;
  const lastActivity = (id: string) => [...jobs.filter((x) => x.guest_id === id && x.sent_at).map((x) => x.sent_at!), ...(inb.data ?? []).filter((x) => x.guest_id === id).map((x) => x.received_at)].sort().at(-1) ?? null;
  const lagged = jobs.filter((x) => x.lag_ms !== null).map((x) => x.lag_ms!);
  const warnings = [
    ev.window_minutes > 120 ? `Replies close ${ev.window_minutes} minutes after the first email, later than the 120 minutes the owner expects.` : "",
    ev.gap_minutes < MIN_GAP_MINUTES ? `Follow-ups are spaced at least ${MIN_GAP_MINUTES} minutes apart, so reminders go out every ${MIN_GAP_MINUTES} minutes instead of every ${ev.gap_minutes}.` : "",
    Math.max(ev.gap_minutes, MIN_GAP_MINUTES) >= ev.window_minutes ? `Follow-ups are spaced ${Math.max(ev.gap_minutes, MIN_GAP_MINUTES)} minutes apart, which is not shorter than the ${ev.window_minutes}-minute window, so no reminders will be sent.` : "",
    jobs.some((j) => j.last_error === "Not sent: reserved example address") ? "Some addresses use a reserved example domain (such as example.com) and can never receive mail; those emails were not sent." : "",
  ].filter(Boolean);
  return {
    warnings,
    event: {
      event_id: ev.event_code, name: ev.event_name, mode: ev.mode, status: ev.status, capacity: ev.capacity, host_email: ev.host_email,
      gap_minutes: ev.gap_minutes, window_minutes: ev.window_minutes, uploaded_at: ev.uploaded_at,
      first_sent_at: ev.first_sent_at, closes_at: ev.closes_at, closed_at: ev.closed_at,
    },
    summary: {
      seats_filled: report.total,
      waiting_parties: ev.report ? report.lines.filter((l) => l.label === "WAITLISTED").length : guests.filter((x) => alloc.get(x.id) === "waitlisted").length,
      unresolved_replies: guests.filter((x) => x.state === "clarifying").length + (inb.data ?? []).filter((x) => ["failed", "needs_review"].includes(x.status)).length,
      no_reply: report.lines.filter((l) => l.label === "NO_REPLY").length,
      max_scheduler_lag_ms: lagged.length ? Math.max(...lagged) : null,
      failed_sends: jobs.filter((x) => x.status === "failed").length,
    },
    guests: guests.map((x) => {
      const line = report.lines.find((l) => l.guest_code === x.guest_code)!;
      return {
        id: x.id, guest_id: x.guest_code, name: x.name, email: x.email, vip: x.vip,
        status: ev.report ? line.label : x.state === "clarifying" ? "CLARIFYING" : labelFor(x, alloc.get(x.id)), // open events show the pending question
        seats: line.seats,
        internal_state: x.state, reason: x.reason, party_size: x.party_size, diets: x.diets, last_activity: lastActivity(x.id),
      };
    }),
    activity: {
      emails: jobs.filter((x) => x.kind !== "close" && x.status !== "pending" || x.last_error).map(({ provider_id: _p, ...x }) => x),
      replies: inb.data ?? [],
      decisions: dec.data ?? [],
    },
    report: ev.report ? { final: true, ...ev.report } : { final: false, ...live },
  };
}
