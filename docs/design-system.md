# Application design system

Design for quick entry, clear financial review and predictable navigation. Invoice Generator, InvoiceShelf, Bookipi and Invoice Ninja are references for simplicity. Use original visual treatment, interaction copy and branding.

## Pre-release refinement

Implementation 14A applies *Refactoring UI* by Adam Wathan and Steve Schoger as a design reference. The current visual foundations below are the accepted baseline, not a requirement to freeze every pixel. Make deliberate revisions to shared tokens and patterns only after auditing real screens and validating representative journeys. Prefer a professional, calm and minimal financial workspace. Follow the [14A specification](implementations/14a-ui-ux-refactoring.md) for the source-grounded design criteria and acceptance. Update this document with the final accepted system during that milestone. No changes to the approved PDF layout or financial rules are implied.

## Visual foundations

Use Inter for application text with a 14–16 px starting scale for body and controls, a distinct page heading and tabular numerals in amount columns. Source Sans 3 is reserved for PDFs. Align currency values to the right in data tables and always show their currency. Use Lucide React consistently with accessible names, restrained decoration and status labels paired with colour.

| Role | Light palette | Dark palette starting point |
| --- | --- | --- |
| Primary text and main action | `#171717` | `#FAFAFA` |
| Surface | `#FFFFFF` | `#18181B` |
| Canvas | `#F7F7F8` | `#111113` |
| Neutral border | `#E4E4E7` | `#3F3F46` |
| Secondary text | `#52525B` | `#A1A1AA` |

Use a measured spacing scale with a 4 px base, simple outlines, generous whitespace and restrained status colours. Use visibility and spacing to group content. Keep animation limited and respect reduced motion. Use light, dark and system modes, with the selected preference persisted. Validate semantic state colours, focus indicators and form boundaries on actual backgrounds. Use compact tables and amount summaries without decorative gradients, heavy shadows or unnecessary charts.

## Application shell

The shell uses a 56 px header and a 232 px desktop sidebar that collapses to 64 px. Below 768 CSS px, the header menu opens a modal Radix Dialog styled as a drawer. The sidebar and drawer share the same navigation links. The current link uses a side indicator, stronger text and `aria-current="page"`. Collapsed links retain their names and show Radix tooltips on focus or hover.

Page headings use 24 px on narrow layouts and 30 px on wider layouts. Section headings use 16 px, and body, labels and supporting text use 14 px. The shell uses 40 px controls and a 2 px keyboard outline. Input borders use a stronger semantic token than surface dividers. Apply Tailwind's `tabular-nums` to future amount columns and summaries.

The header and Settings share a native appearance selector. An explicit choice before setup is a local interface preference and seeds the business at setup. Once a business exists, the saved ledger setting takes precedence. The appearance key in localStorage caches the saved preference for pre-render use, and the sidebar key remains interface-only. The first render can briefly use the system or cached theme while the ledger opens. System mode follows media-query changes without a database write. The selectors wait for storage to resolve, show the committed preference and serialize appearance writes. A blocked cache leaves the ledger setting usable.

## Navigation and screens

| Primary navigation | Screens and related actions |
| --- | --- |
| Overview | Currency and date filters, invoiced and received totals, outstanding and overdue, upcoming recurring list and recent activity. Summary values link to their filtered lists. |
| Invoices | Searchable, sortable and filterable list with amount, status and due date. Create and edit, duplicate from detail, inspect original PDF history, and cancel or confirm payment from the appropriate state. Create and review staged projects through the invoice area and customer detail. |
| Receipts | Search and filter receipt history, download originals, retry pending generation and record a standalone payment from an explicit action. Receipt detail links to payment and applicable invoice, project or periods. |
| Recurring | Plan list, customer-linked plan editor, current and missed periods, reconcile action, pause/resume/cancel controls, price changes with effective-date review, and period selection for invoicing or payment. |
| Customers | Search reusable customer profiles, review balance per currency and transaction history, and navigate to related projects, invoices and plans. |
| Settings | Business profile and logo, banking, currencies and terms, sequences, document defaults, appearance, data storage, backup and restore. Manage the small reusable service catalogue here, with quick service selection in invoice editing. |

Use a collapsible desktop side rail and a labelled drawer on mobile in the same order. Keep current section and selected filters legible. Use concise screen headings, contextual actions, empty states with one useful next action, and status messages that distinguish saving, confirmation and PDF availability. Keep transient errors close to the affected action and provide recoverable next steps.

## Business workspace

Settings has a compact landing page and hash-linkable screens for Business profile, Document preferences, Numbering, Services and Local storage. Banking is part of the business-profile save. Logo changes have their own action. Services are reachable within Settings. The header keeps the active primary section selected on nested routes. Invoices uses the same setup guidance before a business is configured.

Customer and service tables move contact information or exact prices underneath the name on narrow screens. Detail links retain opaque IDs in the hash. List filters stay in memory while navigating within the corresponding directory. Each filter or ledger revision starts a new page sequence. Detail and edit views show archive state. Archive and floor increases use keyboard-accessible confirmation dialogs with initial focus on Cancel. Profile and preference forms keep dirty values when a newer version arrives. The user can choose to discard the draft and load the latest saved record.

Dirty settings and directory forms ask for confirmation through the browser's built-in unload prompt when supported. The invoice editor also protects in-app links and router-managed history with a Stay or Discard confirmation. Mobile Edit and Preview keep the same form mounted, and the preview stays monochrome in both themes. Logo previews use revocable object URLs. Routes carry opaque IDs and filters stay in memory. [Invoice workflows and navigation limits](invoice-management.md)

## Critical journeys

1. Choose or enter a customer, add services or custom lines, apply an optional discount, set terms, review calculated totals and save a draft. Show form and PDF preview side by side at sufficiently wide layouts. On mobile, switch between Edit and Preview with a labelled control that preserves form state, focus and unsaved edits. Require a separate Issue invoice action, then expose Download after successful issuance.
2. Open an eligible invoice or select complete periods, then review the exact settlement amount, reference and received date. The user can confirm payment alone or select **Confirm payment & generate receipt**. The combined action saves the payment before receipt generation starts. If generation fails, show **Payment recorded** and offer **Retry receipt** on the saved payment. Keep original receipt history accessible.
3. Create a staged project, review the rounded deposit and final balance, issue the deposit invoice and confirm full payment. Unlock final invoicing only after settlement. Project history links both obligations and their documents.
4. Set up an arrangement, review its next eligible dates and amount, then reconcile and review upcoming, open and overdue periods. Review all selected periods and their total before confirming an early, late or multi-period payment. Explain how a pause, cancellation or future price change affects the calendar during confirmation.
5. Export a backup or choose one to restore. Present scope, records and separately grouped currency totals before accepting a replacement. Show validation or quota errors in context and preserve access to existing records after any failed restore.

## Accessibility and responsive behaviour

Use headings, landmarks, labelled fields, native inputs and table semantics. Give dialogs a clear heading, logical focus order, escape behaviour where safe and focus restoration. Include a visible keyboard focus, skip navigation, live status for committed actions and inline errors connected to their inputs. Ensure keyboard workflows, visible text equivalents for status colours, adequate text/control contrast, responsive reflow at 320 CSS px and 200% zoom, and accessible names for all icon actions. Offer a readable invoice summary alongside the PDF preview. On narrow screens, keep primary amounts, statuses and actions visible, with labelled disclosure for secondary columns. Validate with keyboard, screen reader and the [testing strategy](testing-strategy.md).
