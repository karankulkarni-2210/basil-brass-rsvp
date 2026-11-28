"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Plate, SeatRail, Sprig } from "../../flourish";

type Guest = { id: string; guest_id: string; name: string; email: string; vip: boolean; status: string; seats: number; reason: string | null; party_size: number | null; diets: { label: string; count: number; evidence?: string }[]; last_activity: string | null };
type View = {
  event: { event_id: string; name: string; mode: string; status: string; capacity: number; host_email: string; closes_at: string | null; first_sent_at: string | null; uploaded_at: string; window_minutes: number; gap_minutes: number };
  summary: { seats_filled: number; waiting_parties: number; unresolved_replies: number; no_reply: number; max_scheduler_lag_ms: number | null; failed_sends: number };
  guests: Guest[];
  activity: {
    emails: { guest_id: string | null; kind: string; status: string; due_at: string; sent_at: string | null; subject: string | null; to_email: string | null; last_error: string | null; lag_ms: number | null }[];
    replies: { guest_id: string; received_at: string; status: string; authored_text: string | null; note: string | null }[];
    decisions: { guest_id: string | null; at: string; rule: string; detail: { excerpt?: string; facts?: unknown; before?: string | null; after?: string | null } }[];
  };
  report: { final: boolean; text: string; total: number };
};

const ist = (t: string | null) => t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";
const STATUS_WORD: Record<string, string> = { accepted: "accepted by provider", delivered: "delivered", bounced: "bounced", failed: "failed", skipped: "not sent", simulated: "simulated (not delivered)", pending: "queued", done: "done" };
const REASON: Record<string, string> = { opt_out: "asked not to be emailed", declined: "declined", unclear: "still unclear after clarification", parse_failed: "reply could not be read; needs review" };

