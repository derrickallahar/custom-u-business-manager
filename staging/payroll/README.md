# Payroll 146 — isolated staging preview

**Not approved for production.** Production main, the Business Manager server,
onboarding and the production database are unchanged. No live employee data,
bank payment, payslip email, notice, reminder or staff assignment is created.

Monthly payroll was confirmed by the administrator in this session. The editor
uses a month picker to fill calendar-period dates; reviewed partial periods remain
editable. The actual payment date is recorded separately.

This first staging version provides individual employee pay runs: draft, review
and approval, actual-payment recording, and private issued payslips. It is not a
bank-transfer tool, an NIB filing tool or an automatic attendance-to-payroll feed.

## Preview

Download the generated `Custom-U-Payroll-Staging.html` and open it in a browser
with an internet connection. Use the separate private access guide. The HTML
contains only the staging URL and a public API key; sessions remain in memory.

- **Administrator:** edit draft runs, grant payroll access and review everything.
- **Morgan / manager:** explicitly authorized payroll staff, independently of HR.
- **Alex / Blair:** each sees only their own issued fictional payslip.
- **Riley / reviewer:** HR-only, with no payroll access or other employee payslips.

The two hosted examples use November 2026 pay, both recorded as paid on 30
November 2026. They are deliberately fictional. Existing onboarding fixtures
remain unchanged. No real employees were assigned or contacted.

## Included

- Reviewed salary or hourly pay, base hours, applicable wage rate, reviewed
  overtime hours/rate, named other earnings, deductions and reimbursements.
- Commission lines with approved sales, frozen costs, a rate per category,
  eligibility/exclusion and a review reference. Inputs and calculation snapshots
  lock on approval. No automatic commission eligibility, invoice sync or refund
  deduction is inferred.
- Explicit reviewed NIB category, insurable earnings, rate and period ceiling.
  No required value defaults silently to zero. NIB amounts use decimal arithmetic
  and round to cents; employer contribution stays outside employee deductions.
- Verified YTD opening history plus payments recorded in this system. Explicit
  verified zero openings are allowed. Missing history blocks issue. Opening
  figures lock after first payment; backdated payments are held for review.
- Approved runs can be reopened only with a recorded reason. Paid records and
  payslip snapshots are immutable. Further corrections need a separately designed
  adjustment workflow; they cannot overwrite an issued statement.
- Payment amount/date/reference must reconcile to net wages plus reimbursement.
  A repeated identical payment request returns the original result. Overlapping
  employee pay periods are blocked.
- An issued statement is available immediately on recording payment. The PDF
  endpoint checks the user, fresh payroll permission/employee ownership and paid
  status. It uses the caller's JWT and a public key, never a service-role bypass.
  Responses are `private, no-store`. PDF rendering is authorized again before
  returning. No public storage bucket or long-lived signed download link exists.
- Generation failure sets a visible payroll delivery alert. Retry returns the
  same statement and payslip number. An authenticated private print fallback
  uses the identical employee-safe snapshot. No duplicate payment is made.
- Official logo, employer, name/internal staff ID, period, payment date, unique
  number, hours/rates, itemized pay/deductions, net, separate reimbursement,
  highlighted actual paid and verified YTD. No bank/government IDs, payment
  reference, cost/profit detail or review notes are included in the PDF snapshot.

## Staging configuration and isolation

- Project: `vgzvihrimfalvdfqpvuk` only.
- Schema: `custom_u_payroll_staging`; five private RLS-enabled tables, no direct
  table/sequence grants to anon or authenticated. Only the validated RPC is exposed.
- RPC: `public.custom_u_payroll_staging_146`.
- Edge function: `payroll-payslip-146`, JWT verification enabled, explicit project
  guard, user authentication plus database authorization.
- Migration deliberately lives under `staging/payroll/migrations`, **not** the
  production migration directory. Its fixture guard refuses a real-staff database.
- Source branch starts from production navigation release 145 but contains only
  new staging and test paths. Nothing is merged to `main`.
