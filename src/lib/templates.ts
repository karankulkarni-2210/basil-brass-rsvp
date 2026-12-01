import type { Report } from "./allocate";

type E = { event_code: string; event_name: string; closes_at: string | null };
type Gst = { name: string; guest_code: string; email: string; party_size: number | null; diets?: { label: string; count: number }[] };

export const ist = (t: string | null) =>
  t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" : "-";
const tag = (e: E) => `[${e.event_code}]`;
const first = (g: Gst) => g.name.split(/\s+/)[0] || g.name;
const sign = "\n\nBasil & Brass Events";

export const invite = (e: E, g: Gst) => ({
  subject: `${tag(e)} You're invited: ${e.event_name}`,
  text: `Dear ${first(g)},

You're invited to ${e.event_name}. Please reply to this email in your own words and tell us:

1. Will you attend?
2. Are you bringing anyone? If so, how many people in total, including you?
3. Any dietary requirements for you or your guests? (Say "none" if there are none.)

Replies close at ${ist(e.closes_at)}.${sign}`,
});

export const reminder = (e: E, g: Gst) => ({
  subject: `${tag(e)} Reminder: will you join us at ${e.event_name}?`,
  text: `Dear ${first(g)},

We haven't heard from you yet. Just reply to this email: are you attending, how many people in total (including you), and any dietary requirements?

Replies close at ${ist(e.closes_at)}.${sign}`,
});

export const clarify = (e: E, g: Gst, missing: "attendance" | "party_size") => ({
  subject: `${tag(e)} One quick question about your RSVP`,
  text: `Dear ${first(g)},

Thank you for your reply. ${missing === "party_size"
    ? "How many people will attend in total, including you?"
    : "Could you confirm: will you attend, yes or no?"}

If we don't receive a clear answer by ${ist(e.closes_at)}, we will count you as not attending.${sign}`,
});

export const waitlist = (e: E, g: Gst) => ({
  subject: `${tag(e)} You're on the waitlist`,
  text: `Dear ${first(g)},

Thank you for replying. The venue is currently full, so your party of ${g.party_size} is on the waitlist and your seats are not confirmed.

If seats open up before replies close at ${ist(e.closes_at)}, we will email you.${sign}`,
});

export const seat = (e: E, g: Gst) => ({
  subject: `${tag(e)} Update: seats are now available for you`,
  text: `Dear ${first(g)},

Seats have opened up, and your party of ${g.party_size} is now included. Final numbers are fixed when replies close at ${ist(e.closes_at)}.${sign}`,
});

export const confirm = (e: E, g: Gst) => ({
  subject: `${tag(e)} You're confirmed: ${e.event_name}`,
  text: `Dear ${first(g)},

Thank you for your reply. Your party of ${g.party_size} is confirmed for ${e.event_name}.

Dietary requirements we noted: ${g.diets?.length ? g.diets.map((d) => `${d.label} (${d.count})`).join(", ") : "none"}.

If anything changes, just reply to this email before replies close at ${ist(e.closes_at)}.${sign}`,
});

export const declined = (e: E, g: Gst) => ({
  subject: `${tag(e)} Thanks for letting us know`,
  text: `Dear ${first(g)},

Thank you for your reply. We've noted that you won't be attending ${e.event_name}, and we won't send you any more reminders.

If your plans change, just reply to this email before ${ist(e.closes_at)}.${sign}`,
});

export const final = (e: E, r: Report) => ({ subject: `${tag(e)} Final headcount`, text: r.text });

export const escalation = (e: E, g: Gst) => ({
  subject: `${tag(e)} ESCALATION [${g.guest_code}]`,
  text: `VIP guest ${g.name} (${g.guest_code}, ${g.email}) did not reply before replies closed.

They are not counted in the final headcount. Following up with them is your call.${sign}`,
});

export const validation = (code: string, issues: { sheet: string; row?: number; column?: string; problem: string; fix: string }[]) => ({
  subject: `[${code}] Guest list not accepted: no emails were sent`,
  text: `Your guest list upload could not be accepted, and no guest was emailed.

${issues.map((i) => `- ${i.sheet}${i.row ? ` row ${i.row}` : ""}${i.column ? `, ${i.column}` : ""}: ${i.problem} Fix: ${i.fix}`).join("\n")}

Correct the file and upload it again.${sign}`,
});
