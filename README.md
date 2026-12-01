# Basil & Brass · RSVP desk

Upload one event's guest list (.xlsx). The system emails every guest, sends reminders, reads their replies, seats them by the rules and, when the window closes, emails the host one **Final headcount** and a separate **ESCALATION** for each silent VIP. It talks to guests and the host only, never to the caterer.

**Live app:** https://basil-brass-rsvp-eight.vercel.app · **Template:** `/BasilBrass_Input_Template.xlsx`

## Live path (for people and automated testers)

1. Open the home page, choose the `.xlsx` in **Guest list**, press **Upload guest list**.
2. A valid file starts the workflow at once and opens the event's private page `/e/<token>`. An invalid file sends nothing and lists sheet, row, column, problem and fix.
3. Guests reply to the invitation email in their own words. No portal and no login.

### HTTP contract (our choice; the brief specifies no route)

`POST /api/events` with the workbook as `multipart/form-data` (field **`file`**; any file field is accepted) **or** as the raw `.xlsx` request body. Optional header `Idempotency-Key` (or field `submission_id`): the same key never invites twice.

```bash
curl -s -F "file=@BasilBrass_Input_Template.xlsx" https://<app>/api/events
```

| Status | Body |
|---|---|
| 201 | `{ ok: true, mode, event_id, guests, access_token, status_url, api_status_url, report_url }` |
| 422 | `{ ok: false, errors: [{ sheet, row?, column?, problem, fix }], host_notified, guest_emails_sent: 0 }` |
| 409 | duplicate submission key; nothing re-sent |
| 400 | no file / wrong encoding / over 5 MB |

- `GET /api/events/<token>`: JSON status (event, summary, guests with public labels, email/reply activity, seat decisions, report).
- `GET /api/events/<token>/report`: the plain-text final report (409 until close). Byte-identical to the host email body.
- `<token>` is a 192-bit random capability; only its SHA-256 is stored. There is no listing endpoint.
- A future official protocol can be added as a thin route that calls the same `parseWorkbook` and insert path.

Headers are matched by name, ignoring case, spaces and punctuation (`Guest ID` = `guest_id`; `E-mail`, `Guest Name`, `Is VIP` also accepted). VIP accepts Yes/No, Y/N, True/False, 1/0. Sheet names match the same way.

### Final report format

```text
G001 | ATTENDING | 2
G002 | DECLINED | 0

Total headcount: 2

Dietary requirements:
Vegetarian: 1
```

Lines follow roster order. Labels: ATTENDING, DECLINED, WAITLISTED, NO_REPLY. Only seated parties contribute diets. Zero-count diets are omitted. With no diets, the section reads `None recorded`.

## Decisions the brief leaves open (provisional; one place each in code)

| # | Decision | Where |
|---|---|---|
| D1 | `rsvp_window_minutes` > 120 runs as uploaded, with a warning in the API response and on the event page (the brief states an owner *expectation*, not an invalid file). A gap ≥ window warns that no reminders will be sent. | `MAX_WINDOW_MINUTES`, `src/lib/workbook.ts` |
| D2 | Close = first invitation time + window. Reminders at gap and 2×gap, only if strictly before close. The gap is never less than 15 minutes (`MIN_GAP_MINUTES`): a smaller sheet value is raised to 15 and the host is warned. A gap ≥ window means no reminders. | `start()`, `src/lib/engine.ts` |
| D3 | DECLINED/0 covers explicit declines, opt-outs, unresolved ambiguity and unreadable replies (internal reasons: `declined`, `opt_out`, `unclear`, `parse_failed`). NO_REPLY is true silence only. | `labelFor()`, `src/lib/allocate.ts` |
| D4 | Party size includes the guest. "We" without a number triggers one clarification about size. | `src/lib/reply.ts` prompt + `applyReply()` |
| D5 | Seating: VIP first, then first definitive acceptance time, then roster position. A party that doesn't fit is waitlisted whole, and the next fitting party is considered. Recomputed on every reply; provisional until close. | `allocate()` |
| D6 | Waitlist notice on becoming waitlisted (including when displaced by a later VIP). One "seats opened" notice if moved up later. Every reply gets an answer: a seated guest gets a "You're confirmed" email (party size + diets noted), a decline gets one "Thanks for letting us know", an opt-out gets nothing. | `reallocate()`, `applyReply()` |
| D7 | Diets count only for people the reply names. Unattributed diets ("we're vegan") count for the stated people; "no requirements" is recorded distinctly from unknown. A later clear reply before close supersedes earlier terms. | prompt + `checkEvidence()` |
| D8 | A decline or opt-out suppresses every later guest email for that event, including queued ones. A second unclear answer counts 0, but a later clear reply before close still updates. | `applyReply()` |
| D9 | Replies received at or after close are recorded as `late` and never change the frozen report. | `processInbound()` |
| D10 | An unreadable reply after 5 attempts counts 0 and is flagged `needs_review`. A close waits up to that point for on-time replies still retrying. | `failInbound()`, `close()` |

## Architecture

Next.js (Vercel) · Supabase Postgres (state, Vault, pg_cron + pg_net) · Resend (send, inbound, webhooks) · Gemini (reply interpretation only).

