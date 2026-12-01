# Monthly payroll and payslips — staging 148

This work is restricted to the fictional Custom U staging project
(`vgzvihrimfalvdfqpvuk`). Do not merge or deploy to production based on this
preview. The staging migration lives outside the production migration directory.
The hosted Edge Function asserts the staging project and accepts only the
fictional test accounts. The Staging application uses the downloadable HR →
Payroll & Payslips preview, configured with the staging public key.

## Monthly flow

- Choose an employee and month. The read-only salary comes from the effective
  rate in the HR employee pay profile. Uncovered dates, rates changing mid-month
  and partial months need review and are not silently prorated. The server
  validates the salary on save, approval and payment. A paid statement retains
  its original salary and approved earnings.
- Enter the approved BSD commission total and applicable extra earnings,
  reimbursements or deductions. The commission shows separately, with the
  entry actor/timestamp and approval actor/timestamp retained in the record.
- Reviewed hours and NIB are carried in from that period when available.
  Review any missing inputs and confirm the NIB section before approval. No
  statutory rate or reviewed hours are guessed.
- Pay through the bank and record the actual payment. The paid ledger and
  private statement lock together. Retrying an identical payment returns the
  same payslip number without writing a second payment. The PDF is rendered
  from the saved statement and has no public URL or public bucket.

## Verification

Fictional Alex Example produced B$1,600.00 base salary + B$20.00 approved
commission = B$1,620.00 gross for November 2026. October resolved to B$1,500.00,
December resolved to B$1,800.00, and a period before the first rate returned no
salary. Two payment submissions returned one payslip and only one pay audit
event. The owner, authorized payroll reviewer and administrator could open the
private PDF. Another employee, HR-only manager, anonymous caller and revoked
payroll reviewer could not.

Reproduce from the repository root with the dependencies pinned in
`tests/payroll148/package.json`:

```sh
node tests/payroll148/sql.mjs
python staging/payroll148/build_preview.py /tmp/payroll148/preview.html
python tests/payroll148/hosted.py
node tests/payroll148/ui.mjs
PYTHONPATH=production_history python tests/payroll148/api.py
```

Hosted tests use a private staging-only fictional access fixture at
`/tmp/payroll148/access.json`. Never commit access files, tokens or downloaded
documents. UI tests use the fictional artifact data from the hosted test.
