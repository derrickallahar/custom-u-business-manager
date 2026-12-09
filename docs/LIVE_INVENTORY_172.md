# Live Inventory

Find **Inventory** under **Products & proposals** in the Business Manager sidebar. Inventory starts empty in both TEST and LIVE. There is no import, opening balance, or automatic stock deduction from a quote, invoice, or job.

1. Start in **TEST**. Create a fictional item, save it, and download the Code 128 label. Print at Actual size or 100 percent. Scan into **Scan barcode or search** to open the item.
2. For real stock, switch to **LIVE**. Create each item or variant with the right counting unit. Record the actual opening count as a receipt. Scanning is a lookup and never changes quantities by itself.
3. Use **Receive / return stock** or **Issue / remove stock** and confirm the movement. The movement records who made it, when, and the previous and resulting quantities. Use an administrator count correction for a physical stock count.
4. Administrators can set **View inventory**, **Receive / return inventory**, and **Issue / remove inventory** under **Staff & access**. No existing staff member gains any inventory permission automatically.

New encrypted workspace backups include the inventory ledger and its audit history while retaining all previously exported workspace sections. Offline verification and extraction of inventory data require the separate Inventory recovery update, which is not part of the public application release.

## Release and verification

Apply `supabase/migrations/20261207211319_live_inventory_172.sql` before deploying the Business Manager build. It adds private, initially empty stock tables and preserves existing account permissions. No customer documents, stock balances, payroll, reminders, or staging settings are changed by the migration.

Verify the release health indicator, sidebar, signed-out denial and empty ledgers. Use only synthetic data for software tests. Register actual stock only when it has been physically counted.
