# Update 136 — Proof upload recovery and visible dimensions

An image request could leave the entire editor disabled indefinitely while waiting for a response. The user reported a grey Save button and a filename without a preview. Save also relied on native form validation, which could prevent the submit handler and hide useful feedback above a long form. Production read-only checks found no saved proofs; the exact cause of the interrupted upload was not available from the database logs.

Changes:

- Show a local, explicitly unconfirmed thumbnail as soon as a supported image is selected. Replace it with the editable image card after server validation.
- Bound file reading to 15 seconds and HTTP requests to 45 seconds. Release disabled controls on failure, retain unsaved form contents and the remaining selected files, and provide Retry image upload. Completed files are not added again during a batch retry.
- Put upload and save feedback beside the controls. Validate enabled inputs explicitly on an actual Save click, focus missing fields, read current per-image values at save, and format the default date as ISO independently of locale formatting.
- Keep an upload failure distinct from a saved proof. A failed follow-up read after a confirmed save says that the save succeeded and directs the user back to the saved list.
- Add Width, Height and Units before upload, an Apply size to all images action, and per-image dimension editing. Print a clear Width / Height line below each image, alongside the existing dimension guides. Keep artwork proportions intact.
- No database migration or runtime-setting change. Existing emailed PDF snapshots and revision history remain stored unchanged.

Validation:

- `node tests/test_proof_save_136.mjs`: actual Save clicks; missing and invalid fields; pre-upload and post-upload size entry; independent dimensions for multiple images; failed save followed by retry with the same draft ID; a stalled upload and successful retry; immediate unconfirmed thumbnail; confirmed save with failed reload.
- `node tests/test_proof_ui_135.mjs`: existing creation, upload, saved PDF links, email preview and explicit sending workflow.
- `node tests/test_quote_email_buttons_ui_134.mjs`: existing customer response buttons and confirmation behavior.
- `node tests/test_proofs_135.mjs`: isolated PostgreSQL tests for signed writes, access/network gates, revisions, immutable emailed PDFs, response/notification routing, deduplication and backup snapshot.
- Python proof and quote-email tests: upload → save → readback → PDF, normal photo payloads exceeding the default request-body limit, invalid dimensions, permissions, deterministic PDFs, email safety and backup validation. Test email transport is fake; no real messages were sent.
- Rendered and visually inspected one-image and two-image PDFs. Dimension text is legible below every image; portraits are not stretched or cropped.

Release checks: JavaScript syntax, clean diff whitespace, deployed source equality for the changed editor and template, private endpoints still require authentication, and invalid customer review tokens remain rejected. The authenticated live upload/save needs the user's session to confirm the original network condition is resolved; no synthetic records were inserted into the live workspace.
