import { runtime } from "./runtime.js";

// GeoGuard only ever drops traffic. Everything it permits returns to the host's own rules.
const list = (name, cidrs) =>
  `${name}() { cat <<'CIDRS'\n${cidrs.map((c) => `${c}\n`).join("")}CIDRS\n}`;

const portRange =
  (separator) =>
  ({ from, to }) =>
    from === to ? `${from}` : `${from}${separator}${to}`;

// Neighbor discovery, path MTU and multicast listener messages that IPv6 cannot work without.
const ICMPV6 = [2, 130, 131, 132, 133, 134, 135, 136, 143];

function nft(groups, config) {
  const sets = [];
  const match = [];
  const essential = [];
  for (const { family, sources, destinations, management } of groups) {
    const ip = family === 4 ? "ip" : "ip6";
    const verdict = config.action === "BLOCK" ? "drop" : "return";
    if (family === 4) essential.push("meta nfproto ipv4 udp sport 67 udp dport 68 return");
    else
      essential.push(
        `icmpv6 type { ${ICMPV6.join(", ")} } return`,
        "ip6 saddr fe80::/10 udp sport 547 udp dport 546 return",
      );
    for (const cidr of management) essential.push(`${ip} saddr ${cidr} return`);
    if (destinations.length) match.push(`${ip} daddr { ${destinations.join(", ")} } ${verdict}`);
    if (sources.length) {
      sets.push(
        `set sources${family} { type ipv${family}_addr; flags interval; auto-merge; elements = { $(sources${family} | paste -sd, -) }; }`,
      );
      match.push(`${ip} saddr @sources${family} ${verdict}`);
    }
    if (config.action === "ALLOW_ONLY") match.push(`meta nfproto ipv${family} drop`);
  }
  const jumps = ["tcp", "udp"].flatMap((protocol) => {
    const ports = config.ports.filter((p) => p.protocol === protocol).map(portRange("-"));
    return ports.map((range) => `${protocol} dport ${range} jump sources`);
  });
  return `rules=$(cat <<NFT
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
${jumps.length ? jumps.join("\n") : "jump sources"}
}
}
NFT
)
nft -c -f - <<<"$rules"
nft -f - <<<"$rules"
nft list chain inet geoguard inbound >/dev/null`;
}

function restore({ family, sources, destinations, management }, config) {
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
    ...management.map((c) => `-A GEOGUARD -s ${c} -j RETURN`),
    ...(config.ports.length
      ? config.ports.map(
          (p) => `-A GEOGUARD -p ${p.protocol} --dport ${portRange(":")(p)} -j GEOGUARD_SRC`,
        )
      : ["-A GEOGUARD -j GEOGUARD_SRC"]),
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

export function render(config, groups, warnings) {
  const nftables = config.type === "nftables";
  const commands = ["flock", "mktemp", "sed", "tr"];
  if (nftables) commands.push("nft", "paste");
  else {
    commands.push("iptables", "iptables-restore");
    if (config.use_ipv6) commands.push("ip6tables", "ip6tables-restore");
    if (config.use_ipset) commands.push("ipset", "grep");
  }
  const ports = (protocol) =>
    config.ports
      .filter((p) => p.protocol === protocol)
      .map(({ from, to }) => `${from}-${to}`)
      .join(" ");
  const body = nftables
    ? nft(groups, config)
    : [
        ...groups.map((group) => restore(group, config)),
        // An IPv4-only policy replaces the whole previous policy, including its IPv6 rules.
        ...(config.use_ipv6
          ? []
          : ["if command -v ip6tables >/dev/null; then restore_chains ip6tables; fi"]),
      ].join("\n");
  return `#!/bin/bash
set -euo pipefail
# ${
    config.action === "BLOCK"
      ? "Drop new inbound traffic from the listed networks."
      : "Drop new inbound traffic from everywhere except the listed networks."
  }
# Replies, loopback and essential IPv6 control messages are not filtered.
# Usage: bash policy.sh [--yes] [--allow-lockout] | --remove
${warnings.map((w) => `# Warning: ${w}\n`).join("")}
engine=${config.type}
action=${config.action}
families='${groups.map((g) => g.family).join(" ")}'
tcp_ports='${ports("tcp")}'
udp_ports='${ports("udp")}'
commands='${commands.join(" ")}'
${groups
  .flatMap((g) => [
    list(`management${g.family}`, g.management),
    list(`sources${g.family}`, g.sources),
  ])
  .join("\n")}

apply_policy() {
${body}
}
${runtime}`;
}
