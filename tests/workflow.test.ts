import { describe, expect, it } from "vitest";
import { runEvent } from "@/lib/engine";
import { fakeDeps, memoryStore, mkEvent, mkGuests } from "./harness";

const T0 = "2026-11-28T10:00:00.000Z";
const acc = (party_size: number, evidence: string, diets: { label: string; count: number; evidence: string }[] = [], no_requirements = false) =>
  ({ intent: "accept" as const, party_size, diets, no_requirements, evidence });
const FIX = {
  "My partner and I will come; we're both vegan.": acc(2, "My partner and I will come", [{ label: "vegan", count: 2, evidence: "we're both vegan" }]),
  "I'm coming alone, gluten-free please.": acc(1, "I'm coming alone", [{ label: "gluten-free", count: 1, evidence: "gluten-free" }]),
  "My wife and I will attend; she has a peanut allergy. None for me.": acc(2, "My wife and I will attend", [{ label: "peanut allergy", count: 1, evidence: "she has a peanut allergy" }]),
  "Maybe, let me check.": { intent: "tentative" as const, party_size: null, diets: [], no_requirements: false, evidence: "Maybe" },
  "Still unsure, sorry.": { intent: "tentative" as const, party_size: null, diets: [], no_requirements: false, evidence: "Still unsure" },
  "Yes, just me.": acc(1, "Yes, just me"),
  "Sorry, I can't make it.": { intent: "decline" as const, party_size: null, diets: [], no_requirements: false, evidence: "I can't make it" },
  "Stop emailing me.": { intent: "opt_out" as const, party_size: null, diets: [], no_requirements: false, evidence: "Stop emailing me" },
  "We'll be there!": { intent: "accept" as const, party_size: null, diets: [], no_requirements: false, evidence: "We'll be there" },
};

// Independent closing oracle from the build brief (synthetic data).
async function evqa() {
  const m = memoryStore();
  const f = fakeDeps(m.store, FIX, T0);
  m.addEvent(mkEvent("e1", "EV-QA", 3, 5, 20, T0), mkGuests("e1", [["A", false], ["B", false], ["C", true], ["D", true], ["E", false]]));
  const tick = async (min: number) => { f.set(min); await runEvent(f.deps, "e1"); };
  await tick(0);
  m.receive("e1", "A", "My partner and I will come; we're both vegan.", f.at(1)); await tick(1);
  m.receive("e1", "B", "I'm coming alone, gluten-free please.", f.at(2)); await tick(2);
  m.receive("e1", "C", "My wife and I will attend; she has a peanut allergy. None for me.", f.at(3)); await tick(3);
  m.receive("e1", "E", "Can't attend. Please don't email me again.", f.at(4)); await tick(4);
  for (const t of [5, 10, 15, 20]) await tick(t);
  return { m, f, tick };
}

