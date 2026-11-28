import Upload from "./upload";

export default function Home() {
  return (
    <main className="grid2">
      <section className="card" aria-labelledby="up">
        <h1 id="up">Upload a guest list</h1>
        <p className="muted">
          One .xlsx per event, with a <b>Guests</b> sheet and an <b>Event</b> sheet.
          Uploading checks the whole file first. If it is valid, every guest is emailed straight away;
          if not, nothing is sent and you see exactly what to fix.
        </p>
        <Upload />
      </section>
      <aside className="card small" aria-labelledby="what">
        <h2 id="what">What happens next</h2>
        <ol>
          <li>Each guest gets one invitation asking about attendance, companions and dietary needs.</li>
          <li>Guests reply in their own words. Silent guests get up to two reminders.</li>
          <li>Unclear replies get one clarifying question. Seats go to VIPs first, then by reply time; others are waitlisted and told.</li>
          <li>When the window closes, the host gets one <b>Final headcount</b> email and a separate <b>ESCALATION</b> for each silent VIP.</li>
        </ol>
        <p className="muted">The system emails guests and the host only. It never contacts the caterer.</p>
        <p className="muted">API: <code>POST /api/events</code> with multipart field <code>file</code>. See the README.</p>
      </aside>
    </main>
  );
}
