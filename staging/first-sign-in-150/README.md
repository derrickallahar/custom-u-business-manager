# First-sign-in details 150

Adds date of birth, emergency contact name, relationship and phone to **Team
hub → My first-sign-in details**. New submissions keep the existing
identification step. Everyone who previously submitted the old form must
complete the updated form once, even when HR has already entered those fields.
The form closes after submission.

The worker submits only for themselves. HR Managers and administrators use
Employee profiles to view the new fields and the original submission. An existing
HR date of birth is preserved. A conflicting existing emergency contact is not
mixed with a new one. The full submitted contact is kept separately for HR review.
Original identifiers, receipt time and history are retained. The change does not
send an email or change any employee automatically.

## Rollout

The release is tested locally against an isolated database and synthetic users.
No production migration or web deployment has been applied. Apply
`supabase/migrations/20261202160000_first_sign_in_personal_details_150.sql` first,
then deploy the corresponding app runtime. The migration is additive and does
not update existing data. Keep the existing HR access, device and office network
settings. If reverting the web release, retain the saved HR histories.

After deployment, verify the unopened form from an authorized staff account,
the required resubmission for legacy accounts, signed-out denial, and HR-only profile
access. Do not insert synthetic private staff details into production.

## Isolated checks

- `node tests/first-sign-in-150/sql.mjs`
- `PYTHONPATH=production_history python tests/first-sign-in-150/api.py`
- `CUSTOMU_TEST_CHROMIUM_MODULE=/path/to/chromium-node-package node tests/first-sign-in-150/browser.mjs`
- Existing team alerts API and UI regression checks.
