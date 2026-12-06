# Product scope

Version 1.0 is a responsive, local-first web application for freelancers and small businesses. It creates professional invoices and payment receipts, keeps reusable business records, and tracks balances and recurring obligations. One browser profile and origin hold one active business. Users download PDFs for manual sharing outside the application.

| Area | Version 1.0 behaviour |
| --- | --- |
| Overview | Total invoiced, net payments received, outstanding and overdue balances, upcoming recurring billing, and recent financial activity. Date and currency filters. Separate totals per currency. |
| Invoices | Standard and ad hoc invoices, two project stages and individual recurring periods. Edit drafts, reuse customers and services, apply fixed or percentage discounts, choose payment terms, preview live, issue and download. Search, filter, sort and duplicate into a fresh draft. Cancel with a reason and retain the history and original files. Ad hoc is a standard invoice created with manually entered line details rather than a service or billing arrangement. |
| Payments and receipts | Record a deliberately confirmed manual payment against an ordinary, deposit, final or recurring obligation, or record a standalone payment and then create its receipt. A standalone payment requires a customer and purpose but no invoice. Support full settlement of each selected obligation, recovery after PDF failure and original receipt downloads. |
| Staged billing | One upfront deposit and one final balance for a project. Calculate both from a single agreed value, link their invoices and receipts, and preserve the historical amounts and payment details. |
| Recurring | Weekly, monthly, quarterly and annual arrangements. Set billing amounts, start and optional end dates, fixed-day or end-of-period due rules, pause, resume or cancel. Reconcile on open or request, show missed periods, support early and late settlement of one or several complete periods, future-effective prices, optional invoices and receipts after payment. |
| Customers and services | Reuse customer profiles, inspect transactions and balances by currency, manage customer recurring arrangements and maintain reusable service descriptions and prices. |
| Settings | One active business profile, logo, contact and banking details, currency preferences, terms, document numbering, default notes, light/dark/system appearance, backup export and validated restore. Preserve business scope in the data model for future multi-business support. |

## Pre-release experience gate

Version 1.0 requires the existing application to pass [Implementation 14A — UI/UX refactoring](implementations/14a-ui-ux-refactoring.md), informed by *Refactoring UI* by Adam Wathan and Steve Schoger. Refine the presentation and existing task journeys, not the feature set. Preserve financial semantics, local-only data, the approved PDF specification and explicit confirmations. Visual acceptance and post-refactor regression checks are required before release.

## Rules visible to the user

An invoice can be issued without recording a payment. A receipt requires an explicit confirmed payment. Users can confirm payment alone or request receipt generation in the same action. Amounts must settle whole obligations exactly. Recurring payments can cover multiple complete periods in the same plan. Each period carries its own dates, frozen price and settlement record, including periods with no invoice. Changes to profiles, prices or terms do not edit previously issued PDFs. See [financial rules](financial-rules.md) for business defaults, dates, reporting, amounts, cancellation and reversal.

The product tracks billing obligations locally. It cannot verify bank activity or see records in another device, browser profile, or origin. Users need backups to move or recover records. See [local persistence and migration](architecture.md).

## Exclusions

Version 1.0 excludes email delivery, composition, templates and providers, and payment reminders, scheduling or related database entities. It excludes authentication, Supabase integration, cloud synchronisation, gateways, automatic bank reconciliation, subscription monetisation, arbitrary partial payments, VAT and jurisdiction-specific tax calculations, inventory, payroll, general accounting, multiple PDF templates, a public instant invoice generator, and native mobile apps.
