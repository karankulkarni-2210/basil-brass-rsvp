// Deterministic seating and the closing report. No AI touches this arithmetic.
export type Diet = { label: string; count: number; evidence?: string };
export type SeatGuest = {
  id: string;
  position: number;
  guest_code: string;
  vip: boolean;
  state: "pending" | "clarifying" | "accepted" | "declined";
  party_size: number | null;
  diets: Diet[];
  first_accept_at: string | null;
};

/** VIPs first, then first definitive acceptance, then roster order. A party that does not fit is
 *  waitlisted whole and the next fitting party is considered (README decision D5). */
export function allocate(guests: SeatGuest[], capacity: number): Map<string, "seated" | "waitlisted"> {
  const ranked = guests
    .filter((g) => g.state === "accepted" && (g.party_size ?? 0) > 0)
    .sort((a, b) =>
      Number(b.vip) - Number(a.vip) ||
      (a.first_accept_at ?? "").localeCompare(b.first_accept_at ?? "") ||
      a.position - b.position);
  const out = new Map<string, "seated" | "waitlisted">();
  let free = capacity;
  for (const g of ranked) {
    const n = g.party_size!;
    if (n <= free) { out.set(g.id, "seated"); free -= n; } else out.set(g.id, "waitlisted");
  }
  return out;
}

export type Label = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";
export type Report = {
  lines: { guest_code: string; label: Label; seats: number }[];
  total: number;
  diets: [string, number][];
  text: string;
};

export function labelFor(g: SeatGuest, alloc?: "seated" | "waitlisted"): Label {
  if (g.state === "pending") return "NO_REPLY";
  if (g.state === "accepted") return alloc === "seated" ? "ATTENDING" : "WAITLISTED";
  return "DECLINED"; // declined, opt-out, unresolved clarification
}

const DIET_ALIASES: Record<string, string> = {
  "gluten free": "gluten-free", "gluten-free": "gluten-free", "coeliac": "gluten-free", "celiac": "gluten-free",
  "vegan": "vegan", "vegetarian": "vegetarian", "veg": "vegetarian", "jain": "jain", "halal": "halal",
  "dairy free": "dairy-free", "dairy-free": "dairy-free", "lactose intolerant": "lactose intolerance",
  "peanut allergy": "peanut allergy", "nut allergy": "nut allergy", "tree nut allergy": "tree nut allergy",
};
export function normalizeDiet(label: string): string {
  const k = label.toLowerCase().replace(/[_\s]+/g, " ").trim();
  return DIET_ALIASES[k] ?? k;
}

/** Builds the immutable closing report. `guests` must be in roster order. */
export function buildReport(guests: SeatGuest[], capacity: number): Report {
  const alloc = allocate(guests, capacity);
  const diets = new Map<string, number>();
  const lines = [...guests].sort((a, b) => a.position - b.position).map((g) => {
    const label = labelFor(g, alloc.get(g.id));
    const seats = label === "ATTENDING" ? g.party_size! : 0;
    if (seats) for (const d of g.diets) diets.set(normalizeDiet(d.label), (diets.get(normalizeDiet(d.label)) ?? 0) + Math.min(d.count, seats));
    return { guest_code: g.guest_code, label, seats };
  });
  const total = lines.reduce((s, l) => s + l.seats, 0);
  const dietList = [...diets].filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b));
  const text = [
    ...lines.map((l) => `${l.guest_code} | ${l.label} | ${l.seats}`),
    "",
    `Total headcount: ${total}`,
    "",
    "Dietary requirements:",
    ...(dietList.length ? dietList.map(([k, n]) => `${k[0].toUpperCase()}${k.slice(1)}: ${n}`) : ["None recorded"]),
    "",
  ].join("\n");
  return { lines, total, diets: dietList, text };
}
