import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { parseWorkbook } from "@/lib/workbook";
import { authoredText } from "@/lib/reply";
import { allocate, buildReport, type SeatGuest } from "@/lib/allocate";

const G = ["guest_id", "name", "email", "vip"];
const E = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];
function book(sheets: Record<string, unknown[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}
const ev = (over: Partial<Record<string, unknown>> = {}) => [E, E.map((k) => over[k] ?? ({ event_id: "EV-77", event_name: "Board Lunch", venue_capacity: 4, host_email: "h@corp.in", reminder_gap_minutes: 3, rsvp_window_minutes: 10 } as Record<string, unknown>)[k])];

describe("workbook", () => {
  it("parses the official template", () => {
    const r = parseWorkbook(readFileSync("fixtures/BasilBrass_Input_Template.xlsx"));
    expect(r).toEqual({ ok: true, warnings: [], event: { event_id: "EV-01", event_name: "Annual Client Dinner", venue_capacity: 60, host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 },
      guests: [{ guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: true }] });
  });
  it("accepts a new workbook with reordered columns, leading zeroes, blank trailing rows", () => {
    const r = parseWorkbook(book({ Event: ev(), Guests: [["vip", "email", "guest_id", "name", "notes"], ["no", "a@x.co", "007", "Ann", ""], ["YES", "b@x.co", "002", "Bo", ""], [], []] }));
    expect(r.ok && r.guests.map((g) => [g.guest_id, g.vip])).toEqual([["007", false], ["002", true]]);
    expect(r.ok && r.event.venue_capacity).toBe(4);
  });
  const bad = (sheets: Record<string, unknown[][]>) => { const r = parseWorkbook(book(sheets)); expect(r.ok).toBe(false); return r.ok ? [] : r.issues; };
  it("reports every problem with sheet, row, column and fix", () => {
    const issues = bad({ Guests: [G, ["G1", "A", "", "Yes"], ["G1", "B", "bad@", "maybe"]], Event: ev() });
    expect(issues.map((i) => `${i.sheet}:${i.row}:${i.column}`)).toEqual(["Guests:2:email", "Guests:3:guest_id", "Guests:3:email", "Guests:3:vip"]);
    expect(issues.every((i) => i.fix)).toBe(true);
  });
  it("missing sheets, empty roster, missing host, wrong event rows, long window, corrupt file", () => {
    expect(bad({ Event: ev() })[0].problem).toMatch(/Guests sheet is missing/);
    expect(bad({ Guests: [G] })[0].problem).toMatch(/Event sheet is missing/);
    expect(bad({ Guests: [G], Event: ev() })[0].problem).toMatch(/empty/);
    const host = parseWorkbook(book({ Guests: [G, ["G1", "A", "a@x.co", "No"]], Event: ev({ host_email: "" }) }));
    expect(host.ok === false && host.hostEmail).toBeUndefined();
    expect(bad({ Guests: [G, ["G1", "A", "a@x.co", "No"]], Event: [...ev(), ev()[1]] })[0].problem).toMatch(/exactly one/);
    expect(parseWorkbook(new TextEncoder().encode("not,a,workbook")).ok).toBe(false);
  });
});

describe("reply text isolation", () => {
  it("drops quoted invitation and signature", () => {
    expect(authoredText("Actually I can't make it.\n\nOn Sat, 28 Nov 2026 Basil wrote:\n> Will you attend?\n> Yes, two of us")).toBe("Actually I can't make it.");
    expect(authoredText("Yes, just me\n-- \nNeha | Acme")).toBe("Yes, just me");
  });
});

describe("allocation invariants", () => {
  it("over random rosters: one row per guest, sum fits capacity, non-attendees zero", () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 300; n++) {
      const cap = 1 + Math.floor(rnd() * 10);
      const gs: SeatGuest[] = Array.from({ length: 1 + Math.floor(rnd() * 12) }, (_, i) => {
        const s = (["pending", "accepted", "declined", "accepted"] as const)[Math.floor(rnd() * 4)];
        return { id: `g${i}`, position: i, guest_code: `G${i}`, vip: rnd() < 0.3, state: s, party_size: s === "accepted" ? 1 + Math.floor(rnd() * 4) : null,
          diets: [{ label: "vegan", count: 1 }], first_accept_at: s === "accepted" ? new Date(1e12 + rnd() * 1e6).toISOString() : null };
      });
      const r = buildReport(gs, cap);
      expect(r.lines.map((l) => l.guest_code)).toEqual(gs.map((g) => g.guest_code));
      expect(r.total).toBe(r.lines.reduce((s, l) => s + l.seats, 0));
      expect(r.total).toBeLessThanOrEqual(cap);
      for (const l of r.lines) if (l.label !== "ATTENDING") expect(l.seats).toBe(0);
      const a = allocate(gs, cap); // a VIP is never waitlisted while a standard party holds seats it could use
      for (const v of gs.filter((g) => g.vip && a.get(g.id) === "waitlisted"))
        expect(gs.filter((g) => !g.vip && a.get(g.id) === "seated").reduce((s, g) => s + g.party_size!, 0) + (cap - r.total)).toBeLessThan(v.party_size!);
    }
  });
});

describe("workbook leniency for unseen files", () => {
  it("matches friendly headers and VIP spellings; long windows warn instead of failing", () => {
    const r = parseWorkbook(book({
      "guests ": [["Guest ID", "Guest Name", "E-mail", "VIP?"], ["A1", "Ann", "a@x.co", "Y"], ["A2", "Bo", "b@x.co", "false"], ["A3", "Cy", "c@x.co", "1"]],
      EVENT: [["Event ID", "Event Name", "Venue Capacity", "Host Email", "Reminder Gap Minutes", "RSVP Window Minutes"], ["EV-9", "Gala", 10, "h@x.co", 200, 180]],
    }));
    expect(r.ok && r.guests.map((g) => g.vip)).toEqual([true, false, true]);
    expect(r.ok && r.warnings.length).toBe(2);
  });
  it("still rejects a VIP value that means nothing", () => {
    const r = parseWorkbook(book({ Guests: [G, ["G1", "A", "a@x.co", "maybe"]], Event: ev() }));
    expect(r.ok === false && r.issues[0].column).toBe("vip");
  });
});

describe("follow-up spacing", () => {
  it("warns when the sheet's reminder gap is under the 15-minute floor", () => {
    const r = parseWorkbook(book({ Event: ev({ reminder_gap_minutes: 5, rsvp_window_minutes: 45 }), Guests: [["guest_id", "name", "email", "vip"], ["G1", "Ann", "a@x.co", "No"]] }));
    expect(r.ok && r.warnings).toEqual(["reminder_gap_minutes is 5: follow-ups are spaced at least 15 minutes apart, so reminders go out every 15 minutes."]);
  });
});

it("a gap raised to 15 that reaches the window explains itself", () => {
  const r = parseWorkbook(book({ Event: ev({ reminder_gap_minutes: 5, rsvp_window_minutes: 10 }), Guests: [["guest_id", "name", "email", "vip"], ["G1", "Ann", "a@x.co", "No"]] }));
  expect(r.ok && r.warnings[1]).toBe("Follow-ups are spaced 15 minutes apart, which is not shorter than the window (10 minutes), so no reminders will be sent.");
});
