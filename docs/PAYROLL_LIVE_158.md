# Payroll release 158

Production implementation of the tested monthly pay run. It contains no
staging users, keys, demo salary records, test NIB rates, or preview endpoints.
Actual bank payments remain outside Business Manager.

## Release configuration

* Ordinary NIB uses the published employee 4.65% and employer 6.65% rates.
  The monthly ceiling is B$3,510 from July 2024 and B$3,597 from July 2026.
* HR explicitly classifies the employee effective for the pay period.
  The system never guesses a classification. Special categories require
  separately verified rates, insurable earnings, and a verification reference.
  Additional earnings require review of their insurable portion if applicable.
* Monthly salary is prefilled only from an effective rate covering the
  complete pay period. Base work, paid leave (including public holidays),
  and approved lieu apply to the 160 base hours. Excess lieu is noted only.
  Explicitly reviewed overtime remains separate. Review actual attendance,
  paid leave entitlement, and overtime before approving real pay.
* Enter actual salary and verified opening year-to-date balances in production.
  Never bring balances or records over from the fictional test environment.

Official rates sheet:
https://www.nib-bahamas.com/wp-content/uploads/2025/05/Contribution-Rates-and-Insurable-Ceilings-2024.pdf

July 2026 ceiling adjustment: National Insurance Board, “2026 Biennial
Adjustments: Insurable Wage Ceiling Rises to $830 on July 1”.

## Publish and verify

Apply `supabase/migrations/20261202220000_payroll_live_158.sql` to the live
Business Manager project before deploying this application version. The
migration is additive and retains the previous RPC. It adds no employee pay
data and does not alter approved or paid entries. Apply it once.

Publish the app from the current production base with those application
changes. Check HTTPS health, the version 158 payroll page and asset, and
anonymous denial for payroll actions/PDFs. If a signed-in check is available,
verify read-only payroll home under an authorized account. Do not issue
a live test payment or create a fake production employee.

Local verification runs `tests/payroll158/sql.mjs` against PostgreSQL
via PGlite, then `tests/payroll158/browser.mjs` with Playwright and
`tests/payroll158/api.py` with `PYTHONPATH=production_history`.
The SQL test creates the temporary fictional input fixture required by the
other two tests.
