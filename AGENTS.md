<!-- BEGIN:nextjs-agent-rules -->
## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Agent instructions for this Seerr fork

This is a personal fork of Seerr, maintained for project-specific customizations while continuing to incorporate changes from upstream. These instructions apply to the entire repository. Read `CONTRIBUTING.md` and follow the existing project's technical conventions. Upstream is `seerr-team/seerr`.

## Priorities

- Prioritize long-term upstream maintainability. Keep changes to upstream files small, focused, and easy to rebase. Keep fork-specific business logic in dedicated modules where practical, with narrow integration points into existing code.
- Build features as natural extensions of Seerr rather than separate systems with their own conventions. Inspect comparable existing features before designing or implementing a change.
- Keep implementations simple. Prefer the least complicated design that satisfies the requirements. Avoid unnecessary abstractions, configuration flags, dependencies, compatibility layers, and speculative support for future use cases.
- Do not make a fork-specific feature optional merely to imitate upstream behavior. If the feature is intended to be integral to this fork, implement it directly. Maintainability comes from isolation and small integration points, not feature toggles.
- Preserve existing behavior outside the requested change. Do not perform unrelated refactors, formatting changes, or tooling changes as part of a feature or bug fix.
- Discuss significant design decisions and unresolved requirements before implementing them. When proposing alternatives, favor the simplest maintainable approach and explain meaningful trade-offs.

## Backend architecture

- Follow Seerr's existing TypeScript, Express, TypeORM, settings, API, permission, and error-handling patterns. Use established helpers and lifecycle hooks instead of duplicating behavior or creating a parallel architectural layer.
- Keep business logic out of route handlers when Seerr has an appropriate service, entity, or subscriber pattern. Reuse the existing transaction manager for database work performed within a transaction.
- Keep dedicated feature settings and routes isolated where appropriate. Do not unnecessarily couple them to General Settings or unrelated API contracts.
- Use the existing permission model and authorization helpers. Preserve request permissions, quotas, approval behavior, and access boundaries unless the requested feature explicitly changes them.
- Keep shared constants, API interfaces, validation schemas, and the OpenAPI specification (`seerr-api.yml`) consistent with the implementation. Do not import server-only dependencies into client components.
- For request-related features, reuse the existing request lifecycle, locking and concurrency patterns, scanners and reconciliation, API conventions, and frontend polling/cache mechanisms. Account for retries, partially available media, and other existing request states rather than implementing a separate lifecycle.

## Migrations and compatibility

- **Never support intermediate development versions of unreleased changes.** The `develop` branch is the release branch for this fork. Use pull requests merged into `develop` to determine what is released, rather than the deployment status of individual features.
- Changes that have not yet been merged into `develop` are unreleased. Do not add cleanup migrations, legacy configuration fallbacks, compatibility shims, dual-read/write paths, or special test fixtures for earlier iterations of those changes.
- If an unreleased change modifies its schema or configuration, update its original definitions and migrations directly. Delete obsolete code and tests instead of preserving them through a compatibility layer.
- Once a PR has been merged into `develop`, treat its migrations and persisted data structures as released. Never rewrite a migration that has been merged into `develop`, even if the change has not been included in a public release or deployed to production.
- Preserve the ability to upgrade from existing supported upstream Seerr installations and previously released fork versions. Use Seerr's normal migration mechanisms for actual upgrades: TypeORM schema migrations in `server/migration/` for database changes (including both SQLite and PostgreSQL), and the existing settings mechanism for genuine settings migrations when needed.
- Do not use settings migrations as a substitute for database migrations. Do not introduce a settings migration when normal settings defaults and merging are sufficient.
- Do not retroactively migrate historical data or change its meaning unless the feature requires it. A nullable field for records that legitimately predate a released change is different from a compatibility shim for an intermediate development version.
- Never reset or modify the developer's existing database or configuration just to accommodate an intermediate version. Explain if an unreleased change requires recreating a disposable development database or re-entering settings.

## Frontend and UI

