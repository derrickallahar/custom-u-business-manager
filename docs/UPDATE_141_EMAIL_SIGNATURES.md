# Custom U customer document signatures — release 141

Customer emails for quotes, invoices, client catalogues and digital proofs now append the actual signed-in sender’s saved business identity. The title appears on its own line below the name, followed by the work email and office number 242-676-2328. The official Custom U logo appears underneath and links to https://www.custom-u.com, followed by Create Your Vision. The HTML email embeds the bundled logo as an inline attachment; the plain-text version includes the same identity and website.

The owner confirmed these profiles:

| Account | Name | Title on the next line |
| --- | --- | --- |
| handran@custom-u.com | Handran Miller | Graphics & Production |
| derrick@custom-u.com | Derrick Allahar | General Manager |
| sales@custom-u.com | Sales Team | Intentionally blank |

Administrators maintain names and titles in Team hub → Employee profiles. Work email comes from the authenticated account. Staff and HR managers cannot change profile names/titles or override the saved preparer identity on proofs. Administrators may change proof details by saving a new revision. New proofs use the current saved identity, including for administrators. A team account may have a blank title. Existing proof revisions retain their original preparer details.

The email preview shows the complete signature as read-only content. The signature is frozen in the retained message and session-bound review token. A profile change between preview and send requires a fresh review. Existing quote/proof approval buttons, PDF attachments, delivery history and duplicate-send guards remain in place. The verified From address and configured Reply-To are unchanged. Automated reminders and internal system notices are not assigned an individual signature by this release.

## Deployment

Apply supabase/migrations/20261130171633_document_sender_signatures_141.sql before the app deployment. It adds a minimal current-user identity RPC using the existing gated Team function, and updates profile/proof permissions and defaults. No new tables, public employee directories or private HR fields are exposed. Existing authentication, approved-device and office-network checks still apply. The three approved profile details are recorded separately using the existing audited profile writer; other employee data is preserved.

Publish production_history with this release. No new runtime settings or data upload is needed. Refresh any open compose/proof screens after deployment; old unsent review tokens must be refreshed. Previously sent emails, PDFs and proof revisions are preserved.

## Validation

- SQL tests: repeatable migration; anonymous and blocked-network denial; only the current user's five business fields returned; administrator-only name/title edits; other HR edits preserved; protected staff proof name/title/email; administrator overrides; historical proof identity; current defaults; Sales Team without a duplicate title.
- Five new Python signature tests: all four customer document flows; exact retained messages/PDFs; signature change invalidates preview; repeat sends cannot resend; missing identity and client-supplied override rejection; safe escaped HTML; title line placement; PDF identity text; CID PNG attachment through a fake provider.
- Twenty-seven related Python tests: customer response buttons, proof save/upload/PDF/email, dated invoice payments, retained attachments and custom-domain protections.
- Browser DOM tests: quote/invoice/catalogue signature previews; administrator/staff proof fields; title line and linked logo; preview invalidation; proof upload/save retry and dimensions; explicit customer confirmation; existing administrator attendance controls and profile permissions.

No real customer email is sent by the tests. Inbox-specific image display remains subject to the recipient's email client settings.

The production migration and approved profile updates were applied successfully. Security and performance advisor groups are unchanged from the pre-update baseline; the health advisor reports no findings.
