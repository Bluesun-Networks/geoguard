# GeoGuard project plan

Created October 31, 2026 · Reviewed December 15, 2026

## Objective

Make GeoGuard reliably generate valid firewall policies from verified country IP data, with consistent behavior in development, production, the UI, and the API. Complete correctness and deployment fixes before major dependency upgrades.

## Current status and priorities

Preserve the existing IPv4 and IPv6 iptables workflow. The maintainer uses it
with real country data. Git ignores `ipblocks/`, so a clean checkout alone
cannot tell us which data a deployed instance uses.

| Engine | Evidence from generation tests | Next step |
| --- | --- | --- |
| iptables with ipset | The development API loaded both supplied IPv4 and IPv6 prefixes. The script passed `bash -n`. | Capture this behavior in regression tests, including the direct-rule variant without ipset. |
| nftables | Both supplied prefixes appeared in the output, but `bash -n` rejected the unquoted set declaration. | Fix rendering and validate the configuration with nftables before enabling it for deployment. |
| eBPF, ebtables, IPFW | Each returned HTTP 200 and a script that reported success without generating rules. | Hide these options and reject API requests for them. Consider each engine separately if there is demand. |

These checks examined generated text. No firewall rules were applied.
The production server at `246213f` still reads a hardcoded macOS directory
and missed a fixture that development loaded from `ipblocks/`. With no
US dataset, the data endpoint returned an empty list while dual-stack
ipset generation emitted 45 synthetic IPv4 and 30 synthetic IPv6 entries.

Start with regression fixtures for the working iptables path. Then remove
silent substitution, align the data loaders, and reject unsupported engines.
Repair nftables before expanding engine support. Add tests alongside each
fix and use Phase 4 to verify the complete workflow.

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

Phase 1 verified with Bun 1.4.4 and Node 24.22.2: clean frozen
installation, typecheck, production build, and smoke checks for the UI
and both API endpoints in development and production. Baseline CI runs
these checks. Shared special ranges and the plural `countries` request
field now work in development; full generator parity remains Phase 3.
The reviewed dependency lifecycle scripts remain blocked.

## Phase 2 — Protect the iptables workflow and validate data

- [ ] Add deterministic country and special-range fixtures. For IPv4-only and dual-stack iptables, assert exact membership with ipset enabled and disabled.
- [ ] Hide eBPF, ebtables, and IPFW in the UI and reject unsupported engines in both APIs. Reject stale saved selections before generation.

- [ ] Define a shared request schema: supported engines, actions, known country codes, special ranges, booleans, and explicit empty-selection behavior.
- [ ] Reject unknown values, malformed payloads, invalid types, excessive request sizes, and oversized selections with clear API errors.
- [ ] Remove simulated CIDRs from all deployable policy generation paths.
- [ ] Make missing, empty, unreadable, or invalid datasets stop generation with an actionable message; never label simulated data as local database data.
- [ ] Validate and normalize IPv4/IPv6 CIDRs before rendering commands.
- [ ] Repair `process.sh`: choose one upstream provider, use the actual clone directory, honor the destination, quote paths, stop on errors, and clean up temporary files.
- [ ] Replace hardcoded macOS paths with one configurable data directory shared by development and production.
- [ ] Record provider, retrieval time, dataset revision, and address-family coverage.
- [ ] Document upstream attribution and data redistribution requirements.

Acceptance criteria:

- Country inputs containing newlines, shell syntax, or path traversal are rejected.
- Missing data for any requested country or address family returns an error and produces no executable policy. Cover the case where only IPv6 is missing.
- Unsupported engines return a clear 4xx response with no script. The browser displays the error without generating a fallback.
- A fresh data import works with a destination containing spaces.
- Dataset identity and freshness are visible to the user.

## Phase 3 — Consolidate and correct policy generation

- [ ] Extract one shared data-loading and generation layer, called by both Vite middleware and the production server.
- [ ] Make the UI consume that implementation through the API; remove its independent deployable-script fallback.
- [ ] Derive the Script and Inspect Data views from the same validated policy data.
- [ ] Centralize special ranges and apply them consistently in both environments.
- [ ] Generate nftables configuration for `nft -f`, with correct interval handling and deduplication/normalization of overlapping ranges.
- [ ] Define ALLOW behavior explicitly, including how it interacts with existing chains and default policies; label it accurately in the UI.
- [ ] Add required-command and privilege checks, including IPv6 prerequisites.
- [ ] Stop on application failures and print success only after verified success.
- [ ] Replace destructive flush-then-populate operations with atomic updates where supported; define backup, rollback, repeat-application, and removal behavior.
- [ ] Provide a validation/preview path before applying a policy.

Acceptance criteria:

- Equivalent UI and API requests produce equivalent scripts, ignoring timestamps.
- Development and production return identical policy data for the same dataset.
- Supported scripts pass shell syntax checks; nftables configuration passes native validation in an isolated Linux environment.
- Repeat application does not duplicate rules; failed updates preserve the prior working policy or restore it through the documented rollback path.
- IPv4-only, dual-stack, special-range, overlapping-range, ALLOW, and BLOCK cases have explicit expected behavior.

