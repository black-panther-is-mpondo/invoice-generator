# Invoice Generator

Invoice Generator is a planned responsive web application for freelancers and small businesses. Version 1.0 will create professional invoices and receipts, track manually confirmed payments, and handle deposit, final-balance and recurring billing. Financial records will stay in IndexedDB in the user's browser. PDFs can be downloaded for manual sharing.

Implementation 01 covers the repository audit and design documentation. The application foundation follows after review.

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
