# GeoGuard release candidate · December 21, 2026

Local validation used Linux, Node 24.22.2, Bun 1.4.4 and the frozen bun.lock with SHA-256 `fcac3bbb51c818ce5ebbad64640a1353030c9b5cf111ef554d84c2203debf4ef`. Bun audit reported no vulnerabilities. The d3-color override selects 3.1.0 to resolve a transitive advisory. Vite emits module directive warnings for client libraries. Both browser builds passed.

The imported [ipverse revision](https://github.com/ipverse/country-ip-blocks/commit/4c55e428a86384fbd28000d1bb1956ca22ef4b3e) contained 238 IPv4 and 232 IPv6 country files. All 238 regions are selectable and have IPv4. CF, ER, FK, KP, MS and YT have no IPv6 and are skipped for that family with a warning.

**Breaking changes.** `ALLOW` and `ACCEPT` are rejected in favor of `ALLOW_ONLY`, which drops everything else. Scripts need a terminal confirmation or `--yes`. The server listens on 127.0.0.1 unless `HOST` is set. An IPv4-only iptables policy now removes earlier GeoGuard IPv6 rules.

Lint, typechecking, 22 unit tests, build, production and development smoke tests, Chromium checks and a check against imported data passed. Live IP lookup was not tested.

Firewall tests ran between two connected namespaces for iptables with and without ipset and for nftables. They cover both actions, replies, loopback, multicast, neighbor discovery, ports, management, lockout refusal, confirmation timeout, a killed script, failure in the second address family, and removal. Rolling back from another policy to a US dual-stack policy of 41,096 prefixes restored identical rules with ipset and nftables. ALLOW_ONLY with all 238 regions, 250,572 prefixes, applied with both. The host firewall was untouched.

## Rollout limits

- Reserve GeoGuard names. iptables transactions are per family. Rollback covers GeoGuard rules only and cannot run if every process of the script is killed or the host loses power.
- iptables without ipset is limited to 10,000 ranges per address family. Hosted CI applies and replaces a policy of that size as root. An unprivileged namespace fails between 500 and 1,000 rules and rolls back.
- Scripts target local inbound traffic. Forwarded traffic, including published container ports, and outbound traffic are outside scope. Delegation data can be stale or differ from physical location.
- eBPF, ebtables and IPFW requests now fail. The systemd units passed syntax verification but have not run on a real host.
- Hosted CI passes the full suite. A public deployment and interaction with a particular host's existing firewall remain unverified. Check those before rollout.
