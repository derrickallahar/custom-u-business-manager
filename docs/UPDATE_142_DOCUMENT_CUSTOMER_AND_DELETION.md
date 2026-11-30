# Release 142 — Correct document customers and delete documents

Saved quotes and invoices now have a **Change customer** action, including finalised documents. Select the correct active customer and optional contact, review the billing details, record a reason and confirm. The document number, dates, terms, quantities, prices and totals remain unchanged. An invoice uses the new customer’s saved billing address and tax ID; review the VAT invoice / sales receipt selection before saving.

Draft changes require the existing quote/invoice edit permission. Finalised changes require administrator access or the corresponding separate finalised-document editing permission. Staff cannot delete or restore documents.

Administrators can use **Delete quote** or **Delete invoice**, with a reason and confirmation. The document disappears from working lists, statements and reminders, while its number and history remain reserved. The administrator-only **Deleted quotes / Deleted invoices** link opens the restoration screen. Restore keeps the original draft/finalised status and number. This is recoverable deletion; it does not erase the audit trail.

Invoices with any payment, credit or refund history, including reversed payments and draft credits, cannot change customer or be deleted. Use the existing financial correction workflow for those invoices. A quote with a job or a nondeleted linked invoice cannot be deleted. Restore a deleted source quote before its linked invoice. A deleted linked invoice must be restored, rather than creating another invoice for the same quote.

Changes affect the selected document. Linked documents and jobs retain their snapshots. A corrected linked invoice preserves the exact original source quote for its source preview and recovery. Previously sent emails/PDF attachments remain in history. Review and send the corrected document; previous quote approval links cannot approve a changed or deleted revision. Imported ShopVox historical archives remain read-only.

## Implementation and validation

- Migration `20261130173810_document_customer_and_deletion_142.sql` adds an audited action table and narrowly scoped RPCs. Database row locks serialize document changes with payment/revision operations. Version checks, explicit confirmation, request IDs and an audit reason protect retries and concurrent edits.
- Only administrator deletion/restoration is accepted at both HTTP and database boundaries. Existing account, approved device and office-network enforcement continues to apply. Public RPC wrappers use security-invoker permissions; private tables have RLS and no direct staff/anonymous grants.
- Customer changes retain both original quote party and original item data when an invoice is revised independently. The encrypted workspace backup includes the action reasons and audit metadata. The current offline recovery code validates the complete history and preserves it in SQLite; older recovery packages need these updated files.
- PGlite tests apply the migration twice and exercise draft/final customer changes, contacts, role/network/anonymous gates, stale/conflicting retries, invoice/source preservation, admin delete/restore, linked document/job restrictions, financial-history protection and deleted document exclusions from lists, reads, conversion, payments, statements and reminders.
- Browser DOM tests cover customer/contact selection, billing type, unsaved edits, mandatory confirmation, permission visibility, error handling, delete and restore. Existing finalised editing, PDF downloads and conversion tests pass with the new controls loaded.
- Flask/PDF tests verify the corrected customer and billing address, unchanged source quote, route authorization, CSRF/origin checks and read-only GET operations. Recovery tests verify encrypted round-trip retention and rejection of missing/tampered action history.

The release changes no existing quote, invoice, payment or customer automatically. No customer email is sent as part of deployment.
