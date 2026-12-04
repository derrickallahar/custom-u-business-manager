# Collections labels: TEST preview only

In Scheduled reminders, choose TEST practice invoices, find a fictional invoice, then open Internal collection labels. Choose Standard, Barter / trade agreement, or Unable to contact for that invoice or for the whole customer. Save with an internal reason. A Standard invoice does not override a held account. Neither the existing manual exclusions nor the invoice balances, payments, credits, reminder schedule, or written email templates are edited.

The changes are administrator-only, store a version and audit reason, and only affect TEST reminder eligibility. Native and imported IDs have separate keys. Already-claimed TEST reminders get a final check immediately before the provider would be called; a hold committed before that check can stop the attempt. Already-dispatched emails cannot be recalled. A stopped claim remains in history and is not automatically repeated.

Verified in isolated database, browser and worker fixtures with an inert provider. Do not merge or deploy this preview, enable customer email, or classify real customers. A LIVE rollout would need separate approval, production-instance validation and a release that enables the LIVE label paths explicitly.

## Clearing a hold

The no-send regression in `tests/collections169/hold-lifecycle.mjs` verifies both native and imported invoices against account IDs. A different account with the same display name is unaffected. Clearing a hold restores eligibility for reminders not already recorded, while an existing manual exclusion stays in place. An already skipped attempt remains in history and is not replayed; the test demonstrates the next scheduled stage can become due normally. Run the fixture with PGlite available as a local Node dependency; it never connects to a hosted system.
