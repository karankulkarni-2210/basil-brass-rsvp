// Replays reviewed, de-identified host corrections (tests/cases/*.json) against the parser.
// "fallback" cases run the deterministic reader (always); "model" cases run Gemini only with GEMINI_API_KEY.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authoredText, fallbackParse, parseReply } from "@/lib/reply";

type Case = { id: string; mode: "fallback" | "model"; reply: string; context: object; expected: { intent: string; party_size: number | null; diets: { label: string; count: number }[] } };
const cases: Case[] = readdirSync("tests/cases").map((f) => JSON.parse(readFileSync(`tests/cases/${f}`, "utf8")));

describe("replay of host corrections", () => {
  for (const c of cases) {
    const run = c.mode === "model" && !process.env.GEMINI_API_KEY ? it.skip : it;
    run(c.id, async () => {
      const text = authoredText(c.reply);
      const r = c.mode === "fallback" ? fallbackParse(text) : await parseReply(text, c.context);
      expect(r && { intent: r.intent, party_size: r.party_size, diets: r.diets.map((d) => ({ label: d.label, count: d.count })) }).toEqual(c.expected);
    }, 60_000);
  }
});
