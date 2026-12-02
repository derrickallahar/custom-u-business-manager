# Customer pickup reminders
This is separate from past-due-invoice reminders and uses the existing authorized Production job stages. No job is automatically opted in. There is no backfill or launch send.

## Test installation
1. Apply the pickup migration to an isolated test database with the existing Jobs and email-auth routines. Keep the database send switch OFF and do not configure the worker in live mode.
2. Load the app files. Open a fictional **TEST** Production job, save its pickup configuration, and move it through the normal approvals to Ready. Check both email previews and the example follow-up date. Click **Mark collected** and verify the state reports no further reminders. Test a delivery or installation with no pickup configuration, and an already-ready job; neither should enter the pickup queue.
3. Use `node tests/test_pickup_reminders_161.mjs` from the repo root with PGlite installed. The transactional SQL uses fictional fixtures. The worker can also be tested with a fake transport. Real TEST-mode job records can never produce any email; the live worker will not claim them.
4. Recheck settings in the target environment before any deployment. No customer delivery should be enabled as part of previewing the feature.

## Before enabling sends
- Confirm staff can see the pickup panel and only designated staff can approve an address or mark collection. Confirm the verified sending address and reply-to account. Add future Nassau shop closures (including observed holidays) to the pickup closures table and verify the three-business-day calculation. Without these dates, only weekends are excluded.
- Verify the hosting scheduler can run `python pickup_worker.py` in the app directory with the same verified Supabase and email configuration as the existing worker. The separate pickup environment switch and database switch remain off unless explicitly enabled. Existing payment reminder settings are not read or changed. No new key appears in source. Enable after confirming only eligible newly opted-in jobs can send. A missed first send after 48 hours is intentionally not backfilled; the app requires an operational review for any old queued notices.
- A live send must pass a last check for Ready and not Collected or cancelled immediately before dispatch. Once the provider has accepted an email it cannot be recalled. Do not automatically retry uncertain claims.
- Follow-up is scheduled three Nassau business days after the provider accepts the ready notice; this prevents two messages arriving together if a scheduled run is delayed. Marking collected, leaving Ready or cancelling stops any pending message. A job accidentally taken out of Ready does not silently rearm. Collection is recorded separately; close the Production job with its normal stage flow.
