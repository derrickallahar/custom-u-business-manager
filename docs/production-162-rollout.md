# Expanded Production board: guarded rollout

The migration defaults new LIVE workflow creation to off. Existing jobs retain their existing stages, quote links, approval rules and event history. This change does not alter the pickup or overdue-reminder send controls, work-request screens, or billing. Practice jobs and documents stay in TEST.

## Steps before enabling real jobs

1. Confirm the latest main includes the work requests and mileage releases. Check the preview against the current schema and confirm pickup sending is disabled. Review the guarded migration in an isolated database first.
2. A workspace snapshot includes the full job rows, audit, artwork heads, and file manifests. A manifest is not a backup of file bytes. Use the existing administrator-only artwork backup on the fictional job to export its encrypted `.cuart` file bundle separately. Verify the workspace snapshot and exact proof bytes in an isolated restore. The local fixture `tests/production162/artwork_roundtrip.py` exercises the existing artwork export, archive codec, current approval and tamper checks (use the existing app cryptography dependency). Do not restore over production or copy customer artwork for QA.
3. Apply the migration with the LIVE control off. Deploy the reviewed app commit and verify the `jobs.js?v=workflow-guarded-162b` marker. Confirm that the three work request forms remain available and the existing job flow is unchanged.
4. On the hosted TEST board, use fictional orders and authorized accounts to verify source choices, private artwork and its approved revision, deposit handling (including an audited early start), finishing, QC returns, handover and reopen. Try the manager approval gate with separate authorized roles. A signed-out request must be rejected. No real records, reminders, or payments should be created as part of testing.
5. Only after these checks pass, enable LIVE creation and verify the three options without creating a production job. Staff can prepare an unlinked job; an existing administrator can approve its start. Any non-admin production manager delegation requires explicit authorization and is empty by default.
6. To pause creation, turn off the LIVE workflow flag. Existing upgraded jobs remain manageable, and their audit trail stays intact. Do not remove the migration while any upgraded job exists.

## Staff workflow

- In Invoices, open a finalised invoice and choose **Create / open job**. Confirm the number, customer, mode and ordered work items. The same invoice cannot create a second job. Installation lines stay under the associated items in invoice order.
- In Production, select **My Work** for open jobs assigned to your exact staff login email or full name. When editing a job, **Assign to me** fills the login email. Save the job to confirm. Team labels remain searchable on All jobs.
- Open **Artwork files & version approval**. A replacement file needs fresh approval. Record the approval references on the job, save, then complete the proof step. Check deposit requirements and any credit notes. Admin approval to start early never permits handover without the required deposit. When a linked invoice changes, revise the job back to proof review and have an administrator refresh the invoice and verify the new lines before fresh approvals.
- In **Materials issued to this job**, search by barcode or name. Check recent issues before confirming a quantity. The same immutable inventory ledger records the deduction with the job number as reference. This requires stock viewing, issuing and job progress permissions. Existing counts and historical jobs are never backfilled automatically.
- Administrators enter cumulative pre-tax materials, labour and other costs separately. Quantity tracking has no assumed material prices. **Job profitability** uses issued invoice value less discounts, VAT and finalised net credits. It shows the contribution after the entered costs, before any overheads that have not been entered. A dash indicates missing data or an undefined margin. **Download private cost history** exports each recorded revision as an unencrypted JSON file. Keep this separate, private and secure. Cost history is separate from the workspace and artwork exports.
- **Start repeat order** copies a completed job's work items and instructions. The previous artwork is linked for authorised staff to retrieve. Check size, quantity, pricing and delivery date. Attach a fresh finalised quote or invoice before signing off customer work. Upload and approve the selected artwork on the new job. Old approvals, amounts, payments and due dates never carry over.

## Verification

Run from the repository root using the existing application dependencies and test runtimes.

- `node tests/production162/workflow.mjs` runs fictional database cases including both modes, staff permissions, two sites, price privacy, proof revisions, deposit handling, costs, inventory and retries.
- `node tests/production162/browser.mjs` exercises the production page in Chromium with mocked API data. Set CHROMIUM_PATH to the local executable if required.
- `python3 tests/production162/artwork_roundtrip.py` checks the paired encrypted artwork archive and workspace metadata. It does not restore a hosted database.
