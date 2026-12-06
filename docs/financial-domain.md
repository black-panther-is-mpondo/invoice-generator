# Financial domain engine

Implementation 04 keeps financial rules in `src/domain/`. Application use cases should call the modules below and pass their canonical outputs to persistence, presentation and the PDF renderer.

| Module | Contract |
| --- | --- |
| `currency.ts` and `money.ts` | Select active currencies for new terms, decode frozen metadata, validate decimal strings and sum signed posted values by currency. |
| `invoice.ts` | Calculate line totals, subtotal, discount and total from editable lines. Derive a one-line invoice from a stage or period's frozen charge. |
| `civil-date.ts` and `recurring.ts` | Decode civil dates, calculate payment terms, validate schedule histories, project indexed periods and decide future price and lifecycle changes. |
| `staged-project.ts` | Calculate a two-stage split, validate reservations against project history and guard deposit reversals. |
| `settlement.ts` and `document-lifecycle.ts` | Validate explicit confirmations, full compensation and invoice, period and receipt state changes. Project current outstanding and overdue from obligations. |
| `document-identity.ts` | Build new identifiers and Windows-safe filenames, derive the year/kind namespace, apply a sequence floor and detect sequence exhaustion. |

All calculation and decision results use immutable values and serialisable strings and records. Domain errors expose `code` for branching, `field` for context and `message` for diagnostics. Adapters can map these to user-facing messages. The domain treats nonblank record IDs as opaque relationship keys. Adapters decode full records, validate UUID syntax and load related rows inside the business-scoped transaction. For example, a live allocation ID implies an already validated full allocation, and a caller supplying an original payment must load its complete allocations and any receipt. The domain checks these links where the decision depends on them.

Tailwind excludes `src/domain/` from utility detection so financial code and test strings cannot affect the shell's stylesheet. [Tailwind source detection](https://tailwindcss.com/docs/detecting-classes-in-source-files#ignoring-specific-paths)

## Currency and display

New businesses default to ZAR and a configurable `en-ZA` display locale. Resolve new currency choices with `getCurrency` and freeze both the code and minor-unit scale. Use `readFrozenCurrency` only on ledger metadata with verified provenance. It decodes a three-letter uppercase code and scale 0 through 4 even when that code or scale has changed in the active catalogue. Equal codes with different frozen scales are separate arithmetic groups. Currency conversion belongs outside this engine.

The catalogue contains 156 codes from SIX's ISO 4217 List One dated **2026-09-17**, retrieved **2026-12-06**. The source XML SHA-256 is `33139b438657d1cee116ba737807ea71d19d6de4b90f799a09c56f0cc6a1b0ff`. It includes currencies with defined 0, 2, 3 and 4 minor units. CLF and UYW are the two reviewed four-decimal indexed units. They can represent an explicitly denominated obligation, with no conversion or index lookup. The catalogue excludes the other listed fund and settlement codes BOV, CHE, CHW, COU, MXV, USN, UYI and XAD, and VED, the internal redenomination code. It also excludes precious metals, bond-market units, reserve and other account units with undefined minor units, test and no-currency codes, and obsolete codes from List Three. [ISO maintenance-agency designation](https://www.iso.org/iso-4217-currency-codes.html) · [SIX data standards and amendments](https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html) · [Official List One XML](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml) · [VED amendment](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/amendments/dl_currency_iso_amendment_170.pdf)

Review the catalogue when SIX publishes an amendment and before a release. Download List One from SIX, record the UTC retrieval date, `ISO_4217/@Pblshd` and the SHA-256 of the raw XML. Group the `CcyNtry` rows with codes by `Ccy`, require all rows of a code to agree on `CcyMnrUnts`, and compare active codes, exponents and removals against `currency.ts`. Check the fund flags and corresponding List Two and List Three entries and amendments. Apply the exclusions above, review additions or new scales explicitly, then update the grouped codes, provenance and tests in the same change. Verify catalogue uniqueness and representative scales plus any added, retired or changed code. Existing rows retain the original metadata and amounts after an update. Apps read the bundled data offline.

The future display adapter receives a canonical decimal string, frozen currency and explicit locale. It applies grouping, separators, signs and glyphs without converting the amount to a binary float or changing scale. Use a decimal-string formatting path verified on the supported browsers, or format integer digits as BigInt and localise the fractional digits separately. Use the stored scale for posted amounts even when the locale formatter has newer currency metadata. Editable quantities and rates can show meaningful digits through their six-place limit.

## Exact amount bounds

- Plain ASCII decimal syntax is an optional minus, either a single zero or a nonzero digit followed by digits, and an optional decimal point followed by one or more digits. Leading zeros, plus signs, grouping, whitespace, exponent notation and non-string values fail. Editable input accepts trailing zeros within its six-place limit and canonicalises meaningful digits. Nonnegative and positive operations reject a minus sign even on zero. Signed operations collapse negative zero to canonical zero.
- Editable values allow 18 integral and 6 fractional digits. Invoices accept 1 through 1,000 lines. A posted value allows 24 integral digits, up to 64 input characters and any extra fractional zeros that leave the exact currency-scale value unchanged. Outputs have the frozen currency scale. Line and subtotal overflow fails before discounts, so even a heavily discounted invoice must stay within the posted face-value bounds.
- A private Decimal.js context uses 80 significant digits and half-up rounding. An editable multiplication has at most 48 significant digits. The largest possible sum of 1,000 individually valid lines has at most 31 significant digits including four minor digits. A valid posted subtotal or agreed project value times an allowed percentage takes at most 37 significant digits, and division by 100 shifts the decimal point exactly. All these intermediates fit within the context. Report aggregation sums streamed signed integer minor units as BigInt and applies the posted bound only to each entry. The aggregate can exceed 24 integral digits.
- Staged and recurring invoice charges are frozen posted values. The read model uses one line with quantity one and a canonical posted rate, which may exceed an editable rate's bounds. Stage reservations validate frozen native amounts against the agreed total, the half-up deposit and the remaining balance. They reject inconsistent amounts and keep the stored values intact. Stage replacements retain frozen amounts and scope even after a prior invoice is voided or cancelled. Historical exceptions belong to Implementation 13 migration.

