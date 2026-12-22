# GeoGuard project plan

Created October 31, 2026 · Reviewed December 21, 2026

## Objective

Make GeoGuard reliably generate valid firewall policies from verified country IP data, with consistent behavior in development, production, the UI, and the API. Complete correctness and deployment fixes before major dependency upgrades.

## Current status

Implementation and local release checks are complete. [Release notes](RELEASE.md)
record the tested versions, data revision, namespace checks and limitations.
Before rollout, verify hosted CI and test with the intended host's existing
firewall configuration in staging. Follow the [operations guide](README.md).

## Phase 1 — Restore a working baseline

- [x] Adopt Bun as the preferred package manager; align README commands with `bun install` and `bun run` after verifying compatibility.
- [x] Pin the Bun version and declare the supported Node version. Keep Node as the production runtime initially; evaluate a Bun runtime migration separately.
- [x] Commit `bun.lock` and use `bun install --frozen-lockfile` in CI. Review any blocked dependency lifecycle scripts and trust only those required.
- [x] Convert `server.js` to ESM, including file-path and `__dirname` handling.
- [x] Add explicit development dependencies for Node types and any required map typings; do not rely on transitive installations.
- [x] Add a `typecheck` script and resolve baseline errors.
- [x] Verify development startup, production build, and production startup.

Acceptance criteria:

- A clean checkout installs reproducibly with a frozen lockfile.
- Typechecking and production build pass.
- Production serves the built UI and responds to both generation/data endpoints.

## Phase 2 — Protect the iptables workflow and validate data

- [x] Add deterministic country and special-range fixtures. For IPv4-only and dual-stack iptables, assert exact membership with ipset enabled and disabled.
- [x] Hide eBPF, ebtables, and IPFW in the UI and reject unsupported engines in both APIs. Reject stale saved selections before generation.

- [x] Define a shared request schema: supported engines, actions, known country codes, special ranges, booleans, and explicit empty-selection behavior.
- [x] Reject unknown values, malformed payloads, invalid types, excessive request sizes, and oversized selections with clear API errors.
- [x] Remove simulated CIDRs from all deployable policy generation paths.
- [x] Make missing, empty, unreadable, or invalid datasets stop generation with an actionable message; never label simulated data as local database data.
- [x] Validate and normalize IPv4/IPv6 CIDRs before rendering commands.
- [x] Repair `process.sh`: choose one upstream provider, use the actual clone directory, honor the destination, quote paths, stop on errors, and clean up temporary files.
- [x] Replace hardcoded macOS paths with one configurable data directory shared by development and production.
- [x] Record provider, retrieval time, dataset revision, and address-family coverage.
- [x] Document upstream attribution and data redistribution requirements.

Acceptance criteria:

- Country inputs containing newlines, shell syntax, or path traversal are rejected.
- Missing data for any requested country or address family returns an error and produces no executable policy. Cover the case where only IPv6 is missing.
- Unsupported engines return a clear 4xx response with no script. The browser displays the error without generating a fallback.
- A fresh data import works with a destination containing spaces.
- Dataset identity and freshness are visible to the user.

## Phase 3 — Consolidate and correct policy generation

- [x] Extract one shared data-loading and generation layer, called by both Vite middleware and the production server.
- [x] Make the UI consume that implementation through the API; remove its independent deployable-script fallback.
- [x] Derive the Script and Inspect Data views from the same validated policy data.
- [x] Centralize special ranges and apply them consistently in both environments.
- [x] Generate nftables configuration for `nft -f`, with correct interval handling and deduplication/normalization of overlapping ranges.
- [x] Define ALLOW behavior explicitly, including how it interacts with existing chains and default policies; label it accurately in the UI.
- [x] Add required-command and privilege checks, including IPv6 prerequisites.
- [x] Stop on application failures and print success only after verified success.
- [x] Replace destructive flush-then-populate operations with atomic updates where supported; define backup, rollback, repeat-application, and removal behavior.
- [x] Provide a validation/preview path before applying a policy.

Acceptance criteria:

- Equivalent UI and API requests produce equivalent scripts, ignoring timestamps.
- Development and production return identical policy data for the same dataset.
- Supported scripts pass shell syntax checks; nftables configuration passes native validation in an isolated Linux environment.
- Repeat application does not duplicate rules; failed updates preserve the prior working policy or restore it through the documented rollback path.
- IPv4-only, dual-stack, special-range, overlapping-range, ALLOW, and BLOCK cases have explicit expected behavior.

