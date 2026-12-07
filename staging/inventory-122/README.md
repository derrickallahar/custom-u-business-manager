# Inventory scanner test in hosted staging

This branch adds the Inventory search and item-detail screens to the existing fictional Business Manager staging pilot. It contains one fictional item, Mug / White 11 oz, with barcode `CU-T-00000001` and a fixed sample count of 21. Stock entry, receiving, issuing, and other inventory writes are unavailable. The test does not install a database migration or connect Inventory to live data.

## Deploy only to the existing staging app

1. In DigitalOcean App Platform select the **existing fictional staging app** at `oyster-app-ami87.ondigitalocean.app`. Do not select the production app at `manager.custom-u.com`.
2. In **Settings → App Spec → Edit**, change the staging web service’s GitHub branch to `staging/inventory-scanner-122`. Keep the repository, root source directory, `python cloud_main.py` run command, encrypted settings, and all other configuration unchanged. Save and deploy the staging app. This does not require a new service.
3. After the deployment is healthy, check `/healthz` for `"inventory_staging": "lookup-only"`.
4. Sign in with an existing fictional staging administrator. Open **Inventory · scanner test**, focus **Scan barcode or search**, then scan the same label used in the offline test. The screen should open **Mug / White 11 oz**, show 21 each, and confirm **Stock count unchanged**. Repeat the scan to check consistency. You can download the label from the item page.

No production deployment, database change, cost increase, new account, or stock count is needed for this test. To remove the test later, switch only the staging app back to its prior branch and redeploy.

If startup fails, the deploy log reports a fixed `STAGING_…` code that distinguishes authentication, connection, certificate, database readiness, and other startup errors. No credentials, addresses, or raw exceptions are printed. A subsequent health-check connection refusal is expected when startup has already stopped.
