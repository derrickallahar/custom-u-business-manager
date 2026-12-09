# Weekly Time Clock report — independent local release

This work carries forward draft PR #12 (original head `d822aa9`) on top of
`b02d811`, including the Inventory release. It changes the HR report only.
There is no SQL migration, payroll change, hosting configuration change or
requirement to release the payroll lieu work first.

HR → Time Clock shows the Nassau Monday–Sunday totals for the selected days.
Scheduled starts include approved changes. Staff (including HR managers) see
only their own weekly aggregates. Administrators can select a person and use
the existing Time Records form for a missed workday or a correction. That form
requires a reason. A missed shift, including one on a weekend, does not invent
original punches. A correction retains original punches in history.

## Local verification

Use the repository's Python runtime dependencies and the PostgreSQL-compatible
PGlite and jsdom test dependencies. From the repo root, using a temporary output
file for synthetic UI data:

```sh
export PYTHONPATH=production_history
export WEEKLY_TEST_FIXTURE="$(mktemp)"
python tests/test_weekly_attendance.py
python tests/test_weekly_timeclock_local.py
node tests/weekly_timeclock_ui.mjs
```

The local Flask tests sign in a fictional administrator and two fictional staff
through separate sessions and use the real existing HR SQL functions locally.
Both staff accounts can read only their own weekly aggregate. Another worker's
audit and staff correction/write attempts are denied. An approved 8:30 start,
a corrected original punch and a Saturday missed-shift entry refresh the
totals. The corrected fictional week is 18 h 10 min worked and 25 minutes late.
The original punch intervals and both reasons are checked in admin history.
The UI test renders the actual script and verifies the admin-only filter and
shortcuts, and the non-editable report for both staff members.

No hosted test has been run. For release, update the draft only after approval,
verify the latest main still contains these baseline features, and release this
app-only branch independently. An isolated hosted sign-in check can be added
if an existing fictional-only HR environment becomes available. Do not use the
scanner site or real staff records to simulate that test.