describe("EV-QA closing oracle", () => {
  it("produces the literal guest block, totals and diets", async () => {
    const { m } = await evqa();
    const r = m.events.get("e1")!.report!;
    expect(r.text.split("\n").slice(0, 5)).toEqual(["A | WAITLISTED | 0", "B | ATTENDING | 1", "C | ATTENDING | 2", "D | NO_REPLY | 0", "E | DECLINED | 0"]);
    expect(r.total).toBe(3);
    expect(Object.fromEntries(r.diets)).toEqual({ "gluten-free": 1, "peanut allergy": 1 });
  });

  it("sends exactly the right mail", async () => {
    const { f } = await evqa();
    const to = (addr: string) => f.sent.filter((s) => s.to === addr);
    expect(to("d@guest.qa").map((s) => s.subject)).toEqual([
      "[EV-QA] You're invited: QA Dinner", "[EV-QA] Reminder: will you join us at QA Dinner?"]); // gap 5 -> 15; 30 is past the 20-minute close
    expect(to("e@guest.qa")).toHaveLength(1); // invite only, nothing after decline
    expect(to("a@guest.qa").map((s) => s.subject)).toEqual(["[EV-QA] You're invited: QA Dinner", "[EV-QA] You're confirmed: QA Dinner", "[EV-QA] You're on the waitlist"]);
    expect(to("b@guest.qa").map((s) => s.subject)).toEqual(["[EV-QA] You're invited: QA Dinner", "[EV-QA] You're confirmed: QA Dinner"]);
    expect(to("c@guest.qa").map((s) => s.subject)).toEqual(["[EV-QA] You're invited: QA Dinner", "[EV-QA] You're confirmed: QA Dinner"]);
    expect(to("c@guest.qa")[1].text).toContain("party of 2 is confirmed");
    expect(to("c@guest.qa")[1].text).toContain("peanut allergy (1)");
    expect(to("host@qa.co").map((s) => s.subject).sort()).toEqual(["[EV-QA] ESCALATION [D]", "[EV-QA] Final headcount"]);
    expect(f.sent.every((s) => s.subject.startsWith("[EV-QA] "))).toBe(true);
  });

  it("acknowledges a plain decline once, then sends nothing more", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("e2", "EV-DC", 3, 5, 20, T0), mkGuests("e2", [["A", false]]));
    f.set(0); await runEvent(f.deps, "e2");
    m.receive("e2", "A", "Sorry, I can't make it.", f.at(1));
    for (const t of [1, 5, 10, 15, 20]) { f.set(t); await runEvent(f.deps, "e2"); }
    expect(f.sent.filter((s) => s.to === "a@guest.qa").map((s) => s.subject)).toEqual(["[EV-DC] You're invited: QA Dinner", "[EV-DC] Thanks for letting us know"]);
  });

  it("a decliner who changes their mind is confirmed; an opt-out stays muted across later replies", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("e3", "EV-CM", 5, 5, 20, T0), mkGuests("e3", [["A", false], ["B", false]]));
    f.set(0); await runEvent(f.deps, "e3");
    m.receive("e3", "A", "Sorry, I can't make it.", f.at(1)); m.receive("e3", "B", "Stop emailing me.", f.at(1));
    f.set(1); await runEvent(f.deps, "e3");
    m.receive("e3", "A", "Yes, just me.", f.at(2), "a2"); m.receive("e3", "B", "Yes, just me.", f.at(2), "b2");
    f.set(2); await runEvent(f.deps, "e3");
    m.receive("e3", "B", "I'm coming alone, gluten-free please.", f.at(3), "b3");
    for (const t of [3, 5, 10, 15, 20]) { f.set(t); await runEvent(f.deps, "e3"); }
    expect(f.sent.filter((s) => s.to === "a@guest.qa").map((s) => s.subject)).toEqual(["[EV-CM] You're invited: QA Dinner", "[EV-CM] Thanks for letting us know", "[EV-CM] You're confirmed: QA Dinner"]);
    expect(f.sent.filter((s) => s.to === "b@guest.qa").map((s) => s.subject)).toEqual(["[EV-CM] You're invited: QA Dinner"]);
  });

  it("replaying the close job and the last webhook changes nothing", async () => {
    const { m, f, tick } = await evqa();
    const before = { n: f.sent.length, report: m.events.get("e1")!.report };
    for (const j of m.jobs) if (j.kind === "close" || j.kind === "final") j.status = "pending";
    m.receive("e1", "E", "Can't attend. Please don't email me again.", f.at(4), "m4"); // same provider email id
    await tick(25);
    expect(f.sent.length).toBe(before.n);
    expect(m.events.get("e1")!.report).toEqual(before.report);
  });
});

describe("clarification and silence", () => {
  const run = async (replies: [number, string][], gap = 5, window = 30) => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("e2", "EV-C", 10, gap, window, T0), mkGuests("e2", [["X", false]]));
    f.set(0); await runEvent(f.deps, "e2");
    for (const [t, text] of replies) { m.receive("e2", "X", text, f.at(t)); f.set(t); await runEvent(f.deps, "e2"); }
    for (let t = 0; t <= window + 1; t++) { f.set(t); await runEvent(f.deps, "e2"); }
    return { m, f, line: m.events.get("e2")!.report!.lines[0] };
  };
  it("maybe then still unsure: one clarifier, zero seats, no reminders after", async () => {
    const { f, line } = await run([[1, "Maybe, let me check."], [3, "Still unsure, sorry."]]);
    const subj = f.sent.filter((s) => s.to === "x@guest.qa").map((s) => s.subject);
    expect(subj.filter((s) => s.includes("quick question"))).toHaveLength(1);
    expect(subj.filter((s) => s.includes("Reminder"))).toHaveLength(0);
    expect(line).toEqual({ guest_code: "X", label: "DECLINED", seats: 0 });
  });
  it("maybe then yes just me: one seat", async () => {
    const { line } = await run([[1, "Maybe, let me check."], [3, "Yes, just me."]]);
    expect(line).toEqual({ guest_code: "X", label: "ATTENDING", seats: 1 });
  });
  it("'we' without a number asks for party size, unanswered counts zero", async () => {
    const { f, line } = await run([[1, "We'll be there!"]]);
    expect(f.sent.some((s) => s.text.includes("how many people will attend in total"))).toBe(false);
    expect(f.sent.some((s) => s.text.includes("How many people will attend in total"))).toBe(true);
    expect(line.label).toBe("DECLINED");
  });
  it("gap equal to window: no reminders, NO_REPLY", async () => {
    const { f, line } = await run([], 20, 20);
    expect(f.sent.filter((s) => s.subject.includes("Reminder"))).toHaveLength(0);
    expect(line.label).toBe("NO_REPLY");
  });
  it("silence never becomes acceptance; at most two reminders", async () => {
    const { f, line } = await run([], 5, 60);
    const due = f.sent.filter((s) => s.subject.includes("Reminder")).map((s) => s.at);
    expect(due).toEqual([f.at(15), f.at(30)]); // a 5-minute gap in the sheet is raised to 15
    expect(f.sent.filter((s) => s.subject.includes("Reminder"))).toHaveLength(2);
    expect(line).toEqual({ guest_code: "X", label: "NO_REPLY", seats: 0 });
  });
});

