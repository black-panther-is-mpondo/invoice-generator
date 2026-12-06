# Implementation 10 — Staged billing

Base: abe45dcd673e78fbfe257d38c440426b96ab001b. Read AGENTS.md and the staged project sections of docs/financial-rules.md. Existing financial rules, V2 ledger, invoice/receipt rendering and original-byte storage are authoritative.

ChatGPT has implemented the project list/detail/editor, generated stage draft workflow, transactional edit/cancellation, project payment history filter, lazy routes and focused adapter tests. Review the supplied changes; fix genuine defects rather than rewrite. No new packages or physical database schema migration intended (three audit operation phase names added).

Acceptance:
- Projects under Invoices; create/search/paginate, active customer, exact agreed amount and deposit %, live domain-calculated positive split. Edit terms only before first numbering; unnumbered generated drafts update atomically and stale reviews reject. Preserve exact idempotent retries, revision/generation checks and archived-customer rules.
- Generate/edit a deposit or final draft with dates, terms and notes only; generated lines and amounts cannot be overridden. One draft creation through the new stage command at a time; existing history remains. Final stage unlocked only after issued full deposit settlement. Existing reserve guard remains authoritative. Review/issue via the real invoice renderer; confirm whole payments through Receipts. Verify stale review and replacement behaviour.
- Project detail shows deposit/final status, derived completion, linked original invoice/payment/receipt and bounded history. Project-specific payment history includes reversed originals. Cancellation/void of an unpaid stage retains its number; dependent final must be resolved before deposit reversal. Cancel project with reason only when no live stage remains; keep historical drafts and numbered documents, block new issuance.
- Verify payment/date errors, navigation guards, cross-tab state, safe retries and responsive layout; avoid unnecessary changes to other screens.
- Format, run focused project tests and add a short real Chromium staged journey (create, deposit issue/pay, final gated then issued/pay, correction/replacement and original downloads). Run npm run check once after fixes. Use fictional sample PDF/receipt; report actual results and local review link. No comprehensive research, repeated benchmarks or coverage campaigns.

Commit and push only implementation/10-staged-billing. Do not merge or deploy. Keep report concise. Medium reasoning. User visual acceptance before merge.
