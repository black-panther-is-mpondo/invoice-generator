# Implementation 03 — Design System & Application Shell

## 1. Role and objective

Act as a senior frontend engineer, UI/UX designer and software architect specialising in professional productivity applications, accessibility, responsive interfaces and maintainable component systems.

Build the initial production-quality design system and application shell for Invoice Generator. Establish the visual identity, navigation, reusable presentation components and appearance preferences that subsequent implementations will use. Do not implement financial or business functionality yet.

## 2. Repository and baseline

- Repository: `black-panther-is-mpondo/invoice-generator`
- Base branch: `main`
- Implementation branch: `implementation/03-design-system-and-application-shell`
- Expected main commit: `ce9c966c33ccfcc8d73291e27868c4c25c0d6a51`
- Legacy archive: `origin/archive/python-legacy`
- Expected archive commit: `922fa04cfc0a54808ad189cf93f79aa23840dd91`

Before making changes, verify the repository and remote, inspect the working tree, preserve existing user changes, fetch the latest remote references, verify the expected main commit, read global and repository-specific AGENTS.md instructions, and review the approved project documentation and existing application foundation.

The implementation branch has already been created from the verified main commit, and this task specification is its initial documentation commit. Check out or continue on that existing branch; do not recreate it, reset it to main or discard this file. Verify that the only changes ahead of the baseline before beginning are the task specification (unless the user has explicitly provided additional work). If the baseline differs unexpectedly, investigate and report it rather than overwriting work.

Do not modify the archive or previously completed implementation branches.

## 3. Authoritative documentation

Read and follow:

- `AGENTS.md`
- `README.md`
- `docs/product-scope.md`
- `docs/architecture.md`
- `docs/design-system.md`
- `docs/financial-rules.md`
- `docs/testing-strategy.md`
- `docs/implementation-roadmap.md`
- `docs/decisions/`

The approved documentation is the source of truth. The previous Python PDF design is independent of the website design. Do not modify the PDF reference or begin implementing PDF rendering.

## 4. Existing foundation

Build upon the existing React and TypeScript application, Vite configuration, React Router hash-based routing, Tailwind CSS 4, shadcn/ui Radix Nova configuration, Lucide React, local Inter variable font, ESLint, Prettier, Vitest, Testing Library, Playwright and npm lockfile.

Preserve the existing working toolchain. Do not perform unrelated dependency upgrades. Use the previously selected stable `shadcn@4.24.1` CLI where appropriate. Inspect generated component code and dependencies before accepting them. Install only dependencies required by implemented components.

## 5. Design philosophy

The interface must resemble a professional financial productivity application for freelancers and small businesses.

Prioritise minimalism, legibility, consistency, efficient use of space, accessible interactions, clear visual hierarchy, fast navigation and predictable behaviour.

Avoid marketing-style hero sections, decorative illustrations, excessive rounded containers, large unnecessary headings, excessive shadows, gradients, unnecessary animations, fake financial statistics, decorative dashboard charts, visual clutter and AI-generated marketing copy.

Do not copy another application's branding, proprietary source code or visual identity. Create a restrained, original design.

Visual direction: a neutral canvas with a white or dark surface sidebar, compact application header, application identity at the top of the sidebar, the six primary navigation sections in order with icons and an unobtrusive active state, a collapse control, current-section context and appearance controls. Use whitespace and subtle borders. The conceptual Overview layout for the eventual application includes total invoiced, payments received, outstanding and overdue summaries, upcoming recurring billing and recent activity; these financial sections belong to later milestones, not the shell implementation. Do not fabricate financial totals or records.

## 6. Semantic design tokens

Establish a centralised token system in the global stylesheet using existing Tailwind CSS conventions and shadcn/ui CSS variables.

### Light appearance

- Primary foreground and action: `#171717`
- Surface: `#FFFFFF`
- Canvas: `#F7F7F8`
- Border: `#E4E4E7`
- Secondary text: `#52525B`

### Dark appearance

- Primary foreground and action: `#FAFAFA`
- Surface: `#18181B`
- Canvas: `#111113`
- Border: `#3F3F46`
- Secondary text: `#A1A1AA`

Define semantic tokens where actually required: background, foreground, card, card foreground, muted, muted foreground, primary, primary foreground, secondary, secondary foreground, accent, accent foreground, border, input, ring, destructive, success, warning, sidebar, sidebar foreground, sidebar accent and sidebar border.

