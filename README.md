# Invoice Generator

Invoice Generator is a responsive web application in development for freelancers and small businesses. Version 1.0 will create professional invoices and receipts, track manually confirmed payments, and handle deposit, final-balance and recurring billing. Financial records stay in IndexedDB in the user's browser. PDFs can be downloaded for manual sharing.

Implementation 03 provides the application shell and six sections in this order: Overview, Invoices, Receipts, Recurring, Customers and Settings. Overview opens at the root. The desktop sidebar can collapse to icons. At widths below 768 CSS px, the header menu opens a navigation drawer with the same sections.

## Set up your local workspace

Open **Settings**, enter a business name and verify the suggested IANA time zone, then choose **Create business**. Business setup starts with ZAR, en-ZA and two calendar days for payment terms. An existing business opens automatically. Choose Light, Dark or System in the header or Settings. System follows the device, and a configured business keeps its preference in the ledger.

- **Business profile** holds contact and banking details and a PNG, JPEG or WebP logo.
- **Document preferences** sets defaults for applicable new documents. **Numbering** shows invoice and receipt sequences by civil year and lets you raise their floors.
- **Customers** and **Settings → Services** provide searchable lists, details, edits and archiving. Search matches the beginning of a normalized name. Archived profiles remain available in the Archived filter. Services preserve exact unit prices up to six decimal places.
- **Settings → Local storage** shows the browser's estimates and lets you request persistence. The ledger is specific to the origin, browser profile and device. Private browsing, eviction, site-data clearing and device loss can remove records. Application-level encryption is unavailable. Keep an independent copy of live records during development. Backup and restore are scheduled for Implementation 13.

**Invoices** supports search, filters, ordinary draft creation and editing, duplication, and provisional PDF previews alongside the on-screen summary. Review and confirm a saved draft to issue it, then download the original PDF. A failed PDF commit can be retried against the same reserved number. Cancellation and void keep the number in history. Payment, receipt, staged project and recurring management are later milestones. [Invoice management guide](docs/invoice-management.md)

## Local development

Use Node.js 24 LTS (24.15.0 or later in the 24.x line) and npm 11.x. The package records the npm version used for this implementation. On Windows, use `npm.cmd` and `npx.cmd` if PowerShell blocks the corresponding script shims.

```sh
npm ci
npm run dev
```

