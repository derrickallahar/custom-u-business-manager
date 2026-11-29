# Digital proofs — update 135

Open **Products & proposals → Digital proofs → New digital proof**. Choose the customer, enter the proof title and the preparer's name, title and email, and upload the artwork images themselves. The preparer details default to those in your last saved proof after the first use.

Add width, height, units, quantity and caption for each image. Up to eight JPG, PNG or WebP images can share a proof. Choose one or two images per page. Portrait pairs sit side by side; other pairs stack vertically. Images retain their proportions. Entered dimensions are production labels, not a measurement inferred from the photograph.

Save, then **Preview PDF** to review in a new tab or **Download PDF** to save locally. The template uses the official logo, editable preparer details, digital-proof heading, signature line, and **242-676-2328 only** as its contact telephone. The PDF contains reduced-resolution review copies. Keep original production artwork separately.

In **Email this revision**, check the recipient and message, click **Review email**, open its attached PDF, tick the confirmation, and send. The HTML email contains **Approve proof**, **Request changes**, and **Decline proof** buttons; plain-text email also retains the review link. Buttons open a short confirmation page. Request changes focuses a required notes field. Merely opening a link does not submit a decision. Email provider acceptance is shown separately from inbox delivery.

Each decision applies to the exact mailed revision. Saving changes creates a new revision and closes prior links for new decisions. Prior images, metadata, emailed PDFs and customer decisions are retained. Use the revision selector to preview or download earlier versions. Approval does not change a job's production-artwork approval or record a payment.

The sender, assigned reporting manager and active administrators receive in-app alerts and an email alert. Reporting assignments remain in **Staff & access**. Managers need view access to the relevant document area. Test-mode customer responses remain separate from live decisions and suppress staff email alerts. Private links expire after 90 days.

Existing permissions apply: **View products + View customers** to open proofs, **Edit products** to create/revise them, and **Send client catalogues and digital proofs** to email them. Approved-computer and office-network rules continue to apply.

## Release checks

- Isolated PostgreSQL tests: signed writes, private table access, permissions/network checks, revision preservation, stale-link rejection, response idempotency/conflicts, manager/sender/admin deduplication, test isolation, one-time email claims and backup snapshot.
- Flask tests: image validation and upload, protected endpoints, PDF preview/download, email preview with exact retained bytes, explicit send, no retry after uncertain claim, no transmission after mismatched readback, public read-only review and test-recipient routing.
- DOM interaction tests: separate create page, customer selection, two uploads, editable width/height, save, PDF links, email preview/confirmation, unsaved-preview invalidation, email action choices and required change notes.
- Deterministic PDF tests: 1, 2, 3 and 8 images, pagination, dimensions, single telephone, no customer phone leakage, invalid dimensions and corrupt images rejected. Single-image and paired-portrait layouts visually checked after rendering.
- Encrypted backup recovery preserves proof images, revisions, emails, responses and notifications. Existing quote email buttons/response flow regressions pass.

Tests use isolated records and fake mail transport; no customer or staff test emails are sent. The migration adds proof tables and functions and broadens the existing reporting-manager picker. It does not alter existing quotes, invoices, payments, staff permissions or time-off rules.