- Existing fictional staging session gate is a minimal fixture. Production
  approved-device/network/session integration must be tested separately before
  release; these tests do not claim to certify those production gates.

## Verified fictional examples

| Item | Base salary | Commission / reimbursement |
|---|---:|---:|
| Base hours / salary | 160 / B$1,600.00 | 160 / B$1,800.00 |
| Overtime | B$0.00 | 2 hours at B$20.00 = B$40.00 |
| Commission | B$0.00 | B$100.00 + B$90.00; promotion excluded |
| Gross | B$1,600.00 | B$2,030.00 |
| Employee NIB | B$74.40 | B$94.40 |
| Other deductions | B$0.00 | B$25.00 |
| Net wages | B$1,525.60 | B$1,910.60 |
| Reimbursement | B$0.00 | B$60.00 |
| Actual total paid | B$1,525.60 | B$1,970.60 |
| Employer NIB, outside deductions | B$106.40 | B$135.00 |

The monthly NIB sample inputs reference the official ordinary employed rates
and current published ceiling. They are editable reviewed inputs, not a universal
rule across employee categories, pay frequencies or historical dates.

Sources checked 30 November 2026:
- https://www.nib-bahamas.com/ — 2026 ceiling notice, B$830 weekly / B$3,597 monthly.
- https://www.nib-bahamas.com/wp-content/uploads/2025/05/Contribution-Rates-and-Insurable-Ceilings-2024.pdf
  — ordinary employed employee 4.65%, employer 6.65%; different categories exist.
- https://jobseekers.bahamas.gov.bs/pdfs/Employment%20Act.pdf — written statement
  of wages, hours/rates, deductions and actual payment particulars.

## Checks

- SQL: exact amounts, hourly rounding, commission exclusions, missing review
  values, invalid input/extra fields, deductions exceeding gross, overlapping
  periods, approval/reopening history, payment mismatch/future date, verified YTD
  accumulation, backdated-payment hold, immutable paid records and retry receipt.
- Access: employee isolation, HR-only denial, anonymous and direct-table denial,
  revoked payroll permission, no internal review/payment references in snapshot.
- Hosted: six fictional auth users, real staged RPC flow, PDF authorization for
  employee/admin/payroll, cross-employee/HR/anonymous/revoked access denial,
  delivery alert and retry with same number and amount.
- PDF: normal base and commission examples one page, empty optional sections,
  many adjustments across readable continuation pages; embedded fonts inspected
  as rendered pages. Unsupported characters fail visibly and permit private print
  rather than silently altering the employee's name.
- UI: sign-in, editor, line add/remove, totals, review confirmation, YTD/access
  tabs, sign-out clearing, restricted employee view.

The staging security/performance/health advisor completed. No payroll schema
findings. A pre-existing staging warning remains: leaked-password protection is
disabled. See https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection.

## Before any separate production approval

Confirm the monthly payment schedule, employee pay agreements, commission eligibility and
category exceptions, NIB categories/period treatment, approvers, verified opening
records and the correction/reversal workflow. Integrate the staging screens into
HR behind a disabled feature flag, test the production device/network/session
contract, and compare approved pay runs to the existing payroll process. No
raw attendance, lieu balance or unreviewed commission data may become issued pay.
Do not enable production payroll or delivery without separate approval.

## Reproduce

Install the exact test dependencies in `tests/payroll146/package.json`.
Run from the repository root:

```sh
node tests/payroll146/sql.mjs
node tests/payroll146/edge.mjs
python staging/payroll/build_preview.py /tmp/payroll146/Custom-U-Payroll-Staging.html
node tests/payroll146/ui.mjs
node tests/payroll146/pdf.mjs
PAYROLL_TEST_ACCESS_FILE=/private/access.json python tests/payroll146/hosted.py
```

The hosted test is staging-only and reuses two fixed fictional November examples;
it never logs credentials. Keep the private access file and generated access guide
out of Git. Applying the staging SQL or Edge function is a separate explicit step;
these scripts never deploy production.
