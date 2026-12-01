import * as XLSX from "xlsx";

export type GuestRow = { guest_id: string; name: string; email: string; vip: boolean };
export type EventRow = {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
};
export type Issue = { sheet: string; row?: number; column?: string; problem: string; fix: string };
export type ParseResult =
  | { ok: true; event: EventRow; guests: GuestRow[]; warnings: string[] }
  | { ok: false; issues: Issue[]; hostEmail?: string; eventCode?: string };

// Policy (README "Decisions"): the owner expects closure within two hours; longer windows run, with a warning.
export const MAX_WINDOW_MINUTES = 120;
/** Follow-ups never come sooner than this after the invite (or the previous follow-up), whatever the sheet says. */
export const MIN_GAP_MINUTES = 15;
// "Guest ID", "guest-id", "GUEST_ID" and "guest_id" are the same column.
const ALIAS: Record<string, string> = { e_mail: "email", email_address: "email", guest_name: "name", full_name: "name", is_vip: "vip", id: "guest_id" };
const key = (h: string) => { const k = h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""); return ALIAS[k] ?? k; };
const VIP: Record<string, boolean> = { yes: true, y: true, true: true, "1": true, no: false, n: false, false: false, "0": false };
export const EMAIL_RE = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[A-Za-z]{2,}$/;

const GUEST_COLS = ["guest_id", "name", "email", "vip"] as const;
const EVENT_COLS = [
  "event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes",
] as const;

type Table = { rows: { excelRow: number; cells: Record<string, string> }[]; missing: string[] };

function readSheet(wb: XLSX.WorkBook, name: string, cols: readonly string[]): Table | null {
  const actual = wb.SheetNames.find((n) => key(n) === key(name));
  if (!actual) return null;
  const ws = wb.Sheets[actual];
  const start = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.r : 0;
  // raw:false keeps the displayed text, so IDs like 007 keep their leading zeroes.
  const grid = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: true });
  const header = (grid[0] ?? []).map((h) => key(String(h)));
  const idx = Object.fromEntries(cols.map((c) => [c, header.indexOf(c)]));
  const rows = grid.slice(1).flatMap((r, i) => {
    const cells = Object.fromEntries(cols.map((c) => [c, idx[c] >= 0 ? String(r[idx[c]] ?? "").trim() : ""]));
    return r.every((v) => String(v).trim() === "") ? [] : [{ excelRow: start + i + 2, cells }];
  });
  return { rows, missing: cols.filter((c) => idx[c] < 0) };
}

const posInt = (s: string) => (/^\d+$/.test(s) && Number(s) > 0 ? Number(s) : null);

