# Historical migration (local only)

The archived Python generator retained structured PaymentRecord JSON under data/payment_records and optional StagedProject JSON. Those are the source of amounts and payment facts. A PDF alone is not enough to prove a payment or a project association.

Use a private reviewed migration bundle with format "invoice-generator-legacy-migration", version 1. It contains:
- business: current business profile (name, timezone, optional contact/banking fields), currencyCode and locale.
- customers: array of {key, profile}; deliberately assign a stable key to each actual customer. Do not merge similar names automatically.
- records: array of {customerKey, record, invoice, receipt?, method?}. record is the unchanged Python PaymentRecord object (snapshot, payment, receipt_number, receipt_path). invoice is {sequence, sourceName, original}. original is {kind:"pdf", byteLength, base64} from the actual matching file, or {kind:"missing"} when the original is known unavailable. receipt uses the same fields plus date (verified original receipt date). Never infer receipt date from the payment date or file modified time. Supply method only when known.
- projects: array of {customerKey, currencyCode, record}, with the unchanged archived StagedProject JSON and exact matching invoice numbers.

Confirm each source mapping and use only genuine originals. The app does not open historical paths or fetch files. Current supported legacy series are INV-YYYY-NNN and RCT-NNN (case preserved). Historical receipt sequences are global in the Python tool; reconcile all later reservations, and set next unused floors for affected years before enabling native numbering. Existing native identifiers use a separate format. Source names are metadata only; download uses a safe basename and original bytes.

Missing originals stay missing and cannot be downloaded as originals. Do not use a recreated PDF as an original. Import time is registration metadata, not a verified historical issuance instant; civil issue, due and payment dates come from source evidence. Legacy logo paths are not resolved; available PDFs retain their original logos. The current business logo can be uploaded separately.

Native-compatible staged records require the exact agreed split, one calculated stage charge and paid deposit before final. Other historical exceptions require reconciliation; never change amounts to force a fit. Unnumbered receipts, zero-value confirmations, unknown receipt dates, missing structured snapshots and ambiguous mappings require explicit review outside automatic conversion.

Create a bundle locally; keep the source, bundle, PDFs and backups outside Git.

The local helper `node scripts/build-legacy-bundle.mjs <mapping.json> <new-output.json>` builds this bundle without changing sources, without network access, and without automatic matching. Put both mapping and output outside Git. The mapping has the same business, currencyCode, locale and customers fields. Each records entry uses `recordPath` instead of `record`; each invoice/receipt mapping uses `originalPath` instead of `original`, with `null` for a known missing original (provide sourceName). Each projects entry uses `recordPath` instead of `record`. Paths are relative to the private mapping file or absolute. Receipt date is mandatory and must be verified separately. The helper refuses overwrite and output inside the repository. The app performs the authoritative financial validation. Open Settings → Local storage, validate the bundle, review counts and totals, restore into an empty browser ledger. Keep numbering locked until all later number reservations are reconciled. Export a native backup after successful import. Do not migrate real data during implementation tests. 