## Phase 4 — Add regression checks and CI

- [x] Run the Phase 2 fixtures against development and production and compare both API responses with the UI output.
- [x] Add meaningful tests for request validation, missing data, CIDR validation, shell injection, supported engines, policy parity, and application failures.
- [x] Test firewall behavior in isolated Linux containers or network namespaces; never apply generated policies to the developer or CI host firewall.
- [x] Replace diagnostics that compare simulated output with checks against the shared implementation and known fixture expectations.
- [x] Add test and lint scripts, alongside typechecking and build checks.
- [x] Run frozen installation, typecheck, build, and development and production smoke checks in CI.
- [x] Extend CI with lint, regression tests, and isolated firewall checks.
- [x] Audit the resolved dependency tree; address actionable vulnerabilities and document any remaining exceptions.

Acceptance criteria:

- CI catches the startup, nftables syntax, synthetic-data, injection, and unsupported engine regressions found during review.
- Core checks run without live geolocation services or changing upstream datasets.
- A failed required check blocks release.

## Phase 5 — Update dependencies and frontend delivery

- [x] Upgrade in separate reviewable groups, checking behavior after each group.
- [x] Remove unused direct dependencies and obsolete API-key injection.
- [x] Replace Tailwind's runtime CDN script with build-time styling.
- [x] Remove the obsolete import map and duplicate script/CSS entries in `index.html`.
- [x] Pin or bundle map assets and handle asset-load failures visibly.

Acceptance criteria:

- CI passes after each migration group.
- Map selection, icons, styling, downloads, and clipboard behavior pass a browser smoke test against the production build.
- Installed dependencies and shipped assets match the documented build process.

## Phase 6 — Finish product behavior and documentation

- [x] Build CLI examples from the current origin so local HTTP works; make HTTP failures explicit before presenting a script for execution.
- [x] Validate saved settings and recover gracefully from corrupt cookies or localStorage values.
- [x] Add IP-input validation, timeouts, and clear geolocation rate-limit errors.
- [x] Reconcile requirements and UI claims about AI with the implemented feature set.
- [x] Either integrate custom IP sets end to end or remove the unused component, configuration fields, and associated claims.
- [x] Remove the unused IP trie unless it has a defined, tested purpose.
- [x] Correct the repository link and document setup, data refresh, API requests, deployment, supported engines, ALLOW semantics, rollback, and removal.
- [x] Document data-provider limitations and the behavior of stale or unavailable data.

Acceptance criteria:

- README instructions work from a clean checkout through production startup.
- UI controls correspond to implemented behavior, with actionable failure messages.
- Requirements, API examples, diagnostics, and generated output agree.

## Phase 7 — Policy semantics and safe rollout

- [x] Replace ALLOW with ALLOW_ONLY and make both engines behave the same.
- [x] Keep replies, loopback and essential ICMPv6 working under every policy.
- [x] Match multicast by destination and add the 41 territories missing from the catalog.
- [x] Skip address families the provider does not list, with a warning.
- [x] Add confirmation, rollback, SSH lockout protection, management list, port scope and removal.
- [x] Listen on localhost by default, return JSON 404s and compress API responses.
- [x] Prune old snapshots, warn about stale data and provide systemd units.
- [x] Test between two connected namespaces instead of over loopback.
- [ ] Filter forwarded traffic, including published container ports.
- [ ] Pass hosted CI.

## Validation before a direct push to main

Run the baseline checks on the exact revision being pushed, using the
versions in `.node-version` and `.bun-version`. Run any additional checks
relevant to the change. Push directly to `origin/main` after validation
passes. CI repeats the baseline on push.

```sh
bun install --frozen-lockfile &&
  bun audit &&
  bun run lint &&
  bun run typecheck &&
  bun run test &&
  bun run build &&
  bun run smoke --browser &&
  bun run smoke:dev &&
  bun run firewall
```

## Release gate

- [x] Complete phases 1–4 before treating generated policies as deployment-ready.
- [x] Verify a clean installation and local production startup with real imported data.
- [ ] Verify the production deployment with real imported data and the target firewall configuration.
- [x] Complete isolated firewall integration tests and a rollback exercise.
- [x] Record the tested Node version, dependency lockfile, dataset revision, supported engines, and known limitations in release notes.

Major dependency migrations and optional feature expansion must not delay removal of simulated policy data, input validation, or correction of broken script output.