Open [Invoices on the development server](http://127.0.0.1:5173/#/invoices) and follow the setup link on a fresh ledger. Use a separate browser profile or an isolated context for fictional review data. The server binds to loopback and uses a fixed port.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Check types and write the production build to `dist/`. |
| `npm run preview` | Serve the built app at `http://127.0.0.1:4173/`. |
| `npm run typecheck` | Validate the app, tooling and browser tests with strict TypeScript. |
| `npm run lint` | Run ESLint with zero warnings allowed. |
| `npm run format` | Apply Prettier to application and tooling files. |
| `npm run format:check` | Check formatting without writing files. |
| `npm run test` | Run Vitest once. |
| `npm run test:domain` | Run the Node-only financial domain suite. |
| `npm run test:domain:coverage` | Measure coverage across the financial domain source. |
| `npm run test:ledger` | Run the isolated local adapter suite against fake IndexedDB. |
| `npm run test:ledger:coverage` | Measure coverage across local ledger application and infrastructure source. |
| `npm run test:ledger:browser` | Exercise real IndexedDB across Chromium tabs at a test-only origin. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:e2e` | Build and run the Chromium suite against an isolated production preview. |
| `npm run check` | Check formatting, lint, run Vitest, check types and build. |
| `npm run test:e2e:matrix` | Opt-in Firefox and WebKit suite against existing dist. |
| `npm run test:performance` | Isolated fictional production and PDF benchmarks against existing dist. |

For production review, run `npm run build` and then `npm run preview`. Open [the production preview](http://127.0.0.1:4173/).

Install Playwright's Chromium headless shell after installing dependencies. Repeat the installation when the pinned Playwright version changes. Browser tests start and stop their own preview at `http://127.0.0.1:4174/invoice-generator/`. Workspace and invoice tests save fictional screenshots under the ignored `output/implementation-06/` and `output/implementation-07/` directories. [Playwright browser installation](https://playwright.dev/docs/browsers)

```sh
npx playwright install chromium --only-shell
npm run test:e2e
```

For Implementation 14 QA, see [local QA measurements](docs/qa-measurement.md). The benchmark and additional browser matrix are opt-in and do not change the normal development checks.

## Application structure

`src/main.tsx` mounts React. `src/app/` owns composition, nested hash routes, the shared shell and the appearance provider. `src/components/` holds layout and UI components, and `src/features/` holds section views with dedicated content. `src/styles/` holds semantic tokens, Tailwind and the locally served Inter stylesheet. `tests/e2e/` exercises the built shell and hash routes under the repository subpath. See the [application design system](docs/design-system.md) and [ADR 003](docs/decisions/003-application-foundation.md).

## Documentation

| Document | Covers |
| --- | --- |
| [Repository instructions](AGENTS.md) | Engineering and contribution rules |
| [Product scope](docs/product-scope.md) | Version 1.0 capabilities and exclusions |
| [Architecture](docs/architecture.md) | Layer boundaries, technology choices, local persistence and future Supabase migration |
| [Legacy audit](docs/legacy-audit.md) | Evidence from the archived implementation and test suite |
| [Database design](docs/database-design.md) | Records, relationships, storage, transactions and backups |
| [Local database guide](docs/local-database.md) | Implemented schema, transactions, recovery and verification |
| [Invoice management guide](docs/invoice-management.md) | Drafts, review, list queries, issuance recovery and navigation |
| [Financial rules](docs/financial-rules.md) | Calculation, numbering, staged and recurring obligations, payments and document lifecycle |
| [Financial domain guide](docs/financial-domain.md) | Domain APIs, currency provenance, amount bounds, civil dates and transaction handoff |
| [Design system](docs/design-system.md) | Navigation, screens, interactions and accessibility |
| [PDF specification](docs/pdf-specification.md) | Source Sans 3, A4 geometry, rendering and acceptance |
| [Testing strategy](docs/testing-strategy.md) | Correctness, browser verification and performance targets |
| [Implementation roadmap](docs/implementation-roadmap.md) | Milestones, acceptance gates and open decisions |
| [Implementation 14A specification](docs/implementations/14a-ui-ux-refactoring.md) | Mandatory pre-release UI/UX refinement informed by Refactoring UI |
| [Implementation 03 specification](docs/implementations/03-design-system-and-application-shell.md) | Shell requirements and verification |
| [Implementation 04 specification](docs/implementations/04-financial-domain-engine.md) | Financial domain requirements and verification |
| [Implementation 05 specification](docs/implementations/05-local-database.md) | Local ledger requirements and acceptance |
| [Implementation 06 specification](docs/implementations/06-business-settings-and-customers.md) | Workspace, settings, customers and services requirements |
| [Implementation 07 specification](docs/implementations/07-invoice-management.md) | Invoice management and issuance orchestration requirements |
| [Architectural decisions](docs/decisions/README.md) | Durable architecture and document lifecycle decisions |

## Legacy reference and privacy

The [Python and Jupyter archive](https://github.com/black-panther-is-mpondo/invoice-generator/tree/922fa04cfc0a54808ad189cf93f79aa23840dd91) preserves source, tests and fictional examples. The [numerical invoice layout](references/invoice_layout_spec.json) preserves the original point geometry. See the audit for evidence and the PDF specification for the transition to Source Sans 3.

Use fictional fixtures. Keep real customer or banking details, private logos, generated customer documents, backups and credentials out of this public repository. Licence selection remains open.
