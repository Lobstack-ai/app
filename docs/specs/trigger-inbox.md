# Trigger inbox: webhooks that reach the Lobstack app

2026-09-30. Brandon: "make sure Webhooks in the Console work so we can test them to the Lobstack App", and "build more Triggers, allow user to manually create a Trigger or a bot to make a Trigger if user asks it to."

## The problem

The app runs on the person's computer, and nothing on the internet can reach it. A webhook (from the Console, Stripe, GitHub, a form tool, anything) needs somewhere to land. lobstack.ai holds it; the app collects it, the same outbound-only pattern phone approvals use.

## Contract

### Tables (website; the migration is written, and Brandon applies it)
- `trigger_inboxes`:
  - `id uuid pk`, `org_id`, `created_by` (users.id, the device key's `created_by`), `api_key_id`, `name text (≤80)`;
  - `token_hash text` (sha256 of the secret token);
  - `created_at`, `revoked_at`.
  - Limit: 50 live inboxes per org.
- `trigger_events`:
  - `id uuid pk`, `inbox_id fk`, `org_id`, `received_at`, `content_type text`;
  - `headers jsonb`: an allowlist of `content-type`, `user-agent`, `x-github-event`, `x-github-delivery`, `x-hub-signature-256`, `stripe-signature`, `x-lobstack-*`, `x-request-id`, `x-webhook-*`, `x-signature*`;
  - `body text` (≤256 KB, stored as received), `acked_at`.
  - Kept 7 days, then purged hourly by the cron.
- Server-only (service role). A migration that isn't applied yet means every route answers 503 `TRIGGERS_NOT_MIGRATED`.

### Public hook URL
`POST https://www.lobstack.ai/api/hooks/<inboxId>.<token>`

| Case | Response |
|---|---|
| Accepted | 202 `{ "received": true, "id": "<eventId>" }` |
| Wrong or revoked token (constant-time compare) | 404, same body as an unknown id |
| Body over 256 KB | 413 |
| More than 60 per minute per inbox, or 1,000 per day | 429 |

Any content type is accepted. No redirects. `GET` answers 405 with one plain line saying to POST.

### App routes (device key Bearer, the key the app got from Sign in with Lobstack)

| Route | What it does |
|---|---|
| `POST /api/v1/triggers/inboxes {name}` | Returns `{ id, name, url }`. `url` includes the token and is shown once; only the hash is stored. |
| `GET /api/v1/triggers/inboxes` | Returns `[{ id, name, created_at, last_event_at, events_7d }]` (no token). |
| `POST /api/v1/triggers/inboxes/:id/rotate` | Returns a new `{ url }`. The old token stops working. |
| `DELETE /api/v1/triggers/inboxes/:id` | Revokes the inbox. |
| `GET /api/v1/triggers/events?wait=25&after=<cursor>` | Long-polls up to 25 s. Returns `{ events: [{ id, inbox_id, received_at, content_type, headers, body }], cursor }`, oldest first, at most 50. |
| `POST /api/v1/triggers/events/ack {ids}` | Marks events delivered. Unacked events are returned again. |

Only the person who created an inbox (same `created_by`), within the same org, can list, poll or ack it.

### Console org webhooks
- They must deliver to any https URL, including a hook URL above.
- They must be signed as today, and **Send test event** must work.
- The delivery log must show status, response code and retries.
- The Console webhook form offers **Send to my Lobstack app**, which lists the signed-in person's inboxes and fills in the URL.
- The app's webhook trigger can verify the Console's signature when the person pastes the webhook's signing secret into the trigger.

### App side
- **Polling:**
  - long-poll only while at least one enabled webhook trigger exists and the person is signed in;
  - back off on errors;
  - de-duplicate by event id;
  - ack after the event is stored locally.
- **Starting a run:** an event starts a run through the trigger's bot and prompt template. `{{body}}`, `{{json.path}}` and `{{headers.x}}` are filled in, and the payload is labelled untrusted exactly like connector output.
- **Limits:** the existing unattended rules apply (no shell or clicks, money connectors refused) and the existing per-minute and per-day trigger caps.