Use restrained green, amber and red for meaningful statuses. Ensure primary actions remain legible in both appearances. Use semantic token classes in reusable components rather than scattering hardcoded colours. Validate contrast for actual text, controls and interaction states. Do not rely on colour alone to communicate meaning.

## 7. Typography

Continue using the locally served Inter variable font. Establish a practical typographic hierarchy for page headings, section headings, body text, form labels, table text, supporting text and financial values.

Use tabular numerals for amount columns and relevant numeric content. Use readable text sizes, sensible line heights and restrained font weights. Preserve system-font fallback for characters outside the currently bundled Latin subset. Do not load fonts from external servers. Do not introduce Source Sans 3 into the website typography; it is reserved for future PDF rendering.

## 8. Spacing, borders and surfaces

Use a consistent spacing system based on the approved 4 px scale. Establish consistent page padding, content spacing, section spacing, form control heights, icon dimensions, border radii, table density and focus indicators.

Use borders and whitespace for visual separation. Keep shadows minimal and use them only where they communicate elevation, such as an overlay. Avoid hardcoded viewport assumptions.

## 9. Application shell

Replace the temporary foundation screen with a reusable layout containing a desktop sidebar, top application header, main content region, mobile navigation drawer, appearance controls and current-page navigation context.

Keep shared layout concerns separate from individual page components. Use React Router nested routes and an outlet or an equivalent maintainable approach. The shell must remain consistent when navigating between sections. Do not duplicate the sidebar or header across individual pages.

## 10. Primary navigation

Implement exactly these six primary navigation sections, in order, using appropriate Lucide icons:

| Section | Icon |
| --- | --- |
| Overview | LayoutDashboard |
| Invoices | FileText |
| Receipts | Receipt |
| Recurring | Repeat |
| Customers | Users |
| Settings | Settings |

Verify selected icon exports exist in the installed Lucide version. Use consistent icon dimensions and stroke treatment.

The application root should open Overview. Provide dedicated routes for all six sections, accessible navigation links with meaningful names and current-page indicators, and browser back and forward navigation. Preserve static subpath and hash-routing compatibility. Provide an accessible unmatched-route screen with a link back to Overview. Do not silently redirect all invalid routes.

## 11. Desktop sidebar

Build a restrained, professional sidebar with:

- Application name at the top.
- Consistent primary navigation with a clearly distinguished active section.
- Expanded and collapsed states.
- Accessible names when labels are hidden.
- Appropriate tooltips for collapsed icon-only navigation.
- Accessible toggle control.
- Locally persisted sidebar preference.
- Predictable content positioning when toggled.

Use approximately 224–240 px for expanded width and 56–72 px for collapsed width as starting dimensions. Adjust if necessary for accessibility and visual balance.

Do not introduce unnecessary profile menus or account controls. Do not create a custom brand logo in this milestone; simple typography or a suitable neutral icon is sufficient.

## 12. Mobile navigation

At narrow widths, replace the desktop sidebar with an accessible navigation drawer.

- Clear menu toggle in the header.
- The same six links in the same order.
- Close after navigation or Escape.
- Appropriate focus management and restoration.
- Prevent interaction with obscured background content while open.
- Prevent unintended background scrolling.
- No horizontal page overflow.
- Clear active navigation state.

Prefer an appropriate accessible shadcn/ui or Radix-based primitive instead of manually implementing complex modal behaviour. Mobile layout must not inappropriately inherit the desktop collapsed-sidebar state. Ensure usability at 320 CSS px.

## 13. Header and content layout

Keep the header compact. Include the sidebar or mobile navigation toggle, current section context and appropriate appearance control placement.

Do not introduce nonfunctional search, notification bells, email controls, reminder controls, authentication menus, profile avatars implying an authenticated account or nonfunctional action buttons.

Create a reusable page container and page-heading pattern. The main content region must accommodate future tables, forms, invoice previews and settings without a complete layout rewrite.

## 14. Appearance preferences

Implement Light, Dark and System modes using a small dedicated appearance provider or equivalent appropriately scoped mechanism.

- Default to system appearance for a new installation.
- Resolve system appearance from the browser's preferred colour scheme.
- Respond to system appearance changes when system mode is selected.
- Persist explicit preferences across reloads.
- Validate stored values.
- Recover gracefully from unavailable or malformed browser storage.
- Avoid unnecessary theme flashing during initial rendering.
- Ensure browser-native controls use an appropriate colour scheme.
- Keep appearance independent of future PDF appearance.

