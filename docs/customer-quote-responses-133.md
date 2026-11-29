# Customer quote responses — release 133

Newly sent quote emails include a private review link. The customer opens the retained PDF, enters their name, and confirms **Approve quote**, **Request changes**, or **Decline quote**. Changes require a comment. Opening a link never records an approval.

Administrators, the employee who sent that quote email, and that employee's assigned manager receive an in-app notification and an email alert. A person filling multiple roles receives one notification. In **Staff & access → Quote response manager assignments**, choose the employee, their manager and **Save manager assignment**. The manager must have active **View quotes** access. No reporting relationships are inferred from HR permissions. Without an assignment, only active administrators and the active sender are included.

The Quotes list and saved quote show the customer response separately from Finalised/Draft. The Quote responses link shows the response, date, customer name, comments and email-provider outcome. Marking an alert as read affects only that user's account. Provider acceptance is not confirmation of inbox delivery.

A response applies only to the emailed revision. Editing a finalised quote preserves earlier responses and requires sending the new revision for a new approval. Expired or revised quotes cannot be approved through old links. Links expire after 90 days. Customer approval does not create an invoice, record payment or release a production job. A saved response cannot be overwritten by repeat or conflicting clicks; contact Custom U to change it. Test responses are labelled TEST and do not send notification emails or count as live approvals.

Previously sent emails remain unchanged. To send an existing quote with the new response link, review and send it explicitly. A small email-specific PDF instruction differentiates this new attachment from older attachments; the existing duplicate-send protection remains in place.

## Deployment and recovery

Apply `supabase/migrations/20261129142755_customer_quote_response_133.sql` before deploying the application. Existing email runtime settings are reused; no new secret is required. No emails are sent by migration or deployment. New private records retain responses, recipient notifications, manager assignment history and email attempt outcomes. Existing quotes, invoices, payments and employee permissions are unchanged.

The encrypted workspace backup includes the response audit extension. The recovery utility validates cross-references and manager assignment history, restores the extension in SQLite, and compares the restored data. Older backups remain valid. Alert attempts are claimed once before sending; pending work resumes when a recipient opens Business Manager. An attempted or uncertain alert is not automatically resent, preventing duplicate notifications after a network timeout. In-app notifications remain available when email fails.

## Verification

Isolated database tests exercise explicit responses, private access, duplicate/conflicting submissions, stale revisions, expiry, recipient routing, overlap, manager permissions, test isolation, outbox claims and backup inclusion. Python tests cover signed public requests, cross-origin rejection, preview fidelity, fake email transport and backup integrity. Browser DOM tests cover response choices, comments, double clicks, manager assignment and private-screen clearing. Existing invoice-payment, PDF preview, document editing and conversion checks are rerun. All email transports in tests are fake; no customer or employee emails are sent.