- All new UI must look and behave like the existing Seerr interface. Use its existing components, layout, styling, Tailwind classes, form structure, buttons, dialogs, validation, loading states, and notifications. Do not invent a separate design system or use unstyled native inputs where styled Seerr patterns exist.
- For settings pages, inspect comparable existing settings pages and use their form field wrappers, labels, spacing, input classes, validation, and Save Changes behavior. Apply the same care to modals, history tables, request lists, and other new surfaces.
- Follow the existing localization and UI text conventions. Use the project's existing message definitions and locale workflow rather than hardcoding user-facing strings.
- Reuse the established data fetching, caching, polling, and revalidation patterns. Avoid unnecessary duplicate network requests and cache invalidation.
- Manually verify affected screens and interactions in the running application, not just the source code. The local development application is normally available at `http://localhost:5055`. Do not put local login credentials in this file or commit them to the repository.

## Testing and verification

- Use the existing Seerr test runner, structure, helpers, fixtures, and conventions. Add appropriate tests for new features and regression tests for bug fixes.
- **Fix test-only problems in the tests, not production code.** Never add production branches, compatibility code, workarounds, or behavior solely to satisfy a test. Change application code when the test exposes a real application defect.
- Preserve existing test coverage and avoid modifying unrelated tests. If an intentional behavior change or an incorrect test requires updating an existing test, make the smallest justified adjustment. Do not weaken assertions or remove meaningful coverage to make tests pass.
- Keep Cypress end-to-end tests simple and minimally mocked. Follow existing Seerr Cypress conventions, including existing authentication helpers and fixtures. Cover the actual user-facing workflow, including submission, approval, and decline for approval-based features.
- Test backend lifecycle, permissions, concurrency, recovery, and external integration behavior in server tests. Mock Sonarr/Radarr at the external API boundary rather than mocking the application behavior under test. Do not duplicate complex backend integration scenarios in Cypress unnecessarily.
- Use disposable test databases and the established test setup. Never seed, reset, or otherwise mutate the developer's running database merely to run automated tests.
- Use the existing `pnpm` commands and project tooling. Format changed files using Prettier and run relevant ESLint checks. Run the focused tests while developing, followed by the full test suite, type checking, and build before reporting completion:

  ```sh
  pnpm test
  pnpm typecheck
  pnpm lint
  pnpm format:check
  pnpm build
  ```

- Run the relevant Cypress specs against a correctly configured, isolated test instance using the project's existing Cypress setup. Do not introduce an alternative test harness or change production behavior to get Cypress working.
- If checks fail, investigate the cause. Distinguish pre-existing issues and environment restrictions from defects introduced by the change. Do not silently skip checks, claim unrun tests passed, or disable validation to hide a failure.
- Report what changed, what was actually verified, and any remaining failures or limitations. Leave existing user changes intact and do not commit, push, or open a PR unless requested.

## Existing fork feature decisions

Preserve these decisions when maintaining the associated features. They are not requirements that every future feature must follow.

### Branding

- Support independent custom sidebar/full and login/stacked logos using the existing branding settings and upload conventions.
- For the Casa Lalonde replacement branding, retain the reference logo's aspect ratio and exact font.

### Request Boost and Super Boost

- Boost and Super Boost apply configured tags to the corresponding Sonarr/Radarr item. An external process manages download queue priority based on those tags; Seerr should not implement its own download queue management.
- Boosting is a natural extension of requests and uses a similar permission and approval flow, with a separate Boost permission mask. Reuse the existing request/scanner lifecycle and polling conventions; preserve approval, retry, and reconciliation behavior.
- Keep end-to-end coverage for submitting, approving, and declining boosts. Exercise lifecycle and integration edge cases in server tests.

### Points

- Points are an integral, always-active feature of this fork, not an optional feature toggle.
- Points are awarded or deducted manually by administrators. All users start with zero points, and every user may have a negative balance. No spending limit, special overdraft permission, or insufficient-balance rejection.
- Charge on submission and refund when a pending request or boost is declined or deleted. Do not implement a reserve-then-consume system. Preserve the original payer and charge amount when issuing refunds; do not double-charge or double-refund.
- Do not charge existing requests or Boosts retroactively. Points migrations must preserve existing data from changes already merged into `develop`, including Boosts, and assign submission IDs where necessary without adding ledger charges. Newly submitted Boosts must have a valid points submission ID from their creation. Preserve the existing request and Boost permissions, quotas, and approval requirements.
- Keep costs configurable using the dedicated Points settings section. Use simple flat prices and allow zero-cost actions.

## Scope of this fork

These instructions guide development of the personal fork; they are not a request to submit AI-driven changes to upstream. Respect upstream's contribution and AI assistance policies for any upstream-facing work.
