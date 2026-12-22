import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { policy } from "../services/policy.js";

// Two hosts joined by a veth pair, each in its own namespace. The host firewall is never touched.
const topology = `set -uo pipefail
mount -t tmpfs tmpfs /run
ip link set lo up
unshare -n sleep 300 & peer_pid=$!
trap 'kill $peer_pid' EXIT
until [[ "$(readlink /proc/$peer_pid/ns/net)" != "$(readlink /proc/self/ns/net)" ]]; do sleep 0.05; done
peer() { nsenter -t $peer_pid -n "$@"; }
ip link add v0 type veth peer name v1
ip link set v1 netns $peer_pid
sysctl -qw net.ipv4.icmp_echo_ignore_broadcasts=0
ip addr add 10.9.0.1/24 dev v0
ip addr add 198.51.100.1/24 dev v0
ip addr add 2001:db8:9::1/64 dev v0 nodad
ip link set v0 up
peer ip addr add 10.9.0.2/24 dev v1
peer ip addr add 198.51.100.2/24 dev v1
peer ip addr add 2001:db8:9::2/64 dev v1 nodad
peer ip link set v1 up
failed=0
expect() { # expect pass|drop "description" command...
  local want=$1 what=$2 got=drop; shift 2
  "$@" >/dev/null 2>&1 && got=pass
  if [[ $got == "$want" ]]; then echo "  ok: $what"
  else echo "  FAILED: $what (wanted $want, got $got)"; failed=1; fi
}
reach() { ping -W1 -c1 "$@"; }
from() { peer ping -W1 -c1 -I "$1" "$2"; }
rediscover() { ip -6 neigh flush dev v0; peer ip -6 neigh flush dev v1; }
apply() { bash "$1.sh" \${2-} >"$1.log" 2>&1 || { cat "$1.log"; echo "  FAILED: apply $1"; failed=1; }; }
for _ in {1..50}; do from 2001:db8:9::2 2001:db8:9::1 >/dev/null 2>&1 && break; sleep 0.1; done
`;

const root = mkdtempSync(join(tmpdir(), "geoguard-firewall-"));
let failed = false;
try {
  for (const engine of [
    { type: "iptables", use_ipset: true },
    { type: "iptables", use_ipset: false },
    { type: "nftables" },
  ]) {
    const scenario = async (name, policies, steps) => {
      console.log(`${engine.type}${engine.use_ipset ? " + ipset" : ""}: ${name}`);
      for (const [file, request] of Object.entries(policies)) {
        const { script } = await policy({ use_ipv6: true, ...engine, ...request });
        writeFileSync(join(root, `${file}.sh`), script);
        writeFileSync(join(root, `${file}-broken.sh`), script.replace("10.0.0.0/8", "bad/8"));
      }
      try {
        execFileSync(
          "unshare",
          [
            ...(process.getuid() === 0 ? [] : ["-Ur"]),
            "-nm",
            "bash",
            "-c",
            `${topology}${steps}\nexit $failed`,
          ],
          { stdio: "inherit", cwd: root },
        );
      } catch {
        failed = true;
      }
    };
    const block = { countries: ["RFC1918"], action: "BLOCK" };
    const only = { countries: ["RFC1918"], action: "ALLOW_ONLY" };

    await scenario(
      "BLOCK",
      { block },
      `expect pass "listed source before" from 10.9.0.2 10.9.0.1
apply block
apply block
expect drop "listed source" from 10.9.0.2 10.9.0.1
expect pass "unlisted source" from 198.51.100.2 198.51.100.1
expect pass "outbound to listed address" reach 10.9.0.2
expect pass "own address over loopback" reach 10.9.0.1
if [[ ${engine.type} == iptables ]]; then
  expect pass "one INPUT jump" test "$(iptables -S INPUT | grep -c GEOGUARD)" = 1
fi`,
    );
    await scenario(
      "ALLOW_ONLY",
      { only },
      `apply only
expect pass "listed source" from 10.9.0.2 10.9.0.1
expect drop "unlisted source" from 198.51.100.2 198.51.100.1
expect pass "outbound to unlisted address" reach 198.51.100.2
expect pass "loopback" reach 127.0.0.1
expect drop "unlisted IPv6 source" from 2001:db8:9::2 2001:db8:9::1
rediscover
expect pass "outbound IPv6 after neighbor discovery" reach 2001:db8:9::2
if [[ ${engine.type} == iptables ]]; then iptables -A INPUT -s 10.9.0.2 -j DROP
else nft 'add table inet host; add chain inet host input { type filter hook input priority 0; }; add rule inet host input ip saddr 10.9.0.2 drop'; fi
expect drop "listed source still subject to host rules" from 10.9.0.2 10.9.0.1`,
    );
    await scenario(
      "MULTICAST and LINKLOCAL",
      { multicast: { countries: ["MULTICAST", "LINKLOCAL"] } },
      `expect pass "multicast before" from v1 224.0.0.1
apply multicast
expect drop "multicast destination" from v1 224.0.0.1
expect pass "unicast" from 10.9.0.2 10.9.0.1
rediscover
expect pass "IPv6 neighbor discovery" from 2001:db8:9::2 2001:db8:9::1`,
    );
    await scenario(
      "failed and narrower replacements",
      { block, only, v4: { ...only, use_ipv6: false } },
      `apply only
expect drop "broken script" bash block-broken.sh
expect drop "previous policy kept" from 198.51.100.2 198.51.100.1
expect pass "previous policy kept for listed source" from 10.9.0.2 10.9.0.1
apply v4
expect pass "IPv4-only policy removes IPv6 rules" from 2001:db8:9::2 2001:db8:9::1
apply block
expect drop "replacement applied" from 10.9.0.2 10.9.0.1`,
    );
  }
} finally {
  rmSync(root, { recursive: true });
}
if (failed) {
  console.error("Firewall checks failed.");
  process.exit(1);
}
console.log("Firewall checks passed.");