Local storage may be used exclusively for nonfinancial interface preferences at this milestone. Do not store customer details, invoices, receipts or financial records in localStorage. Avoid placing future application-wide financial state in the theme provider.

## 15. Reusable UI components

Establish a small set of genuinely useful reusable components. Consider Button, icon button, Separator, Tooltip, Sheet or drawer, dropdown menu or appearance selector, page container, page header and empty state.

Use shadcn/ui selectively and integrate only needed primitives. Require consistent variants and spacing, accessible disabled states, visible focus indicators, meaningful accessible names, appropriate keyboard behaviour, correct native button/link semantics and responsive sizing.

Do not install an entire component catalogue. Do not create unused wrappers or premature abstractions. Financial form inputs, data tables, invoice editors and specialised status components belong to their owning implementations.

## 16. Initial pages

Create minimal dedicated pages for Overview, Invoices, Receipts, Recurring, Customers and Settings. Each has an appropriate accessible heading, a concise purpose description where helpful and consistent spacing and structure.

Keep unfinished sections deliberately minimal. Do not create fake records, fabricated totals or nonfunctional financial actions. Do not display zero financial totals as if the app has evaluated an actual ledger.

Settings may expose the functional appearance preference. Business profiles, banking details, customer management and financial settings remain outside this milestone. The actual financial Overview belongs to Implementation 12.

## 17. Accessibility requirements

- Semantic landmarks and one primary heading per page.
- Proper navigation semantics and current-route indication.
- Working skip-to-content link.
- Visible keyboard focus and accessible icon-only names.
- Keyboard-accessible appearance controls.
- Accessible drawer focus management, Escape dismissal and focus restoration.
- Appropriate text contrast and correct button semantics.
- Reduced-motion support and responsive reflow.
- Usability at 200% browser zoom.

Keyboard users must be able to navigate the entire shell without a mouse. Do not remove browser outlines without providing an accessible alternative. Use automated accessibility testing where justified, but an automated score does not substitute for meaningful manual checks.

## 18. Architecture

Extend the existing structure only as needed. Separate application composition and routes, shared layouts, appearance provider, reusable UI components, feature page entry points, and shared styles and utilities.

A suitable structure may include:

- `src/app/`
- `src/app/layouts/`
- `src/app/providers/`
- `src/components/ui/`
- `src/components/layout/`
- `src/features/`
- `src/shared/`
- `src/styles/`

Use approved architecture documentation as guidance. Create files and directories only for a concrete purpose. Do not create placeholder financial domain classes, persistence adapters or speculative repositories. Keep presentation free of database implementation details. Do not introduce Redux or unnecessary global state.

## 19. Testing

Update tests to reflect the new shell. Remove or revise assertions specific to the superseded temporary foundation screen. Preserve coverage for production static subpath, same-origin assets, local font loading, runtime errors, narrow viewport rendering, unknown-route recovery and refreshes.

### Unit and component tests

Cover all six navigation links, correct active state, desktop sidebar toggle, accessible names when collapsed, appearance preference validation, light/dark/system selection, persisted preferences, system appearance changes, and graceful handling of malformed or inaccessible preference storage.

### Browser tests

Cover:

- Navigation between all six sections; browser back and forward.
- Direct hash-route access; nested-route refresh under repository subpath.
- Desktop expanded/collapsed sidebar and preference restoration.
- Mobile drawer opening/closing and keyboard navigation.
- Escape dismissal, focus management and restoration.
- Appearance persistence across reload.
- No horizontal overflow at 320 CSS px.
- No unexpected runtime errors or external asset requests.

Test representative desktop, tablet and mobile dimensions. Do not introduce arbitrary sleeps or an excessively large matrix for this early milestone.

## 20. Performance

Compare against Implementation 02's reported production baseline:

| Asset | Size |
| --- | --- |
| JavaScript | 257.57 kB |
| JavaScript gzip | 82.00 kB |
| CSS | 7.20 kB |
| CSS gzip | 2.38 kB |
| Inter font | 48.25 kB |

Record actual new measurements. Explain material increases and identify responsible dependencies/components. Use tree-shakeable icon imports and avoid unnecessary dependencies. Do not introduce financial, database or PDF libraries. Avoid premature memoisation or rendering abstractions. Do not claim final application performance targets have been achieved based on the shell alone.

