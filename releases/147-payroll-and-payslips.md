# Payroll & Payslips — release 147

Monthly payroll is available at **HR → Payroll & payslips**, and in the People sidebar. The ledger starts empty. This release does not create employee pay records, transfer money, send messages or enable reminders. Onboarding and the existing time-off notice rules remain unchanged.

## First payroll

1. An administrator opens **Payroll access** to authorize any additional payroll staff. HR manager access alone does not grant payroll access. Employees can see only their own issued payslips.
2. Enter **Verified year-to-date** opening totals and the verification reference before the first payment. Use verified payroll records; do not assume missing totals are zero. For a new year with no earlier payments, a verified zero opening may use December 31 of the preceding year.
3. Select **New pay run**, choose the employee and month, and enter the approved salary or hourly rate, reviewed hours, separately approved overtime, commissions, adjustments and reviewed NIB inputs. Resolve attendance review flags first. Raw punches and time-off credits are not imported as payable hours.
4. Check totals, save the draft and approve it after review. If correction is needed before payment, reopen the approved run with a reason.
5. After the actual bank/payment transaction, record its actual date, matching amount and internal reference. This records the payment; it does not initiate a transfer. The employee's private payslip becomes available immediately.
6. Preview, download or privately print the payslip. If rendering fails, a delivery-attention flag is recorded for payroll staff and a private print copy is offered. Retrying uses the existing payslip and does not create another payment. If the alert itself cannot be saved, the page explicitly tells the user to contact payroll staff.

No normal payday, individual salaries or statutory contribution rates are assumed. Each run requires reviewed values before approval. Confirm the normal payday and individual pay details separately before the first live run.

## Corrections and recovery

Paid data and its statement snapshot are retained. An administrator can void a reconciled recording error or a payment that has already been fully reversed, with a reason and reconciliation reference. The old statement is visibly marked VOID. A separately reviewed replacement gets a new number and does not double-count the voided record in year-to-date totals. Corrections that would affect later paid records or verified opening balances are blocked for further review. Voiding never reverses a bank payment.

Administrators can download an encrypted payroll backup, including records, review history and request receipts. Store the passphrase separately. Recovery is an administrator-assisted operation; there is no employee-facing restore endpoint. The encrypted backup round trip was tested against fictional staging records.

## Checks completed

- SQL calculation and lifecycle checks: salary/hourly/overtime, commission eligibility, deductions, reimbursements, rounding, required review inputs, verified YTD, January 1 zero-opening boundary, payment reconciliation and duplicate retry protection.
- Correction checks: administrator-only void, preserved original, new replacement number, no duplicate YTD, reason/audit requirements, later-payroll block and draft discard.
- Six fictional hosted staging accounts: actual database RPC flow; own employee, administrator and authorized payroll PDF access; other employee, HR-only, anonymous and revoked payroll access denied.
- Production HTTP routes against staging data: private inline/download PDFs, print fallback, delivery failure/retry and encrypted backup round trip. Staging uses a fixture auth/device adapter; the production session, device and network integration is covered separately by API and domain tests.
- UI: monthly date selection including leap February, editable fields, approval confirmation, payment recording, correction/replacement, shared navigation/time-clock mount, employee-only view and clearing sensitive content after access loss.
- PDFs: one page for normal base-pay and commission/reimbursement examples, two pages for 32 extra adjustments, readable embedded fonts, page bounds, privacy allowlist and visible VOID status.
- Existing onboarding API, custom-domain/session/device/network and time-off notice tests passed.

## Operations

The only database migration is `supabase/migrations/20261201023038_payroll_release_147.sql`. It creates a private, empty payroll schema and a constrained authenticated RPC. It contains no user fixtures. Tables use RLS without direct staff/anonymous table access. The server injects the approved-browser digest and existing trusted gateway proof; the browser cannot supply the digest in an API request.

`CUSTOMU_PAYROLL_ENABLED=0` disables the UI and payroll endpoints if a rollback is needed. Do not drop payroll data to roll back the UI. Preserve backups and audit records. Existing production dependencies already include ReportLab and the official logo/fonts.

Production verification must confirm the new page and HR navigation, anonymous data/PDF denial, an authenticated read-only administrator home check, empty production payroll tables and unchanged access controls. No fictional production account or payment is needed for those checks.
