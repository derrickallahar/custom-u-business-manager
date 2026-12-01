# HR Onboarding 143 — historical interruption checkpoint

Superseded by [the completed staging report](ONBOARDING_143_STAGING_REPORT.md). The implementation and hosted staging tests described as pending below were subsequently completed. This file preserves the earlier recovery checkpoint only.

User boundary: staging only; do not merge to main, publish to production, notify staff, or assign a live employee plan. No automated reminders or sensitive payroll/bank/ID fields.

## Status on 30 November 2026

Implementation was written in the execution workspace, and the local PostgreSQL/PGlite functional tests passed. The workspace then became unavailable during hosted staging installation. This branch checkpoint is NOT the completed module or a production release. The implementation files are still in the unavailable workspace and have not yet been copied into this remote branch.

Production remains at commit 0cb0556e294dbef3229d575a290cfdba40e99a7e. No production mutation was made for this request.

The existing Supabase staging project vgzvihrimfalvdfqpvuk was restored from paused to ACTIVE_HEALTHY. Its old v076 pilot schemas are intact. A minimal, isolated synthetic auth/access fixture schema was installed (migration onboarding_staging_fixture_143, version 20261130213544). Its auth.users count was still zero at the last check. No employee accounts, assignments, notifications or emails were created there.

The main onboarding migration was attempted but NOT applied. Read-only checks after both interrupted attempts confirmed public.custom_u_onboarding_143(jsonb) and onboarding_templates_143 are absent, with no matching migration running. Do not assume either attempted apply succeeded.

## Implementation prepared locally

Repository: /workspace/scratch/b2fc20c56671/repos/custom-u-business-manager
Local branch: codex/hr-onboarding-143

New files:
- supabase/migrations/20261130212646_hr_onboarding_143.sql
- production_history/onboarding_api.py
- production_history/onboarding_starter_143.json
- production_history/static/onboarding.html
- production_history/static/onboarding.js
- tests/support/onboarding_fixture_143.sql
- tests/test_onboarding_143.mjs
- staging/onboarding143/bootstrap.sql

Modified files:
- production_history/production_app.py
- production_history/workspace_ui.py
- production_history/static/hr.html
- production_history/static/hr.js

Do not include the pre-existing untracked tmp/ folder in a commit.

Features prepared:
- Reusable, versioned templates; assignment copies tasks and template content.
- Day 1 = start date, Week 1 = start + 6 calendar days, Day 30 = start + 29.
- Explicit administrator-controlled onboarding manager grants and per-employee scopes.
- Employee tasks owned by the employee; separate management checklist owned by the selected manager.
- Optional task reviewer; review-required completion only by the designated authorized reviewer after submission.
- To do / Ready for review / Done, blocker note, original copied due date, server timestamps and actor audit.
- Server/database row filtering excludes other employees and management-only tasks; no raw-table staff grants.
- Starter: 9 employee tasks and 3 management tasks, exactly as requested.
- Feature gate CUSTOMU_ONBOARDING_ENABLED=1; disabled by default.
- HTTP adapter uses existing authenticated sessions and production network/device gates when eventually enabled.
- Client request IDs and fixed assignment IDs retained for retry deduplication.

## Passed checks

node tests/test_onboarding_143.mjs passed against local PGlite using fictional users:
- calendar, leap-day, year-boundary and DST-independent date calculations
- frozen assigned plan after template edits
- employee -> reviewer -> returned for changes -> resubmitted -> Done
- only designated reviewer can complete a review-required task
- actor and timestamp history
- employee sees 9 own tasks and no 3 management tasks, IDs or hidden counts
- other employee and unrelated manager cannot read/update known plan/task IDs
- manager scope revocation applies immediately
- raw table and anonymous RPC access denied
- duplicate/conflicting requests, stale versions and owner/due-date field tampering
- template deactivation leaves existing plans intact

node --check production_history/static/onboarding.js passed.
Python compilation of onboarding_api.py passed.

These are LOCAL tests. Hosted staging integration, HTTP/DOM tests and visual QA are not yet complete.

## Remaining work before a preview

1. Restore access to the existing execution workspace; inspect and preserve its changes.
2. Inspect staging again before applying the migration; avoid duplicating any operation that completed asynchronously.
3. Apply the tested onboarding migration only to vgzvihrimfalvdfqpvuk.
4. Seed fictional Auth identities and staff fixture rows only; never use real employee details or send signup emails.
5. Test the actual staging RPC through authenticated fictional users and run security/performance/health advisors.
6. Complete Flask permission/feature-gate and DOM workflow tests. Check retry behavior and private-data clearing.
7. Provide a staging preview without a production deployment. Planned option: a downloadable standalone HTML preview of the same UI that signs into fictional staging Auth accounts and calls the real staging RPC. It must contain no service-role key or embedded password. Keep any test credentials out of Git.
8. Verify the preview and document how the user can try manager, employee and reviewer views.
9. Commit the full source/test changes to this branch only. Do not merge or trigger the main-branch DigitalOcean production deployment.

The staging bootstrap intentionally refuses to run when custom_u_production already exists or auth.users is nonempty. It must never be run on production and must not be reapplied now that its successful staging installation is confirmed.
