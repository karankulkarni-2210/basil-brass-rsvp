// Test-only: in-memory Store, fake clock, captured mail, fixture parser. Never used by the app.
import type { Deps, Ev, G, In, Job, NewJob, Store } from "@/lib/engine";
import { MailError } from "@/lib/engine";
import type { Parsed, ReplyContext } from "@/lib/reply";
import { ruleParse } from "@/lib/reply";

export function memoryStore() {
  const events = new Map<string, Ev>(), guests = new Map<string, G>();
  const jobs: Job[] = [], inbound: In[] = [], decisions: unknown[] = [];
  const leased = new Set<string>();
  let jid = 0, iid = 0;
  const store: Store = {
    async lease(id) { if (leased.has(id)) return false; leased.add(id); return true; },
    async release(id) { leased.delete(id); },
    async event(id) { return structuredClone(events.get(id)!); },
    async updateEvent(id, p) { Object.assign(events.get(id)!, structuredClone(p)); },
    async guests(eid) { return structuredClone([...guests.values()].filter((g) => g.event_id === eid).sort((a, b) => a.position - b.position)); },
    async updateGuest(id, p) { Object.assign(guests.get(id)!, structuredClone(p)); },
    async insertJobs(js: NewJob[]) {
      for (const j of js) if (!jobs.some((x) => x.business_key === j.business_key))
        jobs.push({ id: ++jid, status: "pending", attempts: 0, to_email: null, subject: null, body: null, provider_id: null, sent_at: null, lag_ms: null, last_error: null, ...j });
    },
    async dueJobs(eid, now) { return structuredClone(jobs.filter((j) => j.event_id === eid && j.status === "pending" && j.due_at <= now).sort((a, b) => a.due_at.localeCompare(b.due_at) || a.id - b.id)); },
    async updateJob(id, p) { Object.assign(jobs.find((j) => j.id === id)!, p); },
    async cancelJobs({ guestId, eventId, kinds }) {
      for (const j of jobs) if (j.status === "pending" && (!guestId || j.guest_id === guestId) && (!eventId || j.event_id === eventId) && (!kinds || kinds.includes(j.kind))) j.status = "skipped";
    },
    async pendingInbound(eid) { return structuredClone(inbound.filter((m) => m.event_id === eid && ["pending", "failed"].includes(m.status)).sort((a, b) => a.received_at.localeCompare(b.received_at) || a.id - b.id)); },
    async updateInbound(id, p) { Object.assign(inbound.find((m) => m.id === id)!, p); },
    async decide(r) { decisions.push(r); },
  };
  return {
    store, events, guests, jobs, inbound, decisions,
    addEvent(ev: Ev, gs: Omit<G, "event_id">[]) {
      events.set(ev.id, ev);
      for (const g of gs) guests.set(g.id, { ...g, event_id: ev.id });
      store.insertJobs(gs.map((g) => ({ event_id: ev.id, guest_id: g.id, kind: "invite", business_key: `invite:${g.id}`, due_at: ev.uploaded_at })));
    },
    receive(eventId: string, guestCode: string, text: string, at: string, emailId = `m${++iid}`) {
      if (inbound.some((m) => m.resend_email_id === emailId)) return; // webhook redelivery
      const g = [...guests.values()].find((x) => x.event_id === eventId && x.guest_code === guestCode)!;
      inbound.push({ id: ++iid, resend_email_id: emailId, event_id: eventId, guest_id: g.id, received_at: at, status: "pending", attempts: 0, authored_text: text, parsed: null, note: null });
    },
  };
}

export function fakeDeps(store: Store, fixtures: Record<string, Omit<Parsed, "source">>, start: string) {
  let t = Date.parse(start);
  const sent: { to: string; subject: string; text: string; replyTo?: string; key: string; at: string }[] = [];
  let failMail = false;
  const deps: Deps = {
    store,
    now: () => new Date(t),
    inboundDomain: "in.test",
    mail: async (m) => {
      if (failMail) throw new MailError("provider down", true);
      if (sent.some((s) => s.key === m.idempotencyKey)) return { id: "dup" }; // provider idempotency
      sent.push({ ...m, key: m.idempotencyKey, at: new Date(t).toISOString() });
      return { id: `p${sent.length}` };
    },
    fetchInbound: async () => { throw new Error("not used: tests store authored text"); },
    parse: async (text: string, _ctx: ReplyContext) => {
      const r = ruleParse(text);
      if (r) return r;
      const f = fixtures[text];
      if (!f) throw new Error(`no fixture for: ${text}`);
      return { ...f, source: "fixture" };
    },
  };
  return {
    deps, sent,
    at: (min: number) => new Date(Date.parse(start) + min * 60_000).toISOString(),
    set: (min: number) => { t = Date.parse(start) + min * 60_000; },
    setMailFailing: (v: boolean) => { failMail = v; },
  };
}

export function mkEvent(id: string, code: string, capacity: number, gap: number, window: number, uploaded: string, mode: "live" | "sample" = "live"): Ev {
  return { id, mode, event_code: code, event_name: "QA Dinner", capacity, host_email: "host@qa.co", gap_minutes: gap, window_minutes: window, uploaded_at: uploaded, first_sent_at: null, closes_at: null, closed_at: null, status: "open", report: null };
}
export function mkGuests(prefix: string, rows: [string, boolean][]): Omit<G, "event_id">[] {
  return rows.map(([code, vip], i) => ({
    id: `${prefix}-${code}`, position: i + 1, guest_code: code, vip, name: `Guest ${code}`, email: `${code.toLowerCase()}@guest.qa`,
    reply_alias: `r-${prefix}-${code}`, state: "pending", reason: null, party_size: null, diets: [], no_requirements: null,
    suppressed: false, first_accept_at: null, last_reply_at: null, clarify_sent: false, allocation: null, notified: null,
  }));
}