## 21. Privacy and security

Preserve existing privacy safeguards. Do not commit real business details, customer information, financial records, private logos, banking information, generated invoices/receipts, secrets or private backups.

Use local browser storage only for appearance and sidebar preferences. Do not introduce analytics, external trackers or remote font requests. Review new dependencies and run an appropriate security audit. Do not automatically apply breaking updates.

## 22. Documentation

Update README to describe the implemented shell, navigation structure, appearance controls, responsive layout behaviour, interface preference persistence, and development/verification commands.

Update `docs/design-system.md` with concrete decisions only where required. Preserve approved product scope and financial rules. Document significant architectural or component decisions concisely. Avoid unnecessary duplication. Update AGENTS.md only if an actual implementation convention needs recording.

Retain this implementation specification as a record of the task unless the user explicitly directs otherwise. Format it consistently with the repository's applicable formatting policy.

## 23. Explicit exclusions

Do not implement financial calculations, invoice editing or issuance, PDF generation, receipts, payment confirmation, staged billing, recurring billing logic, financial dashboard calculations, IndexedDB or Dexie, customer or business profile management, service catalogue, document numbering, backup and restore, Supabase, authentication, email, payment reminders, payment gateways, hosted CI or deployment.

Do not add a software licence without explicit approval. Do not modify the numerical PDF reference.

## 24. Verification

Run and report actual results for:

1. Dependency installation if dependencies changed.
2. Reproducible installation with `npm ci` if the lockfile changed.
3. `npm run check`.
4. `npm run test:e2e`.
5. Appropriate npm security audits.
6. Production bundle inspection.
7. Responsive layout checks.
8. Keyboard accessibility checks.
9. Light, dark and system appearance checks.
10. Documentation link validation.
11. `git diff --check`.
12. Staged privacy review.

The consolidated check includes formatting, linting, unit/component tests, typechecking and production build. Avoid unnecessarily repeating successful checks.

Verify the local development server and production preview. Preserve static-hosting compatibility. Confirm main, the legacy archive and numerical PDF reference remain unchanged. Report failures and limitations accurately.

## 25. Visual review evidence

Capture representative local screenshots of desktop light appearance, desktop dark appearance, collapsed desktop sidebar, mobile layout and open mobile navigation drawer.

Use fictional or empty interface states only. Save screenshots as ignored local test artifacts, not in the public repository. Provide exact local paths in the report. Do not claim visual approval on behalf of the user. The user must be able to inspect the actual app with `npm run dev`.

## 26. Acceptance criteria

Implementation 03 is complete only when:

- The temporary foundation screen is replaced by a functional reusable shell.
- All six navigation sections are accessible and active navigation is correctly indicated.
- Desktop navigation collapses and expands.
- Mobile navigation is usable and accessible.
- Light, dark and system modes work.
- Appearance and sidebar preferences persist.
- The interface is usable at narrow widths.
- Reusable components follow a consistent visual system.
- Keyboard interactions and focus handling work.
- Static-hosting compatibility is preserved.
- Local verification and production build pass.
- No unnecessary business functionality or private data is introduced.
- No hosted workflows or deployments are triggered.
- The implementation branch is committed and pushed.

Technical and user visual review precede any merge.

## 27. Git workflow

Continue on `implementation/03-design-system-and-application-shell`.

Use commit message:

`feat: establish design system and responsive application shell`

Inspect all changes before committing. Push the implementation branch to origin. If Git authentication fails, report the actual error and use an authorised alternative publishing method only if available. Verify the published commit and file tree.

Do not merge into main, force-push, delete branches, modify the legacy archive, trigger hosted workflows or deploy. Finish with a clean working tree and a local branch matching the published remote branch.

## 28. Final implementation report

Provide:

- Implementation status, repository, branch, base commit, final commit SHA and commit message.
- Design system decisions, application structure and reusable components.
- Navigation, appearance preferences, responsive behaviour and accessibility verification.
- Files created/modified and dependencies added with rationale.
- Actual unit/component and browser test counts, local quality-gate results and security audit results.
- Production asset sizes and comparison with Implementation 02.
- Local review URL and exact local screenshot paths.
- Risks, unexecuted checks, limitations and remaining blockers.
- GitHub push confirmation.

Distinguish verified results from assumptions. Do not claim visual approval, tests or performance measurements occurred unless they did. Leave the branch available for independent review and user visual acceptance.