export default function Desk({ token }: { token: string }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const drawer = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/events/${token}`, { cache: "no-store" });
      if (r.status === 404) { setErr("This event link is not valid."); return; }
      setV(await r.json()); setErr("");
    } catch { setErr("Could not refresh. Retrying…"); }
  }, [token]);
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (sel) drawer.current?.focus(); }, [sel]);

  if (!v) return <p role="status">{err || "Loading event…"}</p>;
  const e = v.event, s = v.summary, closed = e.status === "closed";
  const g = v.guests.find((x) => x.id === sel);
  const close = () => { setSel(null); setTimeout(() => opener.current?.focus(), 0); };

  async function simulate(body: object) {
    await fetch(`/api/events/${token}/simulate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    load();
  }

  return (
    <main>
      {e.mode === "sample" && <p className="notice"><b>Sample event.</b> Mail here is simulated and never delivered. Use the panel at the bottom to type guest replies.</p>}
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <p className="muted small" style={{ margin: 0 }}><Plate code={e.event_id} moment={closed ? "closed" : s.seats_filled >= e.capacity ? "full" : "open"} /> · host {e.host_email}</p>
          <div className="title-row"><h1>{e.name}</h1><Sprig id={token} /></div>
          <p className="muted" style={{ margin: 0 }} role="status" aria-live="polite">
            {closed ? <>Closed {ist(e.closes_at)}. Final report sent to the host.</>
              : e.closes_at ? <>Replies open · closes <b>{ist(e.closes_at)}</b> IST</>
              : <>Queued · invitations are being sent</>}
          </p>
        </div>
        <button className="btn quiet" onClick={() => { navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
          {copied ? "Link copied" : "Copy private link"}
        </button>
      </div>
      {err && <p className="errors" role="alert">{err}</p>}

      <div className="stats">
        <div className="stat"><b>{s.seats_filled} / {e.capacity}</b>seats {closed ? "filled" : "provisionally filled"}{s.seats_filled >= e.capacity ? " · at capacity" : ""}<SeatRail filled={s.seats_filled} capacity={e.capacity} /></div>
        <div className="stat"><b>{s.waiting_parties}</b>waiting parties</div>
        <div className="stat"><b>{s.unresolved_replies}</b>unresolved replies</div>
        <div className="stat"><b>{s.no_reply}</b>no reply yet</div>
        {s.failed_sends > 0 && <div className="stat" style={{ borderColor: "var(--danger)" }}><b>{s.failed_sends}</b>emails failed</div>}
      </div>

      <div className="grid2">
        <section className="card" aria-labelledby="roster">
          <h2 id="roster">Guests</h2>
          {!v.guests.length ? <p className="muted">No guests.</p> : (
            <table className="roster">
              <thead><tr><th>Guest</th><th>VIP</th><th>Status</th><th className="n">Seats</th><th>Last activity</th></tr></thead>
              <tbody>
                {v.guests.map((x) => (
                  <tr key={x.id} className={x.id === sel ? "sel" : ""}>
                    <td><button className="rowbtn" aria-expanded={x.id === sel} onClick={(ev) => { opener.current = ev.currentTarget; setSel(x.id); }}>{x.guest_id} · {x.name}</button></td>
                    <td className="hide-sm">{x.vip ? "VIP" : ""}</td>
                    <td><span className={`tag t-${x.status}`}>{x.status.replace("_", " ")}</span>{x.vip ? <span className="small"> VIP</span> : null}</td>
                    <td className="n">{x.seats}</td>
                    <td className="small muted hide-sm">{ist(x.last_activity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <aside className="card drawer" ref={drawer} tabIndex={-1} aria-labelledby="why">
          {!g ? (
            <>
              <h2 id="why">{closed ? "Final headcount" : "Headcount so far"}</h2>
              <pre>{v.report.text}</pre>
              {closed && <a className="btn secondary" href={`/api/events/${token}/report`} download>Download report</a>}
              <p className="small muted">Select a guest to see why they have their seats.</p>
            </>
          ) : (
            <>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2 id="why">{g.guest_id} · {g.name}</h2>
                <button className="btn quiet" onClick={close}>Close</button>
              </div>
              <p className="small">{g.email}{g.vip ? " · VIP" : ""} · <span className={`tag t-${g.status}`}>{g.status.replace("_", " ")}</span> · {g.seats} seat{g.seats === 1 ? "" : "s"}{g.reason ? ` · ${REASON[g.reason] ?? g.reason}` : ""}</p>
              {g.party_size ? <p className="small">Party of {g.party_size}{g.diets.length ? ` · ${g.diets.map((d) => `${d.label} ×${d.count}`).join(", ")}` : " · no dietary needs recorded"}</p> : null}
              <h3 className="small muted">Replies</h3>
              <ul className="list small">
                {v.activity.replies.filter((r) => r.guest_id === g.id).map((r, i) => (
                  <li key={i}><b>{ist(r.received_at)}</b> · {r.status}{r.note ? ` · ${r.note}` : ""}<br />“{r.authored_text ?? "(not yet fetched)"}”</li>
                ))}
                {!v.activity.replies.some((r) => r.guest_id === g.id) && <li className="muted">No reply received.</li>}
              </ul>
              <h3 className="small muted">Decisions</h3>
              <ul className="list small">
                {v.activity.decisions.filter((d) => d.guest_id === g.id).map((d, i) => (
                  <li key={i}><b>{ist(d.at)}</b> · {d.rule}{d.detail.before !== undefined && d.detail.after !== undefined ? ` · ${d.detail.before ?? "none"} → ${d.detail.after ?? "none"}` : ""}</li>
                ))}
              </ul>
              <h3 className="small muted">Emails to this guest</h3>
              <ul className="list small">
                {v.activity.emails.filter((m) => m.guest_id === g.id).map((m, i) => (
                  <li key={i}>{m.subject ?? m.kind} · <b>{STATUS_WORD[m.status] ?? m.status}</b> {m.sent_at ? `· ${ist(m.sent_at)}` : ""}{m.last_error && m.status !== "skipped" ? ` · ${m.last_error}` : ""}</li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>

      <section className="card" style={{ marginTop: 24 }} aria-labelledby="host">
        <h2 id="host">Host emails</h2>
        <ul className="list small">
          {v.activity.emails.filter((m) => ["final", "escalation"].includes(m.kind)).map((m, i) => (
            <li key={i}>{m.subject} · <b>{STATUS_WORD[m.status] ?? m.status}</b>{m.last_error ? ` · ${m.last_error}` : ""}</li>
          ))}
          {!v.activity.emails.some((m) => ["final", "escalation"].includes(m.kind)) && <li className="muted">Sent at close.</li>}
        </ul>
        {s.max_scheduler_lag_ms !== null && <p className="small muted">Largest scheduler delay so far: {(s.max_scheduler_lag_ms / 1000).toFixed(0)} s</p>}
      </section>

      {e.mode === "sample" && !closed && <SamplePanel guests={v.guests} onSend={simulate} />}
    </main>
  );
}

function SamplePanel({ guests, onSend }: { guests: Guest[]; onSend: (b: object) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="card" style={{ marginTop: 24 }} aria-labelledby="sim">
      <h2 id="sim">Simulate a guest reply (sample only)</h2>
      <form onSubmit={async (ev) => { ev.preventDefault(); const f = new FormData(ev.currentTarget); setBusy(true); await onSend({ guest_id: f.get("g"), text: f.get("t") }); setBusy(false); (ev.target as HTMLFormElement).reset(); }}>
        <label htmlFor="g">Guest</label>
        <select id="g" name="g">{guests.map((x) => <option key={x.id} value={x.guest_id}>{x.guest_id} · {x.name}</option>)}</select>
        <label htmlFor="t" style={{ marginTop: 12 }}>Reply text</label>
        <textarea id="t" name="t" rows={3} required placeholder="My wife and I will come; she is vegetarian." />
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" disabled={busy}>{busy ? "Processing…" : "Send simulated reply"}</button>
          <button className="btn quiet" type="button" disabled={busy} onClick={async () => { setBusy(true); await onSend({ action: "close" }); setBusy(false); }}>Close replies now</button>
        </div>
      </form>
    </section>
  );
}
