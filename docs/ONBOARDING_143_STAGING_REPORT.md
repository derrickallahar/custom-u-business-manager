# HR Onboarding 143 — staging verification

Superseded by [Editable HR Onboarding 144](ONBOARDING_144_RELEASE_CHECKS.md) for the authorized onboarding-only release.

Completed 30 November 2026. Staging only; production release 142 is unchanged. This report supersedes the earlier interrupted-work checkpoint.

## Behavior

- HR → Onboarding is behind `CUSTOMU_ONBOARDING_ENABLED=1`, off by default.
- Versioned reusable templates can be deactivated for future assignments. Assignment copies the template and each task into an independent plan.
- Day 1 is the employment start date; Week 1 is start + 6 calendar days; Day 30 is start + 29 calendar days. Weekends count; dates do not shift with daylight saving.
- Assignment selects the employee, management checklist owner and designated reviewer. Each copied task has its own owner, optional reviewer, due date, status and blocker note.
- Employees own their employee-facing tasks. Review-required tasks move To do → Ready for review → Done. Only the designated reviewer, still authorized for that employee, can approve or reopen an approved task. Reviewers may return a submission; owners may withdraw it. Tasks without a reviewer can be completed by their owner.
- Every task mutation records actor, server time and before/after values. Version checks prevent stale overwrites; request IDs protect retries.
- Admins grant onboarding-manager access for explicit employee scopes. An existing HR-manager label alone does not grant access. Management checklists are separate. Employees cannot read management task details, IDs, audit rows or counts. The copied template is not returned wholesale to employees.
- Personal Assistant contains the requested 9 employee tasks and 3 management-only tasks. Payroll setup is a completion check only. No document uploads, bank-detail fields, payroll integration, staff messages or automated reminders.

## Checks passed

| Layer | Verification |
|---|---|
| Local PostgreSQL/PGlite | Leap-day, year-boundary and DST dates; frozen template copies; owner/reviewer transitions; exact audit actors; direct-table and anonymous denial; employee isolation; management filtering; scope revocation; stale updates; retry conflicts; protected-field tampering; inactive templates |
| Hosted staging Auth and REST | Six fictional sign-ins; file-origin CORS; copied template/date behavior; submission/return/approval; audit records; manager scopes; guessed other-employee plan/task IDs denied; management task IDs denied to employee; anonymous denial; revoked reviewer immediately denied |
| Flask API — 4 tests | Disabled feature returns 404 without provider calls; sign-in required; cross-origin writes rejected; operation allowlists; no-store responses; live access recheck; invalid provider response; payload size limit; HR/shell integration |
| UI DOM regression | Employee sees 9 tasks; manager sees 12 with separate checklist; safe text rendering; submission with blocker; assignment dates/owner/reviewer; template editing; denied access clears content |
| Compiled preview | File-origin startup; explicit sign-in; staging-only endpoint; no embedded password or persisted tokens; logout clears content; no script errors |
| Existing time-off regression | 24-hour personal notice and 14-calendar-day vacation rules pass, including DST, enforcement, UI and training history |

Hosted inspection confirms RLS is enabled on all seven onboarding tables; neither anonymous nor authenticated clients have direct SELECT privileges. Staff access goes through the checked RPC.

Staging security/performance/health checks completed. No database permission finding was reported. The Auth advisor reports leaked-password protection is disabled on the test project; its six accounts use a randomly generated test password. See [Supabase password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) before considering general-use staging accounts.

Real-browser visual QA was unavailable in this environment. DOM and hosted HTTP/Auth tests passed; the owner preview is the remaining visual acceptance step. The hosted staging fixture uses a minimal fictional-only session contract because the older project lacks the current Business Manager identity schema. Production office-network/device gates were not changed; integrated Flask routes retain existing session checks.

## Staging setup and preview

- Staging project: `vgzvihrimfalvdfqpvuk`; no production project changes.
- Bootstrap `onboarding_staging_fixture_143` establishes the missing fictional Auth/staff contract. Never apply this bootstrap to production.
- Feature migration: `supabase/migrations/20261130212646_hr_onboarding_143.sql`, applied to staging as `hr_onboarding_143`.
- Six fictional accounts at `@onboarding.example.invalid`: admin, manager, reviewer, alex, blair, other-manager. No sign-up/invitation mail was sent.
- Two fresh Personal Assistant plans (Alex and Blair) plus one clearly named verification plan. No live employee is assigned.
- `CustomU-Onboarding-Staging.zip` contains a self-contained HTML preview and private access instructions. Extract it, open the HTML in Edge/Chrome and enter the test password from START-HERE.txt. Internet access is required. No production installation is needed.
- Choose Alex to submit work, Riley to approve, Morgan for scoped progress/checklists, Blair to verify isolation, or Administrator to edit templates and scopes. Use the plain Personal Assistant plan; the verification plan records automated checks.
- The password is absent from source control and HTML. Sessions stay only in memory. This preview is not a public deployment.

## Reproduce

From repository root, with existing test dependencies installed:

```sh
node tests/test_onboarding_143.mjs
node tests/test_onboarding_ui_143.mjs
PYTHONPATH=production_history:tests python -m unittest tests/test_onboarding_api_143.py -v
python staging/onboarding143/build_preview.py /absolute/output/CustomU-Onboarding-Staging.html
node tests/test_onboarding_preview_143.mjs /absolute/output/CustomU-Onboarding-Staging.html
ONBOARDING_TEST_ACCESS_FILE=/private/fixture-access.json python tests/test_onboarding_hosted_143.py
node tests/test_leave_notice_128.mjs
node tests/test_leave_notice_ui_128.mjs
```

The hosted test checks the exact staging URL and fictional IDs. Re-running creates another named verification plan. Keep passwords out of commands and git.

## Before a later production release

Production publish is not authorized. Review the preview first. A later authorized release should apply only the feature migration, deploy reviewed source, deliberately enable the flag and grant actual manager scopes. Do not copy fictional users, staging bootstrap or fixture permissions. Add onboarding records to the downloadable HR backup/recovery workflow before operational rollout; v1 currently retains them in the staging database and audit tables, not in the existing HR backup download. Confirm production session/device/network integration and visual acceptance before enabling live assignments. Deployment must not create plans or notifications.
