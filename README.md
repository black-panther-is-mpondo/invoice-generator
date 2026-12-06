# Invoice Generator

Invoice Generator is a responsive web application in development for freelancers and small businesses. Version 1.0 will create professional invoices and receipts, track manually confirmed payments, and handle deposit, final-balance and recurring billing. Financial records will stay in IndexedDB in the user's browser. PDFs can be downloaded for manual sharing.

Implementation 02 provides the local application foundation and a temporary status screen. Implementation 03 owns the application shell, navigation and theme controls.

## Local development

Use Node.js 24 LTS (24.15.0 or later in the 24.x line) and npm 11.x. The package records the npm version used for this implementation. On Windows, use `npm.cmd` and `npx.cmd` if PowerShell blocks the corresponding script shims.

```sh
npm ci
npm run dev
```

Open [the development app](http://127.0.0.1:5173/). The server binds to loopback and uses a fixed port.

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
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:e2e` | Build and run the Chromium suite against an isolated production preview. |
| `npm run check` | Check formatting, lint, run Vitest, check types and build. |

For production review, run `npm run build` and then `npm run preview`. Open [the production preview](http://127.0.0.1:4173/).

Install Playwright's Chromium headless shell after installing dependencies. Repeat the installation when the pinned Playwright version changes. Browser tests start and stop their own preview at `http://127.0.0.1:4174/invoice-generator/`. [Playwright browser installation](https://playwright.dev/docs/browsers)

```sh
npx playwright install chromium --only-shell
npm run test:e2e
```

## Application structure

`src/main.tsx` mounts React. `src/app/` owns composition, routes and the foundation smoke test. `src/styles/` holds Tailwind and the locally served Inter stylesheet. `tests/e2e/` exercises the built application. The layering, directory conventions and routing decision are recorded in [ADR 003](docs/decisions/003-application-foundation.md).

## Documentation

| Document | Covers |
| --- | --- |
| [Repository instructions](AGENTS.md) | Engineering and contribution rules |
| [Product scope](docs/product-scope.md) | Version 1.0 capabilities and exclusions |
| [Architecture](docs/architecture.md) | Layer boundaries, technology choices, local persistence and future Supabase migration |
| [Legacy audit](docs/legacy-audit.md) | Evidence from the archived implementation and test suite |
| [Database design](docs/database-design.md) | Records, relationships, storage, transactions and backups |
| [Financial rules](docs/financial-rules.md) | Calculation, numbering, staged and recurring obligations, payments and document lifecycle |
| [Design system](docs/design-system.md) | Navigation, screens, interactions and accessibility |
| [PDF specification](docs/pdf-specification.md) | Source Sans 3, A4 geometry, rendering and acceptance |
| [Testing strategy](docs/testing-strategy.md) | Correctness, browser verification and performance targets |
| [Implementation roadmap](docs/implementation-roadmap.md) | Milestones, acceptance gates and open decisions |
| [Architectural decisions](docs/decisions/README.md) | Durable architecture and document lifecycle decisions |

## Legacy reference and privacy

The [Python and Jupyter archive](https://github.com/black-panther-is-mpondo/invoice-generator/tree/922fa04cfc0a54808ad189cf93f79aa23840dd91) preserves source, tests and fictional examples. The [numerical invoice layout](references/invoice_layout_spec.json) preserves the original point geometry. See the audit for evidence and the PDF specification for the transition to Source Sans 3.

Use fictional fixtures. Keep real customer or banking details, private logos, generated customer documents, backups and credentials out of this public repository. Licence selection remains open.
