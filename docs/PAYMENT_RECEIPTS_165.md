# Automatic client payment receipts

The Payments page shows the intended email address before the user records a live payment. The application uses the contact email saved on the invoice, or the invoice's saved customer email if no contact email is entered. It does not infer an address from other contacts. A missing or invalid address leaves the recorded payment intact and the printable receipt available.

Every new real payment on a finalised invoice can produce its own PDF receipt, including partial payments. The customer copy shows the invoice number, payment date, method, amount received and remaining balance after that payment. It excludes internal notes and references. Replies go to the verified Business Manager account that recorded the payment when available, or to the configured business reply-to address.

Email status is shown beside the payment. Accepted means the provider accepted the email, not that the customer has opened or received it. Unknown delivery results are not blindly retried. Refreshing the payment history retries only queued entries never claimed for delivery. A receipt not yet sent is cancelled if the payment is reversed or the saved invoice email changes.

## Deployment

1. Apply the automatic payment receipts migration before publishing the application build. It creates an empty, private queue. There is no backfill, no change to existing payments, and no payment is collected by this release.
2. Delivery uses the existing verified sender, signing configuration and live email mode. TEST invoices and global email test mode never send client receipts. Reopening the invoice can pick up an unattempted queued item if the app was interrupted. The optional existing scheduler can also run `python payment_receipt_mail.py` in the application directory under the same existing email configuration for queue recovery.
3. Verify the Payments page and signed-in receipt status without entering a real test payment. Test with fictional invoices and a mock transport. Use an actual customer payment only when normal business activity calls for it.

Validation includes the PostgreSQL payment and delivery claims, the Payments browser flow, private PDF rendering, partial payment, missing addresses, exact payment retry, reversal before dispatch, an uncertain provider result, test mode and unauthorized access.
