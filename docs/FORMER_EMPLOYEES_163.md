# Former employees and historical payroll

1. As an administrator, open **Team hub → Employee profiles → Former employees**.
2. If the person already had a staff account and their access is inactive, use the existing record and retain their payroll history. If they never had an account, select **Add former employee**. Enter their name and the last day worked if known. This creates only a payroll profile. It does not invite the employee, create authentication credentials, or change an existing account.
3. Choose **Open pay profile** and enter the salary and NIB information effective for the old pay period. Set verified opening totals for the payment year as applicable, then use **New pay run** and choose the original month. The final calendar month remains available when employment ended before month-end. Enter actual hours and review the resulting pay.
4. For payments already made, use the original bank date, amount and reference, and the historical payment workflow where applicable. PDFs stay private. No bank payment, email or new portal access is created.

The database migration must be applied before the application build. It preserves all existing payroll IDs, paid snapshots and access permissions. It introduces a private payroll subject registry and preserves foreign keys to either a staff identity or a payroll-only record. Existing pay run records are not edited. Payroll backups include the registry. The old payroll endpoints continue to handle their original staff workflows.

Synthetic SQL, browser and API tests cover adding a former employee, existing inactive staff with retained payroll, older salary and payment dates, only one private payslip, retry protection, and no user account or permission grant. Do not add test employees or record a payment in production to verify deployment.
