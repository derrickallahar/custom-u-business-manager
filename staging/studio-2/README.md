# Mockup Studio 2.0 and interactive catalogues

This pilot uses fictional products and prices. It runs in the existing staging Python process with the same two staging flags as the inventory preview. It adds no runtime dependency, paid API, storage bucket, database migration or notification. The production app is separate.

## Try a review

1. Sign in to the fictional pilot as a test administrator and open **Mockup Studio 2.0 & catalogues** from the sidebar.
2. Start with the guest gifts collection. Drag the artwork, turn the tumbler, compare finishes or apply a sample logo to all products. Use **Show print area** to check placement. Physical widths and finishes are estimates. Check the original art and actual stock before any production work.
3. Tick the options to show, review **Edit pricing** and use **Save project** to keep a private editable copy. The optional pilot product picker reads sample selling prices. It never modifies products.
4. Open **Preview catalogue**. Choose a quantity and use **Compare options** to see both tumbler finishes and their prices side by side. Pick a finish and review the draft with sample VAT. Print or save as PDF using the browser.
5. To simulate a customer, choose **Private link** then **Create 2-hour link**. Open the link in a separate private window, change a selection, review the draft and choose **Return selection**.
6. In the staff window, use **Refresh responses**, **Review latest selection**, then **Save test draft**. The temporary draft appears under **Quotes** for the creating administrator. The pilot cannot convert a Studio draft into a job, invoice, order or email. Revoke the link when finished.

## Handling test data

Use synthetic content only. Anyone with the review URL can see the flattened previews and displayed selling prices, and submit choices. Forwarding the link grants that access. Each link tracks opens and changes to the latest response, without identifying viewers. A change to the project starts a separate revision. Reopen the saved revision to load its responses. Revoking a link stops new reads and submissions. It cannot recall a downloaded copy.

Links and drafts last at most two hours and are lost on restart. The pilot keeps up to six links and 50 test drafts in memory on one instance. A project can contain up to 12 options. For large collections, use the portable export.

**Save project** includes editable artwork. Keep this file private. **Export interactive file** contains selected previews and customer-facing prices only. A reviewer can use **Save selection** and return that JSON to the operator for **Load selection** in the matching project. The operator's project supplies the prices. Hosted reviews also validate choices against the shared revision on the server.

## Local checks

Run these from the repository root. The browser test uses Playwright and Chromium on the test machine. Set `CUSTOMU_BROWSER` for a custom Chromium executable. The local fixture binds to loopback and uses synthetic sessions.

```sh
python3 tests/test_hosted_inventory_staging.py
python3 tests/test_studio_staging.py
node tests/studio-browser.cjs
python3 staging/studio-2/build.py /tmp/Custom-U-Studio-2-Staging.html
```

Open the generated HTML in a desktop browser to try the editor, catalogue, PDF and selection files offline. Hosted review links, the product picker and the Quotes panel require the staging app.

After a staging deployment, `/healthz` should report `mode=fictional-staging`, `inventory_staging=lookup-only` and `studio_staging=mockups-2.0`.
