# GeoGuard core requirements

- Resolve validated IPv4 and IPv6 addresses over HTTPS through ipapi.co with IPQuery as a fallback. Report lookup errors, timeouts and throttling.
- Generate deterministic inbound iptables and nftables Bash scripts from validated local prefixes. Explain the selected action in the UI. No AI service or key is required.
- Use one policy implementation for development and production. Match the Script tab byte for byte with POST /v1/generate for an identical request and snapshot. Support Bash stdin and file downloads.
- Preview both prefixes and script from a single snapshot. Reject invalid requests and unavailable country data without substitution.
- Only drop traffic, never accept it past the host's own rules, with the same behavior on both engines. Always pass replies, loopback and essential ICMPv6.
- Roll back unconfirmed or failed changes and refuse to lock out the current SSH client.
- Provide diagnostics for IP lookup, known loopback membership and CLI parity. Test actual firewall behavior only in isolated network namespaces.

See [README.md](README.md) for the API, prerequisites and operations.
