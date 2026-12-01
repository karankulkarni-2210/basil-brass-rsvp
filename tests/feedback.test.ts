import { describe, expect, it } from "vitest";
import { applyReply, runEvent } from "@/lib/engine";
import { Correction, deidentify, previewCorrection, toParsed } from "@/lib/feedback";
import { fakeDeps, memoryStore, mkEvent, mkGuests } from "./harness";

const T0 = "2026-11-28T10:00:00.000Z";
const corr = (o: Partial<Correction>) => Correction.parse({ guest_id: "A", intent: "accept", party_size: 2, diets: [], reason: "misread", actor: "Host", ...o });

describe("host feedback loop", () => {
  it("validates: attending needs a size; diet counts fit the party", () => {
    expect(Correction.safeParse({ guest_id: "A", intent: "accept", party_size: null, diets: [], reason: "x y z", actor: "H" }).success).toBe(false);
    expect(Correction.safeParse({ guest_id: "A", intent: "accept", party_size: 1, diets: [{ label: "vegan", count: 2 }], reason: "x y z", actor: "H" }).success).toBe(false);
  });

  it("preview uses the real allocator and never writes", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, {}, T0);
    m.addEvent(mkEvent("e", "EV-FB", 3, 5, 20, T0), mkGuests("e", [["A", false], ["B", true]]));
    f.set(0); await runEvent(f.deps, "e");
    const before = await m.store.guests("e");
    const p = previewCorrection(before, 3, "e-B", corr({ guest_id: "B", party_size: 3 }), f.at(1));
    expect(p.after.total).toBe(3);
    expect(p.changed).toEqual([{ guest_code: "B", before: "NO_REPLY 0", after: "ATTENDING 3" }]);
    expect(await m.store.guests("e")).toEqual(before);
  });

  it("applied correction reseats, displaces, and a corrected decline suppresses later mail", async () => {
    const m = memoryStore(); const f = fakeDeps(m.store, {}, T0);
    m.addEvent(mkEvent("e", "EV-FB", 3, 5, 20, T0), mkGuests("e", [["A", false], ["B", true]]));
    f.set(0); await runEvent(f.deps, "e");
    const ev = await m.store.event("e");
    const g = async (id: string) => (await m.store.guests("e")).find((x) => x.id === id)!;
    await applyReply(f.deps, ev, await g("e-A"), toParsed(corr({ party_size: 2 })), f.at(1), "host");
    await applyReply(f.deps, ev, await g("e-B"), toParsed(corr({ guest_id: "B", party_size: 2 })), f.at(2), "host");
    expect([(await g("e-A")).allocation, (await g("e-B")).allocation]).toEqual(["waitlisted", "seated"]); // VIP first
    await applyReply(f.deps, ev, await g("e-B"), toParsed(corr({ guest_id: "B", intent: "decline", party_size: null })), f.at(3), "host");
    expect([(await g("e-A")).allocation, (await g("e-B")).suppressed]).toEqual(["seated", true]);
    for (let t = 3; t <= 21; t++) { f.set(t); await runEvent(f.deps, "e"); }
    expect(f.sent.filter((s) => s.to === "b@guest.qa").map((s) => s.subject)).toEqual(["[EV-FB] You're invited: QA Dinner", "[EV-FB] Thanks for letting us know"]); // the decline is acknowledged, then nothing
    expect(m.events.get("e")!.report!.text.split("\n").slice(0, 2)).toEqual(["A | ATTENDING | 2", "B | DECLINED | 0"]);
  });

  it("de-identifies names, emails and phone numbers", () => {
    expect(deidentify("Hi, Neha Joshi here (neha@x.com, +91 98765 43210). Yes, two of us.", ["Neha Joshi"]))
      .toBe("Hi, [name] [name] here ([email], [phone]). Yes, two of us.");
  });
});