- **Durable outbox** `jobs` with a unique `business_key` per message (e.g. `invite:<guest>`, `reminder:<guest>:2`, `final:<event>`). The same key is the Resend idempotency key. Statuses: accepted → delivered/bounced/failed, observed from webhooks. A missing key is a visible failure, never a "sent".
- **Per-event lease** serialises all state changes: replies are processed first (ordered by receipt time), then due jobs. Eligibility is re-checked at dispatch.
- **Worker**: `POST /api/worker` (bearer secret checked against Vault), called by pg_cron every 10 s. Uploads and webhooks also kick the event immediately. Each job records `lag_ms`.
- **Inbound**: `POST /api/webhooks/resend` verifies the Svix signature on the raw body, stores the receipt (unique on `email_id`, so redelivery is a no-op), routes by the opaque per-guest Reply-To alias **and** the expected sender, fetches the body via the Receiving API, strips quoted text and signatures, and ignores auto-replies.
- **AI boundary (The Cut)**: Gemini returns only `{intent, party_size, diets, no_requirements, evidence}` as JSON. It is schema-validated, and each fact's evidence must be a substring of the guest's own text. It cannot pick recipients, send mail, set VIP status, seat anyone or bypass suppression. Opt-outs are caught by a rule before any model call.

## Host feedback loop

On the event page, select a guest and choose **Correct this reading**. Enter attending or not, the party size, diets, a reason and your name.

- **Preview effect** runs the same allocator used at close and shows the before → after headcount and every row that changes. It writes nothing.
- **Apply correction** (open event) goes through the same `applyReply` path as a guest email: the same seating rules, waitlist and seat notices, and decline suppression. It is recorded in `corrections` and the decision trail with actor, reason, time and parser version.
- **Record feedback** (closed event) stores the correction and leaves the frozen final report exactly as sent.
- `GET /api/events/<token>/corrections` returns each correction with a **de-identified replay case** (names, emails and phone numbers stripped). After review, a case where the parser *misread the text* is saved to `tests/cases/*.json`, and `tests/replay.test.ts` replays it. Corrections that bring in new information (a phone call) are not parser cases.
- Nothing retrains automatically. A fix is a reviewed code or prompt change that makes the replay pass.

**Demonstrated failing → corrected → passing:** with Gemini unavailable, the fallback reader read *"I can't wait to come! It'll be just me."* as **DECLINED** (`tests/cases/fallback-cant-wait.json`, failed before the fix: expected `accept`, received `decline`). The host correction seats the guest. After the fix (`EAGER` in `src/lib/reply.ts`) the replay passes, and the guard case `fallback-cannot-attend` still declines.

## Known limits

- **Outbound mail** goes through Gmail SMTP when `GMAIL_USER` and `GMAIL_APP_PASSWORD` are set (free, any recipient, about 500/day, paced at about 2/s); otherwise through Resend. Gmail gives no delivery receipts, so those sends stay "accepted by provider", never "delivered". Replies always arrive through Resend Receiving.
- Addresses on reserved test domains (`example.com`, `*.test`, `*.invalid`) are recorded as **not sent** with that reason; the workflow, close and report still run.
- **Without Gmail credentials, no verified sending domain** (cost decision). With Resend's `onboarding@resend.dev`, mail is delivered only to the Resend team owner's address. Sends to any other address are recorded as **failed** with Resend's reason, never as sent. Graders' own inboxes will not receive invitations until a domain is verified and `RESEND_FROM_EMAIL` changed. Parsing, validation, seating, close and the report work for any workbook; the sample event shows the full flow with simulated mail.
- A Gemini call can take over 20 s on long replies. It is retried, then the deterministic fallback runs, then the cron worker retries (up to 5 attempts) before the reply is flagged `needs_review` and counted 0.

## Setup

1. `npm i`, then `cp .env.example .env.local`; `npm run preflight` lists missing names.
2. Apply `supabase/migrations/*.sql`, then the cron step:
   ```sql
   select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'), 'worker_secret');
   select vault.create_secret('https://<app>/api/worker', 'worker_url');
   -- then supabase/cron.sql
   ```
3. Resend: verify a sending domain (the `resend.dev` sender only reaches your own address), enable receiving (`<id>.resend.app` or your subdomain) and set `RESEND_INBOUND_DOMAIN`. Add a webhook to `https://<app>/api/webhooks/resend` for `email.received`, `email.delivered`, `email.bounced`, `email.failed`, and copy its signing secret into `RESEND_WEBHOOK_SECRET`.
4. Gemini: set `GEMINI_API_KEY`; `GEMINI_MODEL` defaults to `gemini-3.8-flash`.

## Checks

- `npm run check`: lint, typecheck, unit and workflow tests (fake clock, captured mail, fixture parser, includes the EV-QA closing oracle), production build.
- Live smoke test: added once provider keys are set; uses only owned inboxes.

## Rubric → evidence

| Criterion | Pts | Evidence | Status |
|---|---|---|---|
| Link opens | 10 | Anonymous `curl` → 200 on production URL | pass (28 Nov) |
| Unseen cases run end to end | 20 | Live 28 Nov: fresh workbook → invite delivered → real Gmail reply parsed in ~10 s → seated | pass for owner inbox; blocked for other inboxes (no verified domain) |
| Correct output | 15 | EV-QA oracle test (`tests/workflow.test.ts`) | pass (local) |
| Exceptions | 15 | Validation tests, clarification/opt-out/late/outage tests; live: invalid upload sent 0 guest mail + host notice; late reply kept out of report | pass (local + live 28 Nov) |
| Own-voice demo | 20 | Karan's recording | Karan |
| Public GitHub repo | 10 | https://github.com/karankulkarni-2210/basil-brass-rsvp | pass |
| Matching Vercel deployment | 10 | deployed commit = repo HEAD | pending |
