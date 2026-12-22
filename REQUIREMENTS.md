# GeoGuard core requirements

- Resolve validated IPv4 and IPv6 addresses through ipapi.co over HTTPS. Report lookup errors, timeouts and throttling.
- Generate deterministic inbound iptables and nftables Bash scripts from validated local prefixes. Explain the selected action in the UI. No AI service or key is required.
- Use one policy implementation for development and production. Match the Script tab byte for byte with POST /v1/generate for an identical request and snapshot. Support Bash stdin and file downloads.
- Preview both prefixes and script from a single snapshot. Reject invalid requests and unavailable country data without substitution.
- Provide diagnostics for IP lookup, known loopback membership and CLI parity. Test actual firewall behavior only in isolated network namespaces.

See [README.md](README.md) for the API, prerequisites and operations.
