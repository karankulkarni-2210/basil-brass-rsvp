# Pre-build assessment (gtm-ops-ai-strategist, short form)

**Outcome:** after an upload, the host receives one final headcount whose seated total never exceeds capacity and matches the guests' own replies, with no staff chasing. Today about 1 event in 3 is wrong, costing ₹40–60k each (brief).

| Gate check | Verdict | Effect |
|---|---|---|
| 01 Problem real | YES: ₹40–60k loss on ~1/3 of ~15 events/month | build |
| 02 Workflow repeated | YES: same shape every event | build |
| 03 Input available | YES: XLSX contract + email replies | build |
| 04 Output valuable | YES: the headcount drives catering spend | full scope |
| 05 Impact measurable | PARTLY: no per-event error baseline in the brief | log the report vs caterer actuals |
| 06 Failure risk OK | PARTLY: a wrong parse moves seats | evidence-checked JSON, clarifier, host desk |
| 07 Judgment protected | NO for silent VIPs and the caterer | VIP escalation to host; caterer never contacted |
| 08 ROI | YES: free tiers; one avoided error pays for months | build |
| 09 Owner | YES: event host owns exceptions | host desk + escalation emails |

**The Cut:** the model never chooses a recipient, sends mail, seats a guest or touches arithmetic. It is enforced by the schema (model output is JSON facts only), code (recipients come from the workbook rows; the outbox has no caterer path), evidence substring checks, and deterministic `allocate()`/`buildReport()`.

**Kill criterion:** if more than 1 in 10 live replies needs a host correction across the first 3 events, stop and redesign the parser before more events.