## Phase 4 — Add regression checks and CI

- [ ] Run the Phase 2 fixtures against development and production and compare both API responses with the UI output.
- [ ] Add meaningful tests for request validation, missing data, CIDR validation, shell injection, supported engines, policy parity, and application failures.
- [ ] Test firewall behavior in isolated Linux containers or network namespaces; never apply generated policies to the developer or CI host firewall.
- [ ] Replace diagnostics that compare simulated output with checks against the shared implementation and known fixture expectations.
- [ ] Add test and lint scripts, alongside typechecking and build checks.
- [x] Run frozen installation, typecheck, build, and development and production smoke checks in CI.
- [ ] Extend CI with lint, regression tests, and isolated firewall checks.
- [ ] Audit the resolved dependency tree; address actionable vulnerabilities and document any remaining exceptions.

Acceptance criteria:

- CI catches the startup, nftables syntax, synthetic-data, injection, and unsupported engine regressions found during review.
- Core checks run without live geolocation services or changing upstream datasets.
- A failed required check blocks release.

## Phase 5 — Update dependencies and frontend delivery

The versions below were checked against npm during the October 31 review. They are migration candidates, not automatic upgrade instructions. Recheck releases, advisories, and compatibility before implementation. Declared ranges are not the same as installed versions.

| Package | Current declaration | Latest checked | Planned action |
| --- | --- | --- | --- |
| React / React DOM | `^18.3.1` | `19.3.1` | Upgrade together after establishing tests. |
| React / React DOM types | `^18.3.1` | `19.3.0` | Align with the React migration. |
| Vite | `^7.3.1` | `8.3.5` | Review migration and Node requirements. |
| TypeScript | `^5.0.0` | `7.0.2` | Review intervening migrations and configuration changes separately. |
| lucide-react | `^0.460.0` | `1.66.0` | Check icon exports and rendering changes. |
| react-simple-maps | `^3.0.0` | `5.0.5` | Check map behavior and React compatibility. |
| @google/genai | `^1.34.0` | `2.32.0` | Remove unless an actual AI feature is retained. |
| d3-geo | `^3.1.1` | `3.1.1` | Remove direct dependency if still unused. |
| d3-selection | `^3.0.0` | `3.0.0` | Remove direct dependency if still unused. |

- [ ] Upgrade in separate reviewable groups, checking behavior after each group.
- [ ] Remove unused direct dependencies and obsolete API-key injection.
- [ ] Replace Tailwind's runtime CDN script with build-time styling.
- [ ] Remove the obsolete import map and duplicate script/CSS entries in `index.html`.
- [ ] Pin or bundle map assets and handle asset-load failures visibly.

Acceptance criteria:

- CI passes after each migration group.
- Map selection, icons, styling, downloads, and clipboard behavior pass a browser smoke test against the production build.
- Installed dependencies and shipped assets match the documented build process.

## Phase 6 — Finish product behavior and documentation

- [ ] Build CLI examples from the current origin so local HTTP works; make HTTP failures explicit before presenting a script for execution.
- [ ] Validate saved settings and recover gracefully from corrupt cookies or localStorage values.
- [ ] Add IP-input validation, timeouts, and clear geolocation rate-limit errors.
- [ ] Reconcile requirements and UI claims about AI with the implemented feature set.
- [ ] Either integrate custom IP sets end to end or remove the unused component, configuration fields, and associated claims.
- [ ] Remove the unused IP trie unless it has a defined, tested purpose.
- [ ] Correct the repository link and document setup, data refresh, API requests, deployment, supported engines, ALLOW semantics, rollback, and removal.
- [ ] Document data-provider limitations and the behavior of stale or unavailable data.

Acceptance criteria:

- README instructions work from a clean checkout through production startup.
- UI controls correspond to implemented behavior, with actionable failure messages.
- Requirements, API examples, diagnostics, and generated output agree.

## Validation before a direct push to main

Run the baseline checks on the exact revision being pushed, using the
versions in `.node-version` and `.bun-version`. Run any additional checks
relevant to the change. Push directly to `origin/main` after validation
passes. CI repeats the baseline on push.

```sh
bun install --frozen-lockfile &&
  bun run typecheck &&
  bun run build &&
  bun run smoke &&
  bun run smoke:dev
```

## Release gate

- [ ] Complete phases 1–4 before treating generated policies as deployment-ready.
- [ ] Verify a clean installation and production deployment with real imported data.
- [ ] Complete isolated firewall integration tests and a rollback exercise.
- [ ] Record the tested Node version, dependency lockfile, dataset revision, supported engines, and known limitations in release notes.

Major dependency migrations and optional feature expansion must not delay removal of simulated policy data, input validation, or correction of broken script output.
