# AGENTS.md

Repository-wide instructions for coding agents.

## Workspace and boundaries

- This is the only active Travel Budget repository. The sibling `travel-budget-mobile` is retired.
  Do not implement, install, or commit there.
- Read the [documentation index](docs/README.md) and [workspace guide](docs/DEVELOPMENT.md)
  before implementation, then follow the relevant application's additional rules.
  - `apps/web` owns the Next.js Web app and single backend. Read the [Web rules](apps/web/AGENTS.md)
    and [Web docs](apps/web/docs/README.md) for Web, service, model, or migration changes.
  - `apps/mobile` is the Expo iOS/Android client. Read the [Mobile rules](apps/mobile/AGENTS.md)
    and [Mobile docs](apps/mobile/docs/README.md) for native changes.
  - `packages/contracts` contains pure Zod/TypeScript HTTP schemas and one generated OpenAPI artifact.
- Run `pnpm install` at the repository root. Commit only the root `pnpm-lock.yaml` and
  `pnpm-workspace.yaml`. Use `workspace:*` for local package dependencies.
- From the root, run `pnpm dev` for Web or `pnpm dev:mobile` for Expo. Use pnpm filters
  to run app-local scripts in their own directories.
- Mobile consumes versioned HTTP APIs and `@travel-budget/contracts`. Never import Web source,
  Next.js Server Actions, Mongoose, or server SDKs into Mobile or contracts.
- Contracts must remain platform-independent, with no React, database, secrets, or server effects.
  Update schemas once and run `pnpm contracts:generate`; verify with `pnpm contracts:check`.
- Keep one backend, existing money/rounding/date-only rules and public/member privacy boundaries.
  AI produces editable drafts requiring user confirmation by default. Only dedicated external
  MCP write tools with explicit, feature-specific Web consent may skip per-item review. Recheck
  authorization and trip roles inside the existing write transaction. Keep proposal tools draft-only.
- Preserve application-specific React/Expo compatibility. Do not force all framework versions
  to match merely because this is a workspace.
- Run affected behavior tests and required application checks. For workspace changes, validate
  root frozen install, `pnpm check`, `pnpm test:run`, `pnpm build`, and `pnpm export:check`.
  Native bundle export does not replace simulator/device tests.

## Documentation and changelog

- Use the [cross-platform design guide](docs/design/README.md) for shared Web/Mobile behavior
  and platform differences. Update the feature specification there when a shared workflow
  changes, and link to it from the affected app documentation.
- Every development task must update the project changelog at `docs/changelog.md` before completion, including fixes,
  features, tests/tooling, and documentation changes. Group related work into one dated entry;
  use 1–3 short bullets describing the outcome and affected app, plus material limitations if any.
- Use dates and an `Unreleased` section for uncommitted/unreleased work. Do not invent release
  versions or claim deployment; application versions remain in each application's `package.json`.
- Consolidate reports about the same topic into one short document, not separate rounds or phases.
- Keep one changelog for the repository; do not add app-local changelogs or per-task progress reports.
- Documentation should record key points, not a work diary: current behavior, necessary commands,
  important decisions, and remaining work. Update the authoritative document and link to it instead
  of repeating content. Close completed plans with a short outcome, verification, and limitations.
- Summarize old reports rather than appending every attempt, test log, or implementation step.
  Keep essential operational instructions and evidence links; use Git history for detailed changes.

## Software version and commits

- Each application's `package.json.version` is its single source of truth: `apps/web/package.json`
  and `apps/mobile/package.json`. Do not copy numeric product versions into code or documentation.
  Root workspace and private contracts are coordination packages, not product releases.
- Before creating a commit, inspect the complete deliverable. If shipped application behavior
  changes, bump the affected application's version in the same commit; releases are independent.
- Use Semantic Versioning: patch by default for fixes, UI adjustments and small compatible
  improvements; minor for compatible user-facing features; major only on explicit user request.
- Pure docs, tests, formatting, CI, dependency maintenance and behavior-preserving refactors
  normally do not bump application versions. A task with WIP commits bumps once in its final
  deliverable commit.
- Use `pnpm --filter <app> exec pnpm version patch|minor --no-git-tag-version` or run the version
  command from the application directory. Include resulting manifest/lockfile changes.
- Do not bump merely because files changed if the user did not ask for a commit, unless a new
  version is explicitly part of the task.
- Do not commit, push, tag, publish, deploy, run remote migrations, submit store builds, or
  configure remote services without a user request. Version bumps do not authorize those actions.
