# Central Telegram Group/Topic Delivery (Round 2)

Apply the Central Telegram schema through `cd backend && npm run db:apply`. The registered order is `telegram_central_bot.sql`, `telegram_central_routing.sql`, `telegram_central_delivery_attempts.sql`, `telegram_central_delivery_outcomes.sql`, then `telegram_central_reconciliation.sql`. The runner verifies each schema contract and prerequisites; exact existing tables are skipped, while partial or ambiguous schemas stop for manual inspection.

## Routing and snapshots

Each destination is keyed by `(chat_id, message_thread_id)`; Topic IDs are scoped to a group. Routes are explicitly configured for the five supported task events. Events without enabled routes, enabled destinations, or an active Central Bot are recorded in `central_telegram_unrouted_events` with a reason. Outbox insertion happens inside the originating workflow transaction and is idempotent by `(event_id, destination_id)`.

A delivery snapshots destination display name, group Chat ID, Topic Thread ID, destination version, and Central Bot version at enqueue time. A later rename, disable, or edit does not retarget an already queued delivery; it affects future events only. A Bot replacement or disconnect increments the Central Bot version, so the worker fails old-version queued work rather than sending it using a newly configured credential. Already-sent delivery history is retained.

## Worker and retry behavior

The Central delivery worker is opt-in and can run separately with `npm run worker:central-delivery`; this overrides only `TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED` for that process. Existing employee polling and delivery flags remain independent. It uses atomic conditional claims and lease-owner fencing. A confirmed Telegram success is required for `sent` status. HTTP 429 honors bounded `retry_after`; transient errors use bounded backoff; permanent rejection and ambiguous timeouts are terminal and require review.

Telegram `sendMessage` has no application idempotency key. A process crash after Telegram accepts a message but before the database records success can still produce a duplicate after the lease expires; ambiguous API timeouts are therefore not retried automatically.

## Discovery limitations

Telegram Bot API cannot enumerate all Supergroups or Topics. The Admin discovery action reads available unacknowledged `getUpdates` entries and only reports group/topic IDs visible in those updates. It does not pass an offset and does not acknowledge updates. Bot API conflicts (for example, a webhook or another poller) are reported; administrators can also obtain IDs through their established Telegram operational method and enter them manually. A group without a message thread ID is not accepted as a Topic destination.

## Event coverage

Central notifications are produced for task assignment, submission for review, approval, and revision request at the same transaction boundary as the task change. `TASK_REASSIGNED` is routable, but this repository currently has no task-reassignment operation to emit it. No QC event producer exists in this repository; QC routing remains future work and no synthetic event is created.

No live Telegram messages are sent by automated tests. The Central worker must be enabled explicitly in its own process after destination and route configuration is verified.
