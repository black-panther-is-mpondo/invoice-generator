# Invoice management

Invoices uses one business in the existing V2 IndexedDB ledger. The invoice adapter loads on demand over the managed workspace connection. The normal composition exposes invoice reads and ordinary management actions. The issuance use case accepts a separate renderer and wider ledger capability.

## Local review

| Hash route | Use |
| --- | --- |
| `#/invoices` | List, search, filter and sort drafts and numbered history. |
| `#/invoices/new` | Create an ordinary invoice draft with manual or catalogue-assisted lines. |
| `#/invoices/:id` | Read the saved draft or numbered record, review, duplicate and take eligible history actions. |
| `#/invoices/:id/edit` | Edit an ordinary saved draft. |

Start with `npm run dev` and an isolated browser profile. Open Invoices, set up the business if prompted and create a customer or service inside the editor. The preview uses an on-screen monochrome summary. Professional A4 layout, output and issuance activation belong to Implementation 08. `npm run test:e2e` captures fictional invoice screenshots in `output/implementation-07/`. `npm run test:ledger:browser` runs the isolated renderer-enabled IndexedDB tests.

## Drafts and history

New drafts start in the business currency on business-local today. Use inherited payment terms, custom calendar days or a fixed due date. Blank notes inherit the current business default at preview and review. Enter explicit notes to override it. Clearing the text returns to inheritance. Changing currency preserves all raw quantity, rate and discount strings and evaluates the same values at the new currency scale. Detach or replace an incompatible linked service before saving. Service selection copies description and exact rate, and subsequent service edits leave those line values alone. A previously saved reference can still appear in review after a service is archived. Draft writes require an active customer and compatible active services.

Draft reads return persisted origin, customer, currency, issue date, optional terms and notes, the discount rule, revision, generation and ordered lines with UUIDs. Accepted edits can keep existing line UUIDs across reordering. The domain supplies calculation and date validation. Numbered details use frozen issuer, customer, logo, lines and totals, even after a profile or service changes. The current payment label is separate from any settlement frozen on a recurring invoice. Recurring records derive current settlement from their billing period, so the optional invoice does not add another obligation. Pending reservations have no posting effect.

An eligible issued ordinary invoice can be cancelled with a reason on or after its issue date using business today. A settled invoice requires payment reversal in the later payments workflow. An ordinary pending reservation can be voided with a reason. Both actions retain the number. An issued or cancelled document can download its verified stored original with the stored safe filename. Missing originals stay unavailable. Project and recurring cancellation and void belong to their owning workflows.

Duplication starts a new ordinary draft dated on business today with fresh line identities and no catalogue links. It copies line values and the stored discount and notes. Inherited notes remain inherited. Calendar-day choices carry forward and previous fixed due dates reset to business defaults. A source with no editable lines, archived customer, incompatible currency or values outside the editable calculation bounds cannot be duplicated.

## Query and navigation

Invoice search matches the prefix of a normalized customer name or document identifier. Normalization uses NFKC, trimming and lowercase. Drafts use the directory name and numbered records use the frozen values. Optional status, currency and inclusive issue dates filter the same result set. Sort by issue date and then UUID, both in the selected direction. The cursor contains the last issue date and UUID, and is exclusive. The default is 25 displayed rows and requests are bounded to 100. Service currency filtering applies during the directory index scan before the result limit.

The list scans the scoped V2 business/issue-date index in batches of up to 64 and stops after one extra match or the end of the range. Customer lookups are cached within a batch. Selective name or settlement filters may examine the whole date range. For many equal dates the cursor resumes by filtering UUIDs within the boundary date. Use a narrower date range for very large ledgers. One query reads consistently inside an IndexedDB transaction. It excludes item and binary stores. V2 keeps frozen payloads inline on numbered invoice rows, so the browser deserializes those payloads when scanning. A separate persisted list projection or compound tie-breaker index belongs to a measured later optimization. A workspace commit resets page cursors. Filters stay in memory while navigating within Invoices.

The invoice editor protects in-app route links and router-managed browser history with a Stay or Discard dialog. Switching between Edit and Preview keeps the form mounted. Customer and service pickers preserve invoice edits. A newer saved revision keeps local edits visible and requires choosing the latest version before a new save. A save with an uncertain result retains its exact operation ID and request until retried or the editor is left. Browser unload prompts are best-effort and may require a user gesture. Tab termination, unsupported browser events and direct changes outside router-managed history can leave edits behind. Prior settings and directory forms keep their existing unload behavior.

## Review and recovery

Review confirms saved values and shows the effective terms, current profile and customer contact, verified logo selection, banking, notes, terms and footer. Reservation compares recomputed financial terms and the document-facing content before claiming a number. Inherited calendar days retain the existing conservative settings-revision check. Explicit dates and custom calendar-day terms bind their own effective data and the document content, so an unrelated change can keep those reviews valid. Review data stays in memory. The transaction saves the normal payload and the operation digest. Legacy committed request envelopes still replay exactly.

Implementation 08 can connect an approved `InvoiceRenderer` to `invoiceIssuance`. Keep the confirmed saved review and reservation operation UUID for exact retry. Use a separate UUID for finalisation. The use case reloads the reservation and renders the frozen payload and original logo outside the transaction. The ledger validates the PDF digest, document revision and payload version, and commits bytes and issuance together. A pending invoice stays recoverable by its saved ID and number after reload. A successful commit is recovered from actual state even if a response or later original read fails. Competing renders converge on the first verified original. A void reservation rejects a late render. Issuance never records a payment or receipt.
