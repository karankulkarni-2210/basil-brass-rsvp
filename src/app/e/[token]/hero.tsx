"use client";
import { Plate, Sprig } from "../../flourish";
import type { View } from "./desk";

const t = (s: string | null) => s ? new Date(s).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }) : "—";
const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
const ms = (s: string) => Date.parse(s);

/** Cumulative replies over the window, as an SVG path in a w×h box. */
function curve(times: number[], from: number, to: number, w: number, h: number, total: number) {
  const pts: string[] = [];
  for (let i = 0; i <= 24; i++) {
    const at = from + ((to - from) * i) / 24;
    const n = times.filter((x) => x <= at).length;
    pts.push(`${((w * i) / 24).toFixed(1)},${(h - 4 - ((h - 8) * n) / Math.max(total, 1)).toFixed(1)}`);
  }
  return "M" + pts.join(" L");
}

export default function Hero({ v, token, now, onCopy, copied }: { v: View; token: string; now: number; onCopy: () => void; copied: boolean }) {
  const e = v.event, s = v.summary, closed = e.status === "closed";
  const replied = v.guests.filter((g) => g.status !== "NO_REPLY").length;
  const rate = v.guests.length ? Math.round((replied / v.guests.length) * 100) : 0;
  const replyTimes = v.activity.replies.filter((r) => r.status !== "ignored").map((r) => ms(r.received_at));
  const from = ms(e.first_sent_at ?? e.uploaded_at), to = e.closes_at ? ms(e.closes_at) : from + e.window_minutes * 60_000;

  // Seat ring. shortcut: one dot per seat up to 120, larger venues scale proportionally.
  const dots = Math.min(e.capacity, 120), per = e.capacity / dots;
  const vipSeats = v.guests.filter((g) => g.vip).reduce((a, g) => a + g.seats, 0);
  const filled = Math.round(s.seats_filled / per), vip = Math.round(vipSeats / per);

  // Timeline stops: invites, reminders (only those before close), now, close.
  const sentOf = (kind: string, due?: number) => v.activity.emails.filter((m) => m.kind === kind && m.sent_at && (due === undefined || ms(m.due_at) === due)).length;
  const stops: { at: number; label: string; value: string; note: string; now?: boolean }[] = [{ at: from, label: "Invites", value: String(sentOf("invite")), note: e.first_sent_at ? `sent ${t(e.first_sent_at)}` : "queued" }];
  for (const k of [1, 2]) {
    const at = from + e.gap_minutes * k * 60_000;
    if (at < to) stops.push({ at, label: `Reminder ${k}`, value: at <= now ? String(sentOf("reminder", at)) : "—", note: at <= now ? "reminded" : `at ${t(new Date(at).toISOString())}` });
  }
  const clear = (at: number) => stops.every((p) => Math.abs(p.at - at) > (to - from) * 0.12) && Math.abs(to - at) > (to - from) * 0.12; // avoid label collisions
  if (!closed && now > from && now < to && clear(now)) stops.push({ at: now, label: "Now", value: String(replyTimes.filter((x) => x > now - 5 * 60_000).length), note: "replies, last 5 min", now: true });
  stops.push({ at: to, label: closed ? "Closed" : "Close", value: closed ? String(s.seats_filled) : "—", note: closed ? "seated" : `at ${t(new Date(to).toISOString())}` });
  stops.sort((a, b) => a.at - b.at);
  const W = 1000, H = 60, x = (at: number) => (W * (at - from)) / Math.max(to - from, 1);
  const latest = [...v.activity.replies].filter((r) => r.authored_text).reverse().slice(0, 2);
  const nowStop = stops.find((p) => p.now);

  return (
    <section className="hero" aria-label="Event overview">
      <aside className="side">
        <div className="rail-card">
          <p className="rail-l">Reply rate</p>
          <div className="rail-inner">
            <span className="pill"><b>{rate}%</b> replied</span>
            <svg viewBox="0 0 140 56" width="100%" height="56" aria-hidden="true"><path d={curve(replyTimes, from, to, 140, 56, v.guests.length)} fill="none" stroke="var(--sage)" strokeWidth="2" strokeLinejoin="round" /></svg>
          </div>
        </div>
        <div className="rail-card">
          <p className="rail-l">Seats</p>
          <svg viewBox="0 0 140 140" width="100%" role="img" aria-label={`${s.seats_filled} of ${e.capacity} seats filled, ${vipSeats} by VIPs`}>
            <circle cx="70" cy="70" r="40" fill="var(--raised)" />
            {Array.from({ length: dots }, (_, i) => {
              const a = (i / dots) * Math.PI * 2 - Math.PI / 2;
              return <circle key={i} cx={70 + 56 * Math.cos(a)} cy={70 + 56 * Math.sin(a)} r={dots > 80 ? 2.2 : 3.2} fill={i < vip ? "var(--brass-hi)" : i < filled ? "var(--sage)" : "var(--deep)"} />;
            })}
            <text x="70" y="77" textAnchor="middle" fontSize="20" fontWeight="300" fill="var(--mist)">{s.seats_filled}</text>
          </svg>
          <p className="rail-l" style={{ textAlign: "center", margin: 0 }}>brass = VIP seats</p>
        </div>
      </aside>

      <div className="hero-main">
        <div className="hero-top">
          <p className="hero-meta"><Plate code={e.event_id} moment={closed ? "closed" : s.seats_filled >= e.capacity ? "full" : "open"} /> Pune · {day(e.uploaded_at)} · host {e.host_email}</p>
          <div className="row">
            <button className="btn quiet" onClick={onCopy}>{copied ? "Link copied" : "Copy private link"}</button>
            {closed && <a className="btn" href={`/api/events/${token}/report`} download>Download report</a>}
          </div>
        </div>

        <div className="hero-body">
          <div>
            <div className="hero-fig">
              <span className="hero-num" aria-label={`${s.seats_filled} seats filled`}>{s.seats_filled}</span>
              <div className="hero-pills">
                <span className="pill">Cap <b>{e.capacity}</b></span>
                <span className="pill">Wait <b>{s.waiting_parties}</b></span>
                <span className="pill">Unclear <b>{s.unresolved_replies}</b></span>
                <span className="pill">Silent <b>{s.no_reply}</b></span>
                {s.failed_sends > 0 && <span className="pill pill-bad">Failed <b>{s.failed_sends}</b></span>}
              </div>
            </div>
            <div className="title-row"><h1>{e.name}</h1><Sprig id={token} /></div>
            <p className="sub" role="status" aria-live="polite">
              {closed ? <>closed {t(e.closes_at)} · final report sent</>
                : e.closes_at ? <>closes in {Math.max(0, Math.ceil((to - now) / 60_000))} minutes</>
                : <>queued · invitations going out</>}
            </p>
          </div>
          <div className="latest">
            <p className="rail-l">Latest replies</p>
            {latest.length ? latest.map((r, i) => {
              const g = v.guests.find((x) => x.id === r.guest_id);
              return (
                <div className="latest-card" key={i}>
                  <b>{g?.guest_id} · {g?.name}</b> <span className={`t-${g?.status}`}>· {g?.status.replace("_", " ").toLowerCase()}{g?.seats ? ` ${g.seats}` : ""}</span>
                  <div className="muted">“{(r.authored_text ?? "").slice(0, 48)}{(r.authored_text ?? "").length > 48 ? "…" : ""}”</div>
                </div>
              );
            }) : <div className="latest-card muted">No replies yet.</div>}
          </div>
        </div>

        <div className="tl" aria-label="Timeline">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} aria-hidden="true">
            <path d={curve(replyTimes, from, to, W, H, Math.max(v.guests.length, 1))} fill="none" stroke="var(--fern)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            {nowStop && <line x1={x(nowStop.at)} x2={x(nowStop.at)} y1="0" y2={H} stroke="var(--fern)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />}
          </svg>
          <ol className="tl-stops">
            {stops.map((p, i) => (
              <li key={i} className={p.now ? "now" : ""} style={{ left: `${(x(p.at) / W) * 100}%` }}>
                <span className="tl-label">{p.label}</span><span className="tl-val">{p.value}</span><span className="tl-note">{p.note}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
