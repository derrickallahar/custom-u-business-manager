# Editable HR Onboarding 144

**Released: onboarding only.** Production commit `b8499eb218fc4181a9df5467e49032b8c62e9a48` is live at https://manager.custom-u.com/hr/onboarding. The hosting `/healthz` rule was corrected to preserve the full path; both hostnames now return the expected JSON health response. The release contains the 13 explicitly reviewed onboarding/integration files and migrations, with no payroll source, staging fixtures or test accounts.

Production verification passed: the served onboarding script matches the tested source byte for byte; the page and HR navigation load; signed-out read/write calls are denied; wrong-origin writes are denied; administrator home and the Personal Assistant date preview work under authenticated database permissions; all seven onboarding tables have RLS and deny direct anonymous/staff reads; the legacy RPC is disabled. The final check found zero plans, tasks, audit rows and manager grants. No employee was assigned or notified. Existing non-onboarding database functions retain their pre-release fingerprint. See `ONBOARDING_144_PRODUCTION_CHECKS.json` for the release manifest and HTTP evidence.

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

The user reported that the staging preview works. Staging coverage includes DOM interaction tests and real Auth/HTTP tests with fictional accounts. A production browser check confirmed that the onboarding page renders and hides private content while signed out. Production administrator home and preview were checked through the database RPC with authenticated permissions and an existing session; no browser sign-in or real employee workflow was performed.

Staging security/performance/health checks reported no onboarding database finding. The existing staging Auth warning is leaked-password protection disabled; fictional test accounts use a random test credential. No production Auth setting was changed.

## Release isolation and rollback

The production payload is an explicit allowlist of onboarding routes/UI/rules, the HR navigation and encrypted-backup integration, and onboarding migrations 143/144. It does not include `staging/`, payroll/payslip code, fixture accounts or test plans. Source is based on the current production head rather than merging the entire staging branch.

Apply only the onboarding feature migrations to production, never either staging fixture script. Keep `CUSTOMU_ONBOARDING_ENABLED=0` as an emergency feature-off option; release default is enabled. Reverting the application commit hides the module while retaining its records. Do not drop onboarding tables during a rollback. Backups include onboarding in HR → HR settings → HR backup. Recovery SQL generation is provided by `production_history.onboarding_rules.recovery_sql`; it requires matching staff/Auth identities and an empty onboarding target and does not execute automatically.

All production release-gate checks listed above passed. Payroll and payslip code, delivery and notices remain excluded from production; their brief remains on the staging branch. Automated onboarding reminders are off. Assign no real employee plan until the employee, start date and reviewer are confirmed.


## Existing platform findings

The before/after Supabase security, performance and health checks completed with no new onboarding finding. Existing unrelated warnings were unchanged: two anonymous reminder-worker definer functions, twelve authenticated definer functions and disabled leaked-password protection. These were not changed by this release. Reference: [function-execution checks](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) and [password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
