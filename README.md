# Alcovia assistant tools

Run **`node server.js`** from this directory with Node.js 22.13+ (no packages or keys).
The service listens on `http://127.0.0.1:8000`. Override with `PORT`. Run **`node --test`**
for the eight published examples and regression tests. Tests use isolated logs and HTTP over paired streams.

```sh
curl localhost:8000/tools
curl -H 'Content-Type: application/json' localhost:8000/tools/list_students \
  -d '{"caller_id":"P004","role":"parent","args":{}}'
curl -X POST localhost:8000/reset
```

## Decisions from the data

- **Access.** The app supplies trusted identity. Teens see themselves. Parent and coach links must agree in both directions. P004 has siblings, ST008 has two parents and C02 has two Aaravs. Name search trims whitespace and returns every scoped match. Actions require exact IDs. Session ownership comes from the stored record.
- **Privacy.** Only family summaries are exposed, even for coaches. S010 contains instructions in an internal note and S012 contains sensitive details. S011 stays null. Contacts, private notes and log authors never enter responses.
- **Evidence.** ST015 has no roadmap or progress. A missing plan returns `not_found`, empty lists stay empty. L057 disputes ST002’s completed prototype. A newer explicit pending entry matching a completed title triggers `needs_clarification`. This narrow rule cannot resolve arbitrary prose.
- **Time.** All decisions use `meta.json`. Compare instants including UTC S007. S006 is past despite its status. Collapse identical S057 rows. Normalise DD/MM/YYYY progress log dates (L006, L023, L042) to ISO YYYY-MM-DD before filtering and sorting. Unfiltered results include cancellations and the existing S068 winter-break booking. Preserve recorded data even where new bookings would be refused.
- **Policy.** Filter by audience (internal means coach), then keep the newest version per question. F017 and F018 supersede F002 and F003. Exact questions and curated topic phrases support lookup. Unknown topics return no results. Update the vocabulary and scheduling rules when policies change.
- **Moves.** Any authorised caller can move an active student’s future scheduled session. Assume 12 hours’ notice for both slots, three successful moves per student per IST request month, and no bookings touching Dec 30–Jan 3 inclusive. Reject overlapping student or mentor intervals. Adjacent slots are allowed. Feedback and coach support remain available while paused.

## State and boundaries

One Node process serialises validation, synchronous append to `actions_log.jsonl` and in-memory updates. Restart replays moves. Reset clears the log and restores the original synthetic data. No notifications leave the service. Keep reset and the log private. This local evaluator assumes a trusted app in front of it. Public deployment would require verified identity, admin-only reset and transactional storage for multiple workers.
