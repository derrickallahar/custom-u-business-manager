# Business Manager communications update 159

## Staff sound preferences

Use the alert bar's **Alert sound** selector and **Preview sound**. Classic
chime, Soft bell, Bright ping and Low double tap are available. Mute remains
separate from sound choice. Preferences are saved per staff account in that
browser. Existing visual alerts still work with sound muted.

## Document email

Quotes, invoices and client catalogues accept multiple To and Cc addresses,
up to ten combined. Commas and semicolons separate addresses. A duplicate
address across the lists is rejected. The review shows the selected
addresses, reply destination and the exact PDF. Changing any fields
requires a fresh review. Test delivery continues to permit only the test
inbox, without Cc. The canonical audience is part of the durable send claim,
so reordering addresses does not send the same document to the same audience
again. Prior send history and PDF snapshots are retained.

Staff-sent documents and digital proofs set Reply-To to the verified
sender's work email. The optional **Include the admin address for replies**
also adds the existing configured `CUSTOMU_EMAIL_REPLY_TO` address to
Reply-To if it differs from the sender. This does not Cc the original email
or silently forward replies. The recipient's email client controls the
addresses used when replying. Automated reminder and notice routing is
unchanged. Anyone in To or Cc on a quote receives the same customer review
link and can respond, as disclosed in the review.

## Admin dashboard and email

Administrators see new time-off requests, early-start requests, and training
test results (passed and not passed). The dashboard links to the request or
the course results. Read state is per admin. Normal staff and HR managers
without the admin role cannot read this dashboard feed. There is no
backfill of past requests or results.

On the dashboard, an admin can enable **Email me about new requests and
training results**. The delivery goes only to that admin's confirmed
Business Manager email. It contains a generic notice and a dashboard link,
not the employee's name, leave reason or training score. Authoritative
events and pending delivery are saved alongside the underlying request or
result. Claiming an email is idempotent. After a web process interruption
an admin may send still-queued alerts from the dashboard. A delivery whose
outcome is uncertain is not reattempted automatically. Email setup uses the
existing verified sender and signing key. In test mode only the configured
test inbox is eligible.

## Rollout and checks

1. Apply `20261203093000_document_email_recipients_159.sql` and
   `20261203093100_admin_alerts_159.sql` before deploying the application.
   Existing single-address message rows require no data migration.
2. Deploy the versioned web assets and Python handlers. Verify the live
   workspace serves the new asset versions. Production rollout does not
   send email by itself or enable anyone's email preference.
3. Verify with fictional records and a fake mail transport before deployment.
   The target tests live under `tests/communications159/`. Run the SQL
   test with PGlite, the browser test with jsdom and the API tests with
   `PYTHONPATH=production_history:tests`. The API tests reuse the existing
   synthetic document and proof fixtures. No test connects to Resend.
