function nft(groups, action) {
  const lines = ["add table inet geoguard", "delete table inet geoguard", "table inet geoguard {"];
  const rules = [];
  for (const { family, cidrs } of groups) {
    if (!cidrs.length) continue;
    lines.push(
      `set sources${family} { type ipv${family}_addr; flags interval; auto-merge; elements = { ${cidrs.join(", ")} }; }`,
    );
    rules.push(`${family === 4 ? "ip" : "ip6"} saddr @sources${family} ${action.toLowerCase()}`);
  }
  lines.push(
    "chain inbound {",
    "type filter hook input priority -10; policy accept;",
    ...rules,
    "}",
    "}",
  );
  return `command -v nft >/dev/null || { echo "Missing nft" >&2; exit 1; }
apply_nft() {
nft "$@" -f - <<'NFT'
${lines.join("\n")}
NFT
}
apply_nft -c
apply_nft
nft list chain inet geoguard inbound >/dev/null`;
}

function restore({ family, cidrs }, action, sets) {
  const tool = family === 4 ? "iptables" : "ip6tables";
  // Build an unreferenced set before committing the chain in one restore transaction.
  const setup =
    sets && cidrs.length
      ? `
active=$(${tool} -S GEOGUARD 2>/dev/null || true)
new=gg${family}_a
if [[ "$active" == *"--match-set $new "* ]]; then new=gg${family}_b; fi
if ipset list -n | grep -Fx "$new" >/dev/null; then ipset destroy "$new"; fi
ipset create "$new" hash:net family ${family === 4 ? "inet" : "inet6"} maxelem ${Math.max(65536, cidrs.length)}
ipset restore <<SETS
${cidrs.map((c) => `add $new ${c}`).join("\n")}
SETS`
      : "";
  const rules = setup
    ? `-A GEOGUARD -m set --match-set $new src -j ${action}`
    : cidrs.map((c) => `-A GEOGUARD -s ${c} -j ${action}`).join("\n");
  return `${setup}
remove=''
if ${tool} -C INPUT -j GEOGUARD 2>/dev/null; then remove='-D INPUT -j GEOGUARD'; fi
${tool}-restore -w --noflush <<RULES
*filter
:GEOGUARD - [0:0]
-F GEOGUARD
$remove
-I INPUT 1 -j GEOGUARD
${rules}
COMMIT
RULES
${tool} -C INPUT -j GEOGUARD`;
}

export function render(config, cidrs) {
  const groups = [{ family: 4, cidrs: cidrs.filter((c) => !c.includes(":")) }];
  if (config.use_ipv6) groups.push({ family: 6, cidrs: cidrs.filter((c) => c.includes(":")) });
  const commands = ["iptables", "iptables-restore"];
  if (config.use_ipv6) commands.push("ip6tables", "ip6tables-restore");
  if (config.use_ipset) commands.push("ipset", "grep");
  const body =
    config.type === "nftables"
      ? nft(groups, config.action)
      : [
          ...commands.map(
            (cmd) => `command -v ${cmd} >/dev/null || { echo "Missing ${cmd}" >&2; exit 1; }`,
          ),
          ...groups.map((group) => restore(group, config.action, config.use_ipset)),
        ].join("\n");
  return `#!/bin/bash
set -euo pipefail
# ${config.action} matching inbound sources. Unmatched traffic continues.
apply_geoguard() {
(( EUID == 0 )) || { echo 'Run as root' >&2; exit 1; }
${body}
echo 'GeoGuard policy applied'
}
apply_geoguard
`;
}