export function parseWorkbook(buf: ArrayBuffer | Uint8Array): ParseResult {
  let wb: XLSX.WorkBook;
  try {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("not a zip"); // .xlsx is a zip container
    wb = XLSX.read(bytes, { type: "array" });
  } catch {
    return { ok: false, issues: [{ sheet: "(file)", problem: "The file is not a readable .xlsx workbook.", fix: "Save the guest list as an Excel .xlsx file using the template and upload it again." }] };
  }
  const issues: Issue[] = [];
  const warnings: string[] = [];
  const g = readSheet(wb, "Guests", GUEST_COLS);
  const e = readSheet(wb, "Event", EVENT_COLS);
  if (!g) issues.push({ sheet: "Guests", problem: "The Guests sheet is missing.", fix: "Add a sheet named Guests with columns guest_id, name, email, vip." });
  if (!e) issues.push({ sheet: "Event", problem: "The Event sheet is missing.", fix: "Add a sheet named Event with columns " + EVENT_COLS.join(", ") + "." });
  for (const [t, sheet] of [[g, "Guests"], [e, "Event"]] as const)
    for (const c of t?.missing ?? []) issues.push({ sheet, row: 1, column: c, problem: `Column ${c} is missing.`, fix: `Add a header cell named ${c} in row 1.` });

  // Event sheet
  let event: EventRow | undefined;
  let hostEmail: string | undefined, eventCode: string | undefined;
  if (e && !e.missing.length) {
    if (e.rows.length !== 1) {
      issues.push({ sheet: "Event", problem: `The Event sheet must have exactly one event row; found ${e.rows.length}.`, fix: "Keep one row of event details under the header." });
    }
    const r = e.rows[0];
    if (r) {
      const c = r.cells, row = r.excelRow;
      const need = (col: string, ok: boolean, problem: string, fix: string) => { if (!ok) issues.push({ sheet: "Event", row, column: col, problem, fix }); };
      need("event_id", !!c.event_id, "event_id is empty.", "Enter the event ID, for example EV-01.");
      need("event_name", !!c.event_name, "event_name is empty.", "Enter the event name.");
      need("host_email", !!c.host_email, "host_email is empty.", "Enter the host's email address.");
      if (c.host_email) need("host_email", EMAIL_RE.test(c.host_email), `"${c.host_email}" is not a valid email address.`, "Correct the host's email address.");
      const cap = posInt(c.venue_capacity), gap = posInt(c.reminder_gap_minutes), win = posInt(c.rsvp_window_minutes);
      need("venue_capacity", cap !== null, `venue_capacity "${c.venue_capacity}" is not a whole number above 0.`, "Enter the number of seats, e.g. 60.");
      need("reminder_gap_minutes", gap !== null, `reminder_gap_minutes "${c.reminder_gap_minutes}" is not a whole number above 0.`, "Enter minutes between reminders, e.g. 15.");
      need("rsvp_window_minutes", win !== null, `rsvp_window_minutes "${c.rsvp_window_minutes}" is not a whole number above 0.`, "Enter minutes from the first email to close, e.g. 45.");
      if (win !== null && win > MAX_WINDOW_MINUTES)
        warnings.push(`rsvp_window_minutes is ${win}: replies close later than the ${MAX_WINDOW_MINUTES} minutes the owner expects. The event runs as uploaded.`);
      if (gap !== null && gap < MIN_GAP_MINUTES) warnings.push(`reminder_gap_minutes is ${gap}: follow-ups are spaced at least ${MIN_GAP_MINUTES} minutes apart, so reminders go out every ${MIN_GAP_MINUTES} minutes.`);
      if (win !== null && gap !== null && Math.max(gap, MIN_GAP_MINUTES) >= win) warnings.push(`Follow-ups are spaced ${Math.max(gap, MIN_GAP_MINUTES)} minutes apart, which is not shorter than the window (${win} minutes), so no reminders will be sent.`);
      if (c.event_id) eventCode = c.event_id;
      if (c.host_email && EMAIL_RE.test(c.host_email)) hostEmail = c.host_email;
      if (e.rows.length === 1 && cap && gap && win && c.event_id && c.event_name && hostEmail)
        event = { event_id: c.event_id, event_name: c.event_name, venue_capacity: cap, host_email: hostEmail, reminder_gap_minutes: gap, rsvp_window_minutes: win };
    }
  }

  // Guests sheet
  const guests: GuestRow[] = [];
  if (g && !g.missing.length) {
    if (!g.rows.length) issues.push({ sheet: "Guests", problem: "The guest list is empty.", fix: "Add at least one guest row under the header." });
    const seen = new Map<string, number>();
    for (const { excelRow: row, cells: c } of g.rows) {
      const bad = (column: string, problem: string, fix: string) => issues.push({ sheet: "Guests", row, column, problem, fix });
      if (!c.guest_id) bad("guest_id", "guest_id is empty.", "Give every guest a unique ID.");
      else if (seen.has(c.guest_id)) bad("guest_id", `Duplicate guest_id ${c.guest_id} (also in row ${seen.get(c.guest_id)}).`, "Give each guest a different ID.");
      else seen.set(c.guest_id, row);
      if (!c.name) bad("name", "name is empty.", "Enter the guest's name.");
      if (!c.email) bad("email", "email is empty.", "Enter the guest's email address.");
      else if (!EMAIL_RE.test(c.email)) bad("email", `"${c.email}" is not a valid email address.`, "Correct the email address.");
      const vip = VIP[c.vip.trim().toLowerCase()];
      if (vip === undefined) bad("vip", `vip is "${c.vip}"; it must be Yes or No.`, "Enter Yes or No.");
      guests.push({ guest_id: c.guest_id, name: c.name, email: c.email, vip: vip === true });
    }
  }

  if (issues.length || !event) return { ok: false, issues, hostEmail, eventCode };
  return { ok: true, event, guests, warnings };
}
