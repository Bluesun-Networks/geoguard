# GeoGuard release candidate · December 16, 2026

Local validation used Linux, Node 24.22.2, Bun 1.4.4 and the frozen bun.lock with SHA-256 `fcac3bbb51c818ce5ebbad64640a1353030c9b5cf111ef554d84c2203debf4ef`. Bun audit reported no vulnerabilities. The d3-color override selects 3.1.0 to resolve a transitive advisory. Vite emits module directive warnings for client libraries. Both browser builds passed.

The imported [ipverse revision](https://github.com/ipverse/country-ip-blocks/commit/4c55e428a86384fbd28000d1bb1956ca22ef4b3e) contained 238 IPv4 and 232 IPv6 country files. All 197 catalog entries had IPv4. CF, ER and KP lacked IPv6. Dual-stack requests for those codes fail explicitly.

A fresh install in a path containing spaces passed lint, typechecking, 11 unit tests, build, development and production smoke tests, Chromium checks and a production server check against imported data. Live IP lookup availability was not tested. Browser tests simulate valid responses and throttling.

Linux network namespaces verified iptables with and without ipset and nftables. Tests exercised repeat application, IPv4 and IPv6 packet drops, failed replacement and recovery by reapplying the previous ALLOW policy. A separate US dual-stack policy with 41,096 prefixes applied successfully with ipset and nftables. The host firewall was untouched.

## Rollout limits

- Reserve GeoGuard names, serialize updates and keep a working rollback script. iptables transactions are per family. Existing IPv6 rules survive an IPv4-only iptables update.
- Scripts target local inbound traffic. Forwarded and outbound traffic are outside scope. Delegation data can be stale or differ from physical location.
- eBPF, ebtables and IPFW requests now fail. No synthetic policy fallback, AI explanation or custom set editor is included.
- The production entry point was tested locally. Hosted CI, a public deployment and interaction with a particular host's existing firewall remain unverified. Check those before rollout.
