# Custom U payroll staging — payslip layout and release checks

Status: staging only. Onboarding has separate conditional go-live authorization. Nothing in this brief authorizes payroll, payslips, payroll notices or payroll delivery to go live. Do not include payroll files or migrations in the onboarding production release.

## Header and layout

- Reuse the official Custom U logo already used on company documents.
- Show employer name, “Payslip,” employee name and internal staff ID.
- Show pay-period start/end dates, actual payment date and a unique payslip number.
- Use a clean one-page layout for normal runs, readable print sizing and B$ amounts. Handle overflow for unusually large adjustment lists without shrinking text into illegibility.

## Pay details and validation

- Show hours paid and applicable wage rate or rates, base salary, overtime, commission and other earnings as separate lines, followed by gross earnings.
- Pull paid hours and rates from approved payroll records. Never infer hours from salary or consume raw, unreviewed attendance as approved payroll.
- Flag missing required values before issue; do not silently use zero or guessed values.
- Itemize employee NIB and each other deduction by name and amount.
- Show net wages and reimbursement separately. Highlight the actual total paid and reconcile it to the recorded bank payment.
- If shown, employer NIB must be labelled “Employer contribution” and kept outside employee deductions.
- Put verified year-to-date gross earnings, employee NIB and net wages in a small separate summary. Missing verified history must be flagged, not invented.

## Payment-time delivery and privacy

- Make the written payslip privately available at the time of payment, when authorized payroll staff record the run as paid.
- Only that employee and authorized payroll staff may open its PDF. Test direct requests to the underlying file endpoint as well as the interface.
- Exclude full bank details, government ID numbers and internal payroll notes from the PDF, filenames and customer-facing metadata.
- A delivery failure must alert authorized payroll staff and provide a private way to deliver the same statement promptly. Retries must not generate duplicate payslip numbers, statements or payment records.
- Keep all payslips and delivery/alert notices in staging until separately approved. No real employee data or notices for the fictional tests.

## Required fictional acceptance examples

1. Base-pay example: verify approved hours, rates, salary/base earnings, gross, named deductions, employee NIB, net, actual payment amount/date, unique number and verified YTD totals.
2. Commission/reimbursement example: show commission as earnings and reimbursement separately; confirm actual total paid reconciles to the fictional bank payment without treating employer NIB as an employee deduction.
3. Sparse statement: optional lines absent or empty; no misleading zero defaults and no layout gaps that obscure totals.
4. Many adjustments: readable PDF with all entries and totals; normal one-page layout or sensible continuation when necessary.
5. Missing hours/rates/payment/YTD inputs: required omissions block issue and are explained to payroll staff.
6. Access isolation: employee A cannot open employee B's PDF, even with a known URL; unapproved staff and anonymous requests fail; authorized payroll staff can access it.
7. Delivery retry: failed delivery is visible privately, the same statement can be delivered, and no payment or payslip is duplicated.

## Payroll release boundary

Do not activate payroll or payslip issuance as part of onboarding deployment. Keep their routes, data migrations, scheduled jobs, notices and delivery switches isolated. Preview the fictional examples and record test evidence before requesting separate payroll go-live approval.
