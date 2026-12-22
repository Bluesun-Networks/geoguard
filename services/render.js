// GeoGuard only ever drops traffic. Everything it permits returns to the host's own rules.
const list = (name, cidrs) =>
  `${name}() { cat <<'CIDRS'\n${cidrs.map((c) => `${c}\n`).join("")}CIDRS\n}`;

// Neighbor discovery, path MTU and multicast listener messages that IPv6 cannot work without.
const ICMPV6 = [2, 130, 131, 132, 133, 134, 135, 136, 143];

function nft(groups, config) {
  const sets = [];
  const match = [];
  const essential = [];
  for (const { family, sources, destinations } of groups) {
    const ip = family === 4 ? "ip" : "ip6";
    const verdict = config.action === "BLOCK" ? "drop" : "return";
    if (family === 4) essential.push("meta nfproto ipv4 udp sport 67 udp dport 68 return");
    else
      essential.push(
        `icmpv6 type { ${ICMPV6.join(", ")} } return`,
        "ip6 saddr fe80::/10 udp sport 547 udp dport 546 return",
      );
    if (destinations.length) match.push(`${ip} daddr { ${destinations.join(", ")} } ${verdict}`);
    if (sources.length) {
      sets.push(
        `set sources${family} { type ipv${family}_addr; flags interval; auto-merge; elements = { $(sources${family} | paste -sd, -) }; }`,
      );
      match.push(`${ip} saddr @sources${family} ${verdict}`);
    }
    if (config.action === "ALLOW_ONLY") match.push(`meta nfproto ipv${family} drop`);
  }
  return `command -v nft >/dev/null || { echo "Missing nft" >&2; exit 1; }
rules=$(cat <<NFT
add table inet geoguard
delete table inet geoguard
table inet geoguard {
${sets.join("\n")}
chain sources {
${match.join("\n")}
}
chain inbound {
type filter hook input priority -10; policy accept;
iifname "lo" return
ct state established,related return
${essential.join("\n")}
jump sources
}
}
NFT
)
nft -c -f - <<<"$rules"
nft -f - <<<"$rules"
nft list chain inet geoguard inbound >/dev/null`;
}

function restore({ family, sources, destinations }, config) {
  const tool = family === 4 ? "iptables" : "ip6tables";
  const verdict = config.action === "BLOCK" ? "DROP" : "RETURN";
  const sets = config.use_ipset && sources.length;
  // Build an unreferenced set before committing both chains in one restore transaction.
  const setup = sets
    ? `new=gg${family}_a
if [[ "$(${tool} -S)" == *"--match-set $new "* ]]; then new=gg${family}_b; fi
if ipset list -n | grep -Fx "$new" >/dev/null; then ipset destroy "$new"; fi
ipset create "$new" hash:net family ${family === 4 ? "inet" : "inet6"} maxelem ${Math.max(65536, sources.length)}
sources${family} | sed "s/^/add $new /" | ipset restore
`
    : "";
  const rules = [
    "-A GEOGUARD -i lo -j RETURN",
    "-A GEOGUARD -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN",
    ...(family === 4
      ? ["-A GEOGUARD -p udp --sport 67 --dport 68 -j RETURN"]
      : [
          ...ICMPV6.map((type) => `-A GEOGUARD -p icmpv6 --icmpv6-type ${type} -j RETURN`),
          "-A GEOGUARD -s fe80::/10 -p udp --sport 547 --dport 546 -j RETURN",
        ]),
    "-A GEOGUARD -j GEOGUARD_SRC",
    ...destinations.map((c) => `-A GEOGUARD_SRC -d ${c} -j ${verdict}`),
    ...(sets
      ? [`-A GEOGUARD_SRC -m set --match-set $new src -j ${verdict}`]
      : sources.length
        ? [`$(sources${family} | sed 's/.*/-A GEOGUARD_SRC -s & -j ${verdict}/')`]
        : []),
    ...(config.action === "ALLOW_ONLY" ? ["-A GEOGUARD_SRC -j DROP"] : []),
  ];
  return `${setup}remove=''
if ${tool} -C INPUT -j GEOGUARD 2>/dev/null; then remove='-D INPUT -j GEOGUARD'; fi
${tool}-restore -w --noflush <<RULES
*filter
:GEOGUARD - [0:0]
:GEOGUARD_SRC - [0:0]
-F GEOGUARD
-F GEOGUARD_SRC
$remove
${rules.join("\n")}
-I INPUT 1 -j GEOGUARD
COMMIT
RULES
${tool} -C INPUT -j GEOGUARD`;
}

const dropIpv6 = `if command -v ip6tables >/dev/null && ip6tables -C INPUT -j GEOGUARD 2>/dev/null; then
ip6tables-restore -w --noflush <<'RULES'
*filter
-D INPUT -j GEOGUARD
-F GEOGUARD
-F GEOGUARD_SRC
-X GEOGUARD
-X GEOGUARD_SRC
COMMIT
RULES
fi`;

export function render(config, groups, warnings) {
  const commands = ["iptables", "iptables-restore", "sed"];
  if (config.use_ipv6) commands.push("ip6tables", "ip6tables-restore");
  if (config.use_ipset) commands.push("ipset", "grep");
  const body =
    config.type === "nftables"
      ? nft(groups, config)
      : [
          ...commands.map(
            (cmd) => `command -v ${cmd} >/dev/null || { echo "Missing ${cmd}" >&2; exit 1; }`,
          ),
          ...groups.map((group) => restore(group, config)),
          ...(config.use_ipv6 ? [] : [dropIpv6]),
        ].join("\n");
  return `#!/bin/bash
set -euo pipefail
# ${
    config.action === "BLOCK"
      ? "Drop new inbound traffic from the listed networks."
      : "Drop new inbound traffic from everywhere except the listed networks."
  }
# Replies, loopback and essential IPv6 control messages are not filtered.
${warnings.map((w) => `# Warning: ${w}\n`).join("")}${groups.map((g) => list(`sources${g.family}`, g.sources)).join("\n")}
apply_geoguard() {
(( EUID == 0 )) || { echo 'Run as root' >&2; exit 1; }
${body}
echo 'GeoGuard policy applied'
}
apply_geoguard
`;
}
