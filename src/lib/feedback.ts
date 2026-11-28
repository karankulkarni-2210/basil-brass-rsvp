import { z } from "zod";
import { buildReport, normalizeDiet, type SeatGuest } from "./allocate";
import type { Parsed } from "./reply";

/** What a host may correct. Recipients, VIP status and capacity are never correctable here. */
export const Correction = z.object({
  guest_id: z.string().min(1).max(60),
  intent: z.enum(["accept", "decline"]),
  party_size: z.number().int().min(1).max(20).nullable(),
  diets: z.array(z.object({ label: z.string().trim().min(1).max(60), count: z.number().int().min(1).max(20) })).max(10),
  reason: z.string().trim().min(3).max(500),
  actor: z.string().trim().min(1).max(80),
}).refine((c) => c.intent === "decline" || c.party_size !== null, { message: "Attending needs a party size." })
  .refine((c) => c.diets.every((d) => !c.party_size || d.count <= c.party_size), { message: "A diet count can't exceed the party size." });
export type Correction = z.infer<typeof Correction>;

export function toParsed(c: Correction): Parsed {
  return {
    intent: c.intent, party_size: c.intent === "accept" ? c.party_size : null,
    diets: c.intent === "accept" ? c.diets.map((d) => ({ label: normalizeDiet(d.label), count: d.count, evidence: "host correction" })) : [],
    no_requirements: c.intent === "accept" && c.diets.length === 0, evidence: "host correction", source: "rule",
  };
}

/** Same allocator as close: the report this correction would produce, before and after. */
export function previewCorrection(guests: SeatGuest[], capacity: number, guestId: string, c: Correction, at: string) {
  const before = buildReport(guests, capacity);
  const patched = guests.map((g) => g.id !== guestId ? g : c.intent === "decline"
    ? { ...g, state: "declined" as const }
    : { ...g, state: "accepted" as const, party_size: c.party_size, diets: toParsed(c).diets, first_accept_at: g.first_accept_at ?? at });
  const after = buildReport(patched, capacity);
  const changed = after.lines.filter((l, i) => l.label !== before.lines[i].label || l.seats !== before.lines[i].seats)
    .map((l) => ({ guest_code: l.guest_code, before: `${before.lines.find((b) => b.guest_code === l.guest_code)!.label} ${before.lines.find((b) => b.guest_code === l.guest_code)!.seats}`, after: `${l.label} ${l.seats}` }));
  return { before: { total: before.total, diets: before.diets }, after: { total: after.total, diets: after.diets }, changed, beforeText: before.text, afterText: after.text };
}

/** Strips names, emails and phone numbers so a reply can become a committed regression case. */
export function deidentify(text: string, names: string[]): string {
  let t = text.replace(/[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[a-z]{2,}/gi, "[email]").replace(/\+?\d[\d\s-]{7,}\d/g, "[phone]");
  for (const n of names.flatMap((x) => x.split(/\s+/)).filter((p) => p.length > 2))
    t = t.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "[name]");
  return t;
}
