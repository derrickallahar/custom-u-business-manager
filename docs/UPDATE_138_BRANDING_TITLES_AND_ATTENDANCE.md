# Update 138 — Customer branding, administrator-controlled titles, and missed workdays

Customer proof, quotation, invoice, catalogue and mockup PDFs now use **Create Your Vision**. The shared printable branding also adds it to receipts, statements, credit notes and other customer print views; payment-reminder PDFs use it too. The old proof slogan is removed. Previously emailed PDF snapshots and original imported documents retain their historical content.

Employee job titles are maintained by administrators in **Team hub → Employee profiles**. HR managers can still maintain other employee details. New staff proofs take the saved job title; staff cannot type a replacement or bypass this rule through the API. An administrator can change the title on a proof. Existing proof revisions keep their saved title when a staff member edits other details. If no official title is set, the staff member sees a message to contact the administrator.

In **HR → Time Clock → Time records**, administrators can select **Add a missed workday — administrator only**, choose any staff member, and enter the actual start, finish and reason in Nassau time. Existing records use **Correct a missed or incorrect clock time**. Corrections and manually entered days are audited. Manual days have no fabricated original punches; their verified interval is stored separately and identified in the timesheet CSV. Duplicate days, overlapping intervals, future finishes and intervals longer than 16 hours are rejected. Retry protection prevents duplicate saves. The history viewer's ambiguous SQL alias is also fixed.

Reviewed actual work is counted, including early work. Manual days do not automatically award time-off credits. Payroll handoff and the separate time-off credit export remain separate. The personal-leave notice period remains 24 hours; vacation remains 14 calendar days.

## Validation

- Isolated PostgreSQL-compatible migration tests, including applying the migration twice: administrator-only profile titles and missed-day entry; staff title tampering rejected; HR manager access to other profile fields; staff/network gates; preserved proof titles; duplicate/retry/conflict and overlap guards; manual-day correction history; early minutes, weekends and zero-work entries.
- Python/API tests: backup validation and replay, SQL/Python attendance totals agree, CSV contains verified minutes and separate corrections, and Nassau date/time conversion.
- Browser-DOM tests: administrator missed-day form and employee selection, hidden form for other roles, correction controls, locked profile/proof title fields, and a clear missing-title message.
- Existing proof upload/save/retry/PDF/email controls and early-work review screens pass regression checks. No test email was sent and no production employee time records were changed.
- Rendered and visually inspected proof, catalogue, quote and invoice PDFs. Text checks verify the slogan, and proof dimension arrows remain intact.

## Deployment

Apply `supabase/migrations/20261130134355_customer_branding_staff_titles_and_manual_time_138.sql`, then deploy the production source. It replaces three existing private functions without changing table permissions or existing customer/HR records. No runtime-setting change is required. Refresh open Business Manager pages after deployment.
