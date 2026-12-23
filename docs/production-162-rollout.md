# Expanded Production board: guarded rollout

The migration defaults new LIVE workflow creation to off. Existing jobs retain their existing stages, quote links, approval rules and event history. This change does not alter the pickup or overdue-reminder send controls, work-request screens, or billing. Practice jobs and documents stay in TEST.

## Steps before enabling real jobs

1. Confirm the latest main includes the work requests and mileage releases. Check the preview against the current schema and confirm pickup sending is disabled. Review the guarded migration in an isolated database first.
2. A workspace snapshot includes the full job rows, audit, artwork heads, and file manifests. A manifest is not a backup of file bytes. Use the existing administrator-only artwork backup on the fictional job to export its encrypted `.cuart` file bundle separately. Verify the workspace snapshot and exact proof bytes in an isolated restore. The local fixture `tests/production162/artwork_roundtrip.py` exercises the existing artwork export, archive codec, current approval and tamper checks (use the existing app cryptography dependency). Do not restore over production or copy customer artwork for QA.
3. Apply the migration with the LIVE control off. Deploy the reviewed app commit and verify the `jobs.js?v=workflow-guarded-162` marker. Confirm that the three work request forms remain available and the existing job flow is unchanged.
4. On the hosted TEST board, use fictional orders and authorized accounts to verify source choices, private artwork and its approved revision, deposit handling (including an audited early start), finishing, QC returns, handover and reopen. Try the manager approval gate with separate authorized roles. A signed-out request must be rejected. No real records, reminders, or payments should be created as part of testing.
5. Only after these checks pass, enable LIVE creation and verify the three options without creating a production job. Staff can prepare an unlinked job; an existing administrator can approve its start. Any non-admin production manager delegation requires explicit authorization and is empty by default.
6. To pause creation, turn off the LIVE workflow flag. Existing upgraded jobs remain manageable, and their audit trail stays intact. Do not remove the migration while any upgraded job exists.
