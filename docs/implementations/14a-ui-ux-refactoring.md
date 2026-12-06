# Implementation 14A — UI/UX refactoring

Mandatory pre-release gate after Implementation 14 and before Implementation 15. Start from the approved, merged QA baseline on implementation/14a-ui-ux-refactoring. Do not start this work while another writer is integrating Implementation 14.

## Reference and intent

Adam Wathan and Steve Schoger, *Refactoring UI*, v1.0.2 (user-supplied 218-page PDF). The page references below refer to that copy. Use the principles, not copied screens, illustrations, layouts or reproduced chapters. Keep the private reference PDF outside the public repository. This specification is the durable, original project-specific interpretation; local Codex may use the user's private copy if supplied outside Git.

Refine the existing application into a calm, professional, minimal and trustworthy financial workspace. Preserve Inter, Source Sans 3 for PDF, the existing stack and light/dark/system support. Start with the actual tasks rather than redesigning the shell in isolation. Avoid ornamental complexity and new features.

## Design criteria derived from the reference

| Reference pages | Application-specific criteria |
| --- | --- |
| 7–16, 17–28 | Review real working features in short cycles. Start with structure and hierarchy before color. Choose a consistent professional personality and constrain design choices through shared tokens. |
| 30–54 | Establish primary, secondary and tertiary information and action hierarchy. Make monetary values, dates, state and the next action clear without oversized headings. Use weight and contrast rather than size alone. Remove redundant display labels only where meaning remains explicit; retain all accessible form labels and semantic headings. Give destructive actions restrained entry points and prominent explicit confirmation. |
| 56–86 | Group related fields and content with deliberate spacing. Use a limited spacing/sizing scale. Avoid unnecessarily full-width forms, forced grids and cramped controls. Refine mobile layout first and expand for larger screens; allow dense tables where useful. |
| 88–117 | Use a constrained type scale, legible Inter weights, suitable line heights and text widths. Align related text on baselines, use right-aligned tabular numbers and clear currency labels, and keep links discoverable without making all of them compete for attention. |
| 119–147 | Define consistent neutral, primary and semantic shade tokens in advance, selecting them for actual light/dark surfaces and contrast. Preserve explicit text or icons for states; never convey settlement, errors or warnings by color alone. |
| 150–172 | Use subtle elevation and surface separation to communicate layers such as menus, drawers and dialogs. Prefer a restrained flat workspace to ornamental shadows and unnecessary overlaps. |
| 174–190 | Handle user-uploaded logos predictably in the application UI: contain without distortion, preserve contrast and prevent intrinsic dimensions from breaking layouts. Preserve original bytes and PDF appearance. No decorative stock photography is required. |
| 192–214 | Refine useful default control states and purposeful empty states; remove redundant borders using spacing and surface contrast where accessible. Apply finishing details only where they clarify interaction. |

## Scope and priorities

Audit all six navigation sections, nested screens and existing states using fictional data. Capture a small set of representative before screenshots at desktop 1366x768, mobile 390x844 and narrow 320 CSS px. Record concrete problems and proposed changes in a concise review matrix. Do not assume defects without looking at the current application.

1. Invoice creation, editing, review and PDF preview; invoice detail, original download and issue/retry actions. Clear customer/service selection, line amounts, totals and mobile Edit/Preview without losing dirty state.
2. Manual payment and receipt workflow, staged deposits and final balances, recurring arrangements and period selection. Show exact amount, allocation, eligibility, consequences and confirmation/recovery distinctly.
3. Overview and reporting, invoice/receipt lists, customer and service directory and histories. Improve scannability, filters, page controls, empty results, statuses and consistent amount alignment. Keep date ranges, currency and balance meanings unambiguous.
4. Business setup, settings, numbering, backup review/restore and recovery. Clarify high-risk actions and errors, without removing verification or confirmations.
5. Consolidate shared page headers, spacing, typography, buttons, controls, cards, tables, status labels, dialogs, navigation, feedback, loading/empty/error states and responsive rules. Use existing primitives and semantic tokens before creating variants. Preserve route semantics, keyboard operation, accessible names and focus.

Use the book's iterative approach: establish shared direction on the invoice workflow and Overview, apply reusable improvements across the remaining surfaces, and inspect real populated and exceptional states. No full mockup campaign or parallel redesign framework. Prefer changes to presentation, layout, interaction copy and composition; keep existing financial/domain/persistence contracts intact. Any actual underlying defect discovered must be isolated, explained and covered by targeted regression tests.

## Acceptance

- Compare representative before/after screenshots using the same fictional records, viewport and theme. Demonstrate hierarchy, consistent spacing/type/controls, obvious primary actions and reduced clutter. Keep all generated screenshots local and ignored.
- Check all six sections plus critical nested workflows, light/dark/system, keyboard focus, dialog handling, reduced motion, 320/390/1366 layouts and 200% zoom; preserve labelled inputs, semantic headings, meaningful status text and sufficient contrast. Test long names, long currency amounts, empty/no-result, loading, validation, failure/recovery and unavailable original states.
- Keep exact amounts and original financial meaning, payment and issuance separation, numbering, immutable originals, project gating, recurring selection, backup protection and explicit destructive confirmations. Approved PDF renderer, fonts, numerical geometry, document format and original bytes are outside redesign scope.
- No new runtime dependencies, storage schema changes, new feature scope or decorative network requests. Do not replace working application architecture.
- Run targeted interaction tests while refining, then one final npm run check and the relevant production Chromium and supported-engine regression suites. Update assertions only when deliberate user-facing behaviour changed; never weaken financial checks. Re-run affected performance measurements using the Implementation 14 baseline and the same profiles/fixtures; verify accessibility and no material unexplained regression. Resolve blockers or obtain explicit documented exceptions before release. Preserve local-only privacy.
- Record concise evidence (source principle/page, observed issue, change, screen, check/result, any remaining limitation), update docs/design-system.md to the accepted tokens/patterns, and publish the implementation branch for technical and user visual review. User approval is required before merging and starting Implementation 15. No hosted checks or deployment without authorization.

Keep development lean: small coherent changes, medium reasoning, one writer at a time, no duplicate builds or unbounded redesign. The release is blocked until this milestone is accepted.

Hosted verification is authorised for this milestone. ChatGPT owns implementation, review and CI corrections; no mandatory Codex handoff. Compare post-refactor performance against the recorded hosted baseline in the same measurement profile. The owner retains visual acceptance and separate merge/deployment approval.