describe("failures and isolation", () => {
  it("provider outage: final sent once after recovery, never marked sent while failing", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("e3", "EV-F", 5, 50, 10, T0), mkGuests("e3", [["Y", false]]));
    f.set(0); await runEvent(f.deps, "e3");
    f.setMailFailing(true); f.set(10); await runEvent(f.deps, "e3");
    const fin = m.jobs.find((j) => j.kind === "final")!;
    expect(fin.status).toBe("pending"); expect(fin.last_error).toMatch(/provider down/);
    f.setMailFailing(false); f.set(20); await runEvent(f.deps, "e3"); await runEvent(f.deps, "e3");
    expect(f.sent.filter((s) => s.subject === "[EV-F] Final headcount")).toHaveLength(1);
  });
  it("two events with the same display ID stay isolated", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("a", "EV-01", 5, 5, 10, T0), mkGuests("a", [["G001", false]]));
    m.addEvent(mkEvent("b", "EV-01", 5, 5, 10, T0), mkGuests("b", [["G001", false]]));
    f.set(0); await runEvent(f.deps, "a"); await runEvent(f.deps, "b");
    m.receive("a", "G001", "Yes, just me.", f.at(1));
    for (const t of [1, 10]) { f.set(t); await runEvent(f.deps, "a"); await runEvent(f.deps, "b"); }
    expect(m.events.get("a")!.report!.lines[0].label).toBe("ATTENDING");
    expect(m.events.get("b")!.report!.lines[0].label).toBe("NO_REPLY");
  });
  it("late reply keeps the original closure", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("e4", "EV-L", 5, 50, 10, T0), mkGuests("e4", [["Z", false]]));
    for (const t of [0, 10]) { f.set(t); await runEvent(f.deps, "e4"); }
    const report = m.events.get("e4")!.report;
    m.receive("e4", "Z", "Yes, just me.", f.at(11)); f.set(11); await runEvent(f.deps, "e4");
    expect(m.events.get("e4")!.report).toEqual(report);
    expect(m.inbound[0].status).toBe("late");
  });
  it("stop arriving while a reminder is due: zero later contact", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    m.addEvent(mkEvent("e5", "EV-S", 5, 5, 20, T0), mkGuests("e5", [["S", false]]));
    f.set(0); await runEvent(f.deps, "e5");
    m.receive("e5", "S", "STOP", f.at(5)); // arrives at the reminder instant; replies are processed first
    for (let t = 5; t <= 21; t++) { f.set(t); await runEvent(f.deps, "e5"); }
    expect(f.sent.filter((s) => s.to === "s@guest.qa")).toHaveLength(1);
  });
});

describe("reserved example addresses", () => {
  it("are marked not sent, never failed, and the workflow still closes", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, FIX, T0);
    const gs = mkGuests("r", [["G001", false]]); gs[0].email = "neha.joshi@example.com";
    m.addEvent({ ...mkEvent("r", "EV-01", 60, 15, 45, T0), host_email: "host@example.com" }, gs);
    for (const t of [0, 45]) { f.set(t); await runEvent(f.deps, "r"); }
    expect(f.sent).toHaveLength(0);
    expect(m.jobs.filter((j) => ["invite", "final"].includes(j.kind)).map((j) => [j.status, j.last_error])).toEqual([
      ["skipped", "Not sent: reserved example address"], ["skipped", "Not sent: reserved example address"]]);
    expect(m.events.get("r")!.report!.text.startsWith("G001 | NO_REPLY | 0")).toBe(true);
  });
});
