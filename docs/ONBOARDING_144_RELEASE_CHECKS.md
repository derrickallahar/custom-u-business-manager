# Editable HR Onboarding 144

**Release held at the production gate.** Staging functionality and access checks passed. Before any production database migration or main-branch update, `https://manager.custom-u.com/healthz` returned HTTP 200 with `text/html` and the Custom U Dashboard, rather than the application's expected JSON health response. The older DigitalOcean hostname's health URL returned HTTP 307 to the dashboard root. A fresh, non-cached request reproduced the unexpected health response; the signed-out `/api/session` endpoint correctly returned HTTP 401 with `LOGIN_REQUIRED`. This does not establish an outage or its cause, but the expected production health route could not be verified, so deployment stopped as requested. No onboarding schema, application release, live assignment or notification was applied to production. Resolve and verify this route before resuming the approved onboarding-only release.

Scope: onboarding only. Payroll/payslip requirements are kept in `staging/payroll/PAYSLIP_LAYOUT_AND_RELEASE_CHECKS.md` and excluded from the production source payload. No real employee assignments, staff notifications or automated reminders are authorized.

## User controls

- HR → Onboarding → Templates → Edit template: add, edit, reorder and archive checklist points, free-text questions and tasks. Change wording, instructions, milestone, due-date offset, required/optional status and reviewer. New assignments copy the current template; prior assignments do not change.
- Templates → Preview: choose a start date and preview dates/items without assigning anyone.
- Plans → Assign a template: select employee, start date, management checklist owner and reviewer. Preview first; an explicit confirmation is required to save.
- Open plan → Edit item / Add item to this plan / Reorder items: changes apply to this employee only.
- A submitted/completed item requires Create revised item for review or Explicitly reopen, with a reason. Revisions preserve the old item, answer and sign-off under Archived items and earlier revisions. Reopening retains the answer and the earlier sign-off in history and resets current completion. Archiving never deletes the record.
- Staff may save their own answers and progress, submit for review or withdraw a pending submission. Submitted answers are locked. Only the designated authorized reviewer can sign off; staff cannot edit template structure, management tasks or sign-offs.
- HR settings designates HR managers. An administrator then grants onboarding management for specific employees through Onboarding → Manager access. An HR title alone does not grant access to every employee. Administrators have all onboarding access.

## Dates and starter

Day 1 is start + 0 days; Week 1 is start + 6 calendar days; Day 30 is start + 29 calendar days. Managers may edit template offsets or an assigned item's actual due date. The Personal Assistant starter retains the requested 9 employee items and 3 private management checks. Payroll setup is a completion-only check; there are no bank fields, government-ID fields, uploads or payroll documents in this module.

## Checks completed before production

- Fresh local PostgreSQL/PGlite migration and workflow tests: calendar/leap/year/DST dates; frozen copies; per-plan editing; required questions; answer lock; exact reviewer sign-off; preserved revisions; reason-required reopening; add/archive/reorder; scope and HR-role revocation; malformed payloads; stale updates and retry safety.
- Hosted staging Auth/REST with six fictional users: template copies, dates, blocker notes, review flow, question edits/revisions, archive/reorder, manager scopes, cross-employee and management-task direct-request denial, anonymous denial, preview without assignment.
- Database permission inspection: RLS enabled on all onboarding tables; no anonymous or authenticated direct SELECT; legacy 143 RPC execution revoked.
- UI DOM tests: correct employee/manager views, safe text, forms, assignment values, plan editing, reordering and template editing; forbidden access clears content.
- Flask API tests: feature switch, session checks, origin checks, operation allowlists, payload limits and post-call access recheck.
- HR encrypted export includes the complete onboarding snapshot; audit replay detects changed answers or removed history; empty-target recovery restores all answers/revisions/sign-offs and refuses a nonempty target.
- Existing personal/vacation notice SQL/UI regression passed unchanged.

Real-browser visual automation is unavailable in this environment. DOM tests and real staging Auth/HTTP tests cover the flows; the live page should also be reviewed by the administrator after deployment. This is not a waiver of the functional/access release gate.

Staging security/performance/health checks reported no onboarding database finding. The existing staging Auth warning is leaked-password protection disabled; fictional test accounts use a random test credential. No production Auth setting was changed.

## Release isolation and rollback

The production payload is an explicit allowlist of onboarding routes/UI/rules, the HR navigation and encrypted-backup integration, and onboarding migrations 143/144. It does not include `staging/`, payroll/payslip code, fixture accounts or test plans. Source is based on the current production head rather than merging the entire staging branch.

Apply only the onboarding feature migrations to production, never either staging fixture script. Keep `CUSTOMU_ONBOARDING_ENABLED=0` as an emergency feature-off option; release default is enabled. Reverting the application commit hides the module while retaining its records. Do not drop onboarding tables during a rollback. Backups include onboarding in HR → HR settings → HR backup. Recovery SQL generation is provided by `production_history.onboarding_rules.recovery_sql`; it requires matching staff/Auth identities and an empty onboarding target and does not execute automatically.

The production gate must verify the public page/script, existing app health, signed-out API denial, administrator read access, unchanged non-onboarding database functions and zero assigned live plans. Stop on a failure; do not enable payroll or send a staff notice.
