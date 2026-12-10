# Invoices · Outstanding only

In **Invoices**, use **Balance → Outstanding only**. The filter includes
issued live Business Manager invoices with a positive balance after applied
payments, credits and refunds. This includes part-paid and not-yet-due
invoices. Fully settled, credited, deleted, unissued and test documents are
excluded. Search, invoice date/number sorting, and paging still work.
**All balances** remains the default. Archived ShopVox records have a
separate current-balance screen at **Imported balances** for administrators.

The filter is applied server-side before counting and paging results. It
uses the existing invoice-view permission and settlement calculation. No
separate permission or invoice, payment, credit or balance write is added.

## Local verification

- `node tests/test_invoice_outstanding_filter.mjs`
- `node tests/test_invoice_outstanding_ui.mjs`
- `PYTHONPATH=production_history python tests/test_invoice_outstanding_api.py`

Release after approval by applying the
`20261210152648_invoice_outstanding_filter.sql` migration before deploying
the invoice screen. The migration adds a list-only branch and is safe to
reapply to the same invoice-list definition. No production or staging data
was queried or changed for this implementation.
