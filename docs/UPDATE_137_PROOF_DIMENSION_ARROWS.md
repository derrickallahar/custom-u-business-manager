# Update 137 — Dimension arrows on digital proofs

Proof PDFs now show a double-headed width arrow above each image and a double-headed height arrow beside it. Arrow endpoints and short extension marks align with the visible artwork edges. Bold labels use each image's saved width, height and units. The existing caption and dimension summary remain below the artwork.

The renderer preserves image proportions and handles one image, two portrait images side by side, or stacked landscape/mixed images. Arrowheads shrink for short spans. Preview, download and newly prepared email attachments use the same renderer. Previously emailed PDF snapshots remain unchanged.

Validation: rendered and visually inspected portrait and mixed-orientation proofs; existing PDF/API tests and editor/upload regression checks. No database migration, runtime setting, or new permission is required.
