# GeoGuard

GeoGuard generates inbound Linux firewall policies from country delegations and built-in networks. Select sources on the map or in the list, review the script and prefixes together, then download the Bash script. The web service never applies firewall rules.

## Run locally

Use Node 24.22.2, Bun 1.4.4, Linux, Git and Bash. Run from the repository root.

```sh
bun install --frozen-lockfile
./process.sh
bun run dev
```

Open http://127.0.0.1:5173. Built-in ranges work without importing data. The optional IP lookup sends the address over HTTPS to ipapi.co and, if that fails, to api.ipquery.io. Each attempt has a four-second timeout. Diagnostics use 8.8.8.8 for that check. Lookup failures do not affect generation.

For production run `bun run build` then `bun run start`. Keep the server, services, constants, dependencies, data and dist directory together. Node listens on 127.0.0.1 port 3000 by default. Set `HOST` and `PORT` to change that. In a container, set `HOST=0.0.0.0`. Run unprivileged behind a TLS reverse proxy with access and request limits. The API has no built-in authentication. Large requests can be expensive.

For the public site, follow the [Nautilus deployment and rollback runbook](deploy/nautilus.md). Pushing to main runs CI only.

## Data refresh

Run `./process.sh` again to publish a new snapshot. Export `GEOGUARD_DATA_DIR` before import and startup to override the default `ipblocks`. The importer also accepts the legacy destination variable `DEST_DIR`. Use an absolute path for services with different working directories.

The importer validates the aggregated files from [ipverse country-ip-blocks](https://github.com/ipverse/country-ip-blocks), then switches the current symlink. Each snapshot includes a manifest with commit, retrieval time and family coverage. The three newest snapshots are kept. Set `GEOGUARD_KEEP_SNAPSHOTS` to change that. To roll back, point current at an earlier snapshot and regenerate. Existing firewall rules stay unchanged until you apply a script.

The upstream [CC0 dedication](https://github.com/ipverse/country-ip-blocks/blob/master/LICENSE) permits redistribution without mandatory attribution. Keep provenance with any copies. These are administrative delegations, which can differ from physical locations. Data has no expiry, but policies built from data older than 30 days carry a warning. Legacy directories containing ipv4/us.cidr and ipv6/us.cidr directly are accepted with unknown provenance. Missing, empty or malformed country files stop the entire request. When the manifest shows that a country has no delegation in one address family, that family is skipped with a warning.

[geoguard-data.timer](deploy/geoguard-data.timer) and its [service](deploy/geoguard-data.service) refresh the data weekly. They assume an installation in /opt/geoguard, a `geoguard` user and data in /var/lib/geoguard. Start the web service with the same `GEOGUARD_DATA_DIR`.

## API

Send JSON by POST. This example saves a script for inspection.

```sh
curl -fsS http://127.0.0.1:3000/v1/generate \
  -H 'Content-Type: application/json' \
  -d '{"countries":["AD"],"type":"iptables","action":"BLOCK","use_ipset":true,"use_ipv6":true}' \
  -o policy.sh && bash -n policy.sh
```

- `/v1/generate` returns Bash. `/v1/data` returns region and CIDR arrays. `/v1/preview` returns script, ruleset, warnings and dataset metadata from one snapshot.
- `countries` is a nonempty array of catalog codes. The legacy `country` string or array also works. Built-ins are RFC1918, LOOPBACK, CGNAT, LINKLOCAL and MULTICAST. MULTICAST matches the destination, the others match the source.
- `action` is `BLOCK` (default, alias `DROP`) or `ALLOW_ONLY`. The former `ALLOW` and `ACCEPT` values are rejected.
- `type` is `iptables` (default) or `nftables`. `use_ipset` defaults to true and only affects iptables. Without it a policy is limited to 10,000 ranges per address family. Unprivileged containers may manage fewer than 1,000, in which case the script fails and rolls back.
- `use_ipv6` defaults to false for BLOCK and true for ALLOW_ONLY. An IPv4-only policy does not filter IPv6 at all.
- `ports` limits filtering to at most 32 entries such as `"tcp/22"` or `"udp/6000-6010"`. Everything else, including ping, is then unfiltered.
- `management` lists at most 64 addresses or networks that are never dropped.
- Unknown fields or values fail. The body limit is 16 KiB.
- Errors return JSON with an error message. Check HTTP status before execution, including in pipelines.

## What a policy does

GeoGuard only ever drops traffic. Whatever it permits continues to your other firewall rules, so it never opens a port.

- **BLOCK** drops new inbound traffic from the selected networks.
- **ALLOW_ONLY** drops new inbound traffic from everywhere else. Include your own network, for example RFC1918.

Replies to outbound connections, loopback, DHCP replies, the management list, and the ICMPv6 messages IPv6 depends on always pass. Connections already open when a policy is applied stay open.

Only traffic to the host itself is covered. **Published Docker and other container ports are forwarded traffic and are not filtered**, nor is routed or outbound traffic.

## Apply, confirm and remove

Review the script and have console access. Then run it in a terminal on the host:

```sh
sudo bash policy.sh
```

The policy becomes active and you have 60 seconds to type `keep`. Open a **new** connection to the host first, because your existing session survives even if new ones are blocked. Without confirmation, or if the script fails or is killed, the previous GeoGuard rules return. Set `GEOGUARD_CONFIRM_SECONDS` to change the time.

- `--yes` skips confirmation, for automation. Failures still roll back. A script without a terminal requires it.
- The script refuses to run if it would block new SSH connections from your current client. Add your address to the management list, or pass `--allow-lockout`. It cannot detect other kinds of remote access.
- `--remove` deletes all GeoGuard rules and sets for both engines. Run it before switching engines, otherwise both policies apply.

When reading the script from standard input, pass options with `sudo bash -s -- --yes`.

Names reserved for GeoGuard are the chains GEOGUARD and GEOGUARD_SRC, the sets gg4_a, gg4_b, gg6_a and gg6_b, the nftables table inet geoguard, and /run/geoguard paths. iptables commits IPv4 and IPv6 separately, so there is a brief moment between them. nftables replaces both in one transaction at priority -10. Scripts need Bash, coreutils, sed and flock, plus the tools of the chosen engine.

Rules do not survive a reboot, and restarting a firewall service that flushes all rules removes them. To reapply at boot, save the reviewed script as /etc/geoguard/policy.sh, owned and writable only by root, then install and enable [geoguard-policy.service](deploy/geoguard-policy.service). Refreshed country data takes effect only when you generate and apply a new script.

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

Browser checks use Chromium at /usr/bin/chromium or the path in CHROMIUM. They mock both lookup providers. Real smoke requires imported Andorra data. Firewall checks require Linux network namespaces, iproute2, ping, iptables, ipset and nftables. They run between two connected namespaces, take about three minutes, and fail if namespace creation fails. See [release notes](RELEASE.md) for the tested configuration.
