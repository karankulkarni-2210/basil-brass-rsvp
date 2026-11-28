"use client";
import { useRef, useState } from "react";

type Issue = { sheet: string; row?: number; column?: string; problem: string; fix: string };

export default function Upload() {
  const [busy, setBusy] = useState<"" | "upload" | "sample">("");
  const [errors, setErrors] = useState<Issue[] | null>(null);
  const [hostNotified, setHostNotified] = useState(false);
  const submission = useRef(""); // same attempt never double-invites
  const errRef = useRef<HTMLDivElement>(null);

  async function submit(fd: FormData, kind: "upload" | "sample") {
    setBusy(kind); setErrors(null);
    submission.current ||= crypto.randomUUID();
    fd.set("submission_id", submission.current + (kind === "sample" ? "-s" : ""));
    try {
      const res = await fetch("/api/events", { method: "POST", body: fd });
      const body = await res.json();
      if (body.ok) { location.assign(body.status_url.replace(/^https?:\/\/[^/]+/, "")); return; }
      setErrors(body.errors ?? [{ sheet: "(server)", problem: "Upload failed.", fix: "Try again." }]);
      setHostNotified(!!body.host_notified);
      submission.current = crypto.randomUUID(); // a corrected file is a new attempt
      setTimeout(() => errRef.current?.focus(), 0);
    } catch {
      setErrors([{ sheet: "(network)", problem: "Could not reach the server.", fix: "Check your connection and try again." }]);
    }
    setBusy("");
  }

  return (
    <>
      <form action="/api/events" method="post" encType="multipart/form-data"
        onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget), "upload"); }}>
        <label htmlFor="file">Guest list (.xlsx)</label>
        <input id="file" name="file" type="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-describedby="file-help" />
        <p id="file-help" className="small muted">Use the <a href="/BasilBrass_Input_Template.xlsx" download>original template</a>. Column order does not matter; names do.</p>
        <div className="row">
          <button className="btn" type="submit" disabled={!!busy}>{busy === "upload" ? "Checking and starting…" : "Upload guest list"}</button>
          <a className="btn quiet" href="/BasilBrass_Input_Template.xlsx" download>Download template</a>
        </div>
      </form>
      <div aria-live="polite">
        {errors && (
          <div className="errors" ref={errRef} tabIndex={-1}>
            <b>Nothing was sent to guests. Fix {errors.length === 1 ? "this" : `these ${errors.length} problems`} and upload again:</b>
            <ul>
              {errors.map((i, n) => (
                <li key={n}><b>{i.sheet}{i.row ? ` · row ${i.row}` : ""}{i.column ? ` · ${i.column}` : ""}:</b> {i.problem} <span className="muted">Fix: {i.fix}</span></li>
              ))}
            </ul>
            {hostNotified && <p className="small">The host named in the file has been emailed the same list.</p>}
          </div>
        )}
      </div>
      <hr style={{ border: 0, borderTop: "1px solid var(--line)", margin: "24px 0" }} />
      <p className="small muted">Just looking? A sample event uses the template with <b>simulated mail</b>: nothing is delivered, and you can type guest replies yourself.</p>
      <button className="btn secondary" type="button" disabled={!!busy} onClick={() => { const fd = new FormData(); fd.set("sample", "1"); submit(fd, "sample"); }}>
        {busy === "sample" ? "Creating sample…" : "Try a sample event"}
      </button>
    </>
  );
}
