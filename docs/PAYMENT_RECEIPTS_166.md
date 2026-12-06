# Payment-stamped invoice attachments

Automatic receipt emails now attach the invoice revision saved with the payment. The invoice keeps its line items, pricing, VAT and original total. It is stamped **PART PAYMENT** if a balance remains or **PAID** if the balance is zero. The payment section at the bottom confirms the amount received in this transaction and what remained due immediately afterwards. Fully paid copies omit the bank payment instructions.

This changes the automatic customer attachment only. No recorded payments, issued invoice revisions, addresses or delivery history are changed. Previously sent receipts are not resent. The existing duplicate-send, test invoice, reversal and recipient checks remain in place.

The receipt email greets the invoice contact by first name when the saved contact email matches the recipient. If the invoice does not identify a named recipient, the greeting is simply “Good day,”. The message confirms the invoice, amount paid and balance owed. It does not change who receives the email or where replies go.

## Deployment

Apply `supabase/migrations/20261206210339_itemized_payment_receipts_166.sql` before deploying the app. The signed worker claim gains the archived invoice snapshot. During deployment an older worker can ignore the new field, and a new worker can still render the old receipt until the database is updated. Verify both stamp variants with fictional invoices and mock delivery. Existing payment receipt and invoice regression tests cover the signed claim, archived version, PDF output, and duplicate or cancelled deliveries.
