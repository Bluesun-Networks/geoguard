# GeoGuard

GeoGuard generates inbound Linux firewall policies from country delegations and built-in networks. Select sources on the map or in the list, review the script and prefixes together, then download the Bash script. The web service never applies firewall rules.

## Run locally

Use Node 24.22.2, Bun 1.4.4, Linux, Git and Bash. Run from the repository root.

```sh
bun install --frozen-lockfile
./process.sh
bun run dev
```

Open http://127.0.0.1:5173. Built-in ranges work without importing data. The optional IP lookup sends the address to ipapi.co over HTTPS. Diagnostics use 8.8.8.8 for that check. Lookup failures do not affect generation.

For production run `bun run build` then `bun run start`. Keep the server, services, constants, dependencies, data and dist directory together. Node listens on all interfaces on port 3000 by default. Set `PORT` to change it. Run unprivileged behind a TLS reverse proxy with access and request limits. The API has no built-in authentication. Large requests can be expensive.

## Data refresh

Run `./process.sh` again to publish a new snapshot. Export `GEOGUARD_DATA_DIR` before import and startup to override the default `ipblocks`. The importer also accepts the legacy destination variable `DEST_DIR`. Use an absolute path for services with different working directories.

The importer validates the aggregated files from [ipverse country-ip-blocks](https://github.com/ipverse/country-ip-blocks), then switches the current symlink. Each snapshot includes a manifest with commit, retrieval time and family coverage. Retain previous snapshots for rollback and prune unused snapshots after readers finish. To roll back, point current at an earlier snapshot and regenerate. Existing firewall rules stay unchanged until you apply a script.

The upstream [CC0 dedication](https://github.com/ipverse/country-ip-blocks/blob/master/LICENSE) permits redistribution without mandatory attribution. Keep provenance with any copies. These are administrative delegations, which can differ from physical locations. Data stays available until refreshed, with no expiry. Review the timestamp before use. Legacy directories containing ipv4/us.cidr and ipv6/us.cidr directly are accepted with unknown provenance. Missing, empty or malformed requested country files stop the entire request. A country may have no IPv6 delegation.

## API

Send JSON by POST. This example saves a script for inspection.

```sh
curl -fsS http://127.0.0.1:3000/v1/generate \
  -H 'Content-Type: application/json' \
  -d '{"countries":["AD"],"type":"iptables","action":"BLOCK","use_ipset":true,"use_ipv6":true}' \
  -o policy.sh && bash -n policy.sh
```

- `/v1/generate` returns Bash. `/v1/data` returns region and CIDR arrays. `/v1/preview` returns script, ruleset and dataset metadata from one snapshot.
- Provide a nonempty array of catalog codes or use the legacy `country` string or array. Built-ins are RFC1918, LOOPBACK, CGNAT, LINKLOCAL and MULTICAST. Built-ins without IPv6 have only IPv4 entries. Unknown fields or values fail. The body limit is 16 KiB and the selection count cannot exceed the catalog size.
- Defaults are iptables, BLOCK, ipset enabled and IPv6 disabled. Flags are JSON booleans. nftables uses native sets. DROP and ACCEPT are aliases for BLOCK and ALLOW.
- Errors return JSON with an error message. Check HTTP status before execution, including in pipelines.

## Application and recovery

Review the entire script and test it in a disposable network namespace. Reserve the names below exclusively for GeoGuard. Have console access, a known-good script and a backup before changing a live firewall. A matching DROP can disconnect your session. ALLOW accepts matching sources, potentially bypassing later INPUT restrictions. It leaves unmatched traffic subject to existing rules. It does not create a default-deny policy.

Apply reviewed scripts with Bash as root, one at a time. Use one engine per host. Switching engines leaves the other engine's rules in place. Rules are runtime changes. Use your distribution's firewall persistence mechanism if needed.

- **iptables** requires iptables and iptables-restore, plus ip6tables equivalents for dual stack, and ipset and grep when enabled. A jump at the front of INPUT targets GEOGUARD. Updates replace that chain per family using restore with noflush. Staged sets alternate between gg4_a and gg4_b or gg6_a and gg6_b. IPv4-only updates leave IPv6 untouched. A second-family failure can leave IPv4 updated. Reapply the previous dual-stack script to roll back both families.
- **nftables** requires nft. The script checks the configuration with nft -c and replaces the whole inet geoguard table in one transaction. Its input chain runs at priority -10. Later base chains can still drop accepted traffic. IPv4-only updates remove previous GeoGuard IPv6 rules. Reapply the prior script to roll back.
- **Backup and removal** Save the previous scripts and capture iptables-save, ip6tables-save and ipset save output or nft list ruleset before deployment. For nftables removal run `nft delete table inet geoguard`. For each managed iptables family use `iptables -D INPUT -j GEOGUARD`, then `iptables -F GEOGUARD` and `iptables -X GEOGUARD`, substituting ip6tables for IPv6. Destroy remaining unreferenced GeoGuard sets individually with `ipset destroy NAME`. Verify the resulting rules against the backup.

## Verification

```sh
bun run lint
bun run typecheck
bun run test
bun run build
bun run smoke
bun run smoke:dev
bun run smoke --browser
bun run smoke --real
bun run firewall
bun audit
```

Browser checks use Chromium at /usr/bin/chromium or the path in CHROMIUM. They mock ipapi.co. Real smoke requires imported Andorra data. Firewall checks require Linux network namespaces, iproute2, ping, iptables, ipset and nftables. They fail if namespace creation fails. See [release notes](RELEASE.md) for the tested configuration.