## Calendar, schedules and lifecycle

Civil dates use the proleptic Gregorian calendar from `0001-01-01` through `9999-12-31`. Gregorian month arithmetic uses the original anchor. Day offsets and weekdays use explicit UTC operations on a numeric date, and input dates are validated as calendar fields. Business today comes from the calling clock adapter. Ordinary and staged terms default to two calendar days, and a recurring invoice keeps its period's due date when issued late. `reversePayment` requires explicit `effectiveDate` and `businessToday` options. It accepts effective dates from the original payment received date through business today, inclusive. Commit timestamps remain separate.

A schedule projects complete intervals with an exclusive next boundary in the supported calendar. Its optional end is the last allowed **start**. For on-demand selection, request a grid index using `recurringPeriod`. For reconciliation, pass an inclusive cutoff to `recurringPage` and repeat from the returned `nextIndex` until it is null. Each call examines at most 100 grid positions, and a page across a paused range can be empty with a continuation. Plan identity and civil start identify a projected period. A materialised period is read from the ledger and keeps its frozen charge, due date and description even if a later plan change excludes that start from projections.

The lifecycle history begins implicitly active. Plan changes take effect from tomorrow for projection. Apply them after reconciling through today. The last history entry is the immediate plan state for commands. If multiple changes occur on the same business day, the schedule retains the final effective state for tomorrow. The operation's audit log preserves each action. An eligible future price version requires a distinct, currently active boundary. Check every materialised start affected by the proposed version, up to the next existing version, for a frozen-price conflict.

An optional recurring invoice can be cancelled independently of its period and settlement, including when the period was already settled. A period can be cancelled after its document is cancelled or voided and its settlement is reversed. Cancellation of an ordinary or staged invoice requires reversal of its own settlement first. A pending invoice blocks obligation updates; voiding its reservation releases that block. Receipt reservations require a confirmed payment, and a reversal voids any pending receipt while retaining an issued original.

## Numbering and persistence

The sequence functions accept positive safe integers and raise `sequence_exhausted` after the last safe value. The storage adapter must preserve exhaustion in the relevant business, kind and year namespace. For filename generation, document date provides the year, and recurring period start dates provide the suffix. The longest identifier has 74 ASCII characters (4 for prefix and underscore, 5 for year and underscore, 17 for sequence and underscore, 48 for slug). The longest period suffix adds 25 and `.pdf` adds 4, totalling **103 bytes**. The 65,536-code-unit name input ceiling bounds normalisation work, and the resulting slug uses at most 48 ASCII characters. Historical identifiers and download aliases are handled by the migration milestone.

Implementation 05 must re-read and enforce these decisions in the corresponding write transaction. In particular:

- Claim the annual number and verify unique document identity, reservation state, draft revision, active stage or period pointer, and exact frozen payload in the same commit. Check the expected reservation when finalising or voiding, and recheck the payment before publishing a receipt.
- Verify target ownership, links, current allocations, complete amounts and dependent project and document states on confirmation, cancellation and reversal. Enforce one live allocation per obligation, one reversal per original, and one receipt per confirmed payment. Commit compensating entries, pointer releases and pending-receipt voids together. Apply operation idempotency and audit checks.
- Keep one row per plan and start. Recheck cursor, eligibility, price history and plan revision inside reconciliation or state-change transactions. A future materialised obligation participates in settlement immediately and enters current outstanding only from its start. Historical projections, import collision rules and validated backup recovery remain later milestones.

## Verification

Run `npm run test:domain` for the Node-only suite and `npm run test:domain:coverage` for V8 coverage of all domain source. To check two materially different host timezones in PowerShell:

```powershell
$env:TZ = 'UTC'
npm.cmd run test:domain:coverage
$env:TZ = 'America/Los_Angeles'
npm.cmd run test:domain
Remove-Item Env:TZ
```

The tools verified for this milestone are Node 24.19.0, npm 11.17.0 and TypeScript 6.0.3. Decimal.js 10.6.0 already appeared in the lockfile through jsdom. The domain promotes it to a pinned direct runtime dependency and uses its bundled types; the package declares no runtime dependencies or mandatory peers. Vitest's V8 coverage provider is pinned to the installed Vitest 5.1.2. Registry metadata identified date-fns 4.4.0 and Zod 4.6.7 as stable during the review. UTC field operations and narrow domain validators cover the current contracts directly. The versioned adapter schemas remain future work. [Decimal.js API](https://mikemcl.github.io/decimal.js/) · [Decimal.js npm metadata](https://www.npmjs.com/package/decimal.js/v/10.6.0) · [date-fns release](https://github.com/date-fns/date-fns/releases/tag/v4.4.0) · [date-fns npm metadata](https://www.npmjs.com/package/date-fns/v/4.4.0) · [Zod TypeScript support](https://zod.dev/) · [Zod npm metadata](https://www.npmjs.com/package/zod/v/4.6.7) · [Vitest coverage](https://vitest.dev/guide/coverage.html)
