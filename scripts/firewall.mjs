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
connect() { peer timeout 1 bash -c "exec 3<>/dev/tcp/10.9.0.1/$1"; }
answer() { # answer "text" script: run on a terminal, as an administrator would
  (sleep 1; echo "$1"; sleep 4) | GEOGUARD_CONFIRM_SECONDS=2 script -qec "bash $2" /dev/null
}
ssh_from() { SSH_CONNECTION="$1 5000 10.9.0.1 22" bash "$2" --yes \${3-}; }
rediscover() { ip -6 neigh flush dev v0; peer ip -6 neigh flush dev v1; }
apply() { bash "$1.sh" --yes >"$1.log" 2>&1 || { cat "$1.log"; echo "  FAILED: apply $1"; failed=1; }; }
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
        writeFileSync(join(root, `${file}-broken6.sh`), script.replace(/^fe80::\/10$/m, "bad/10"));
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
expect drop "broken script" bash block-broken.sh --yes
expect drop "previous policy kept" from 198.51.100.2 198.51.100.1
expect pass "previous policy kept for listed source" from 10.9.0.2 10.9.0.1
apply v4
expect pass "IPv4-only policy removes IPv6 rules" from 2001:db8:9::2 2001:db8:9::1
apply block
expect drop "replacement applied" from 10.9.0.2 10.9.0.1`,
    );
    await scenario(
      "confirmation and rollback",
      { block, only },
      `expect drop "refuses without a terminal" setsid bash only.sh
expect pass "nothing applied" from 198.51.100.2 198.51.100.1
expect drop "unconfirmed first policy" answer no only.sh
expect pass "first policy rolled back" from 198.51.100.2 198.51.100.1
apply block
answer "" only.sh >/dev/null 2>&1
expect pass "timeout restores unlisted source" from 198.51.100.2 198.51.100.1
expect drop "timeout restores previous policy" from 10.9.0.2 10.9.0.1
(sleep 5) | GEOGUARD_CONFIRM_SECONDS=30 script -qec "bash only.sh" /dev/null >/dev/null 2>&1 &
sleep 2
expect drop "pending policy is active" from 198.51.100.2 198.51.100.1
pkill -9 -o -f "^bash only.sh"
sleep 3
expect pass "killed script is rolled back" from 198.51.100.2 198.51.100.1
expect drop "killed script restores previous policy" from 10.9.0.2 10.9.0.1
answer keep only.sh >/dev/null 2>&1
sleep 3
expect drop "confirmed policy stays" from 198.51.100.2 198.51.100.1
expect drop "no state left behind" compgen -G "/run/geoguard.*/"`,
    );
    await scenario(
      "failure in the second address family",
      { block, both: { countries: ["RFC1918", "LINKLOCAL"], action: "ALLOW_ONLY" } },
      `apply block
expect drop "broken IPv6 list" bash both-broken6.sh --yes
expect pass "IPv4 restored for unlisted source" from 198.51.100.2 198.51.100.1
expect drop "IPv4 restored for listed source" from 10.9.0.2 10.9.0.1`,
    );
    await scenario(
      "management list and lockout check",
      {
        block,
        only,
        managed: { ...only, management: ["198.51.100.2", "2001:db8:9::/64"] },
        web: { ...only, ports: ["tcp/443"] },
      },
      `expect drop "blocked SSH client" ssh_from 10.9.0.2 block.sh
expect drop "unlisted SSH client" ssh_from 198.51.100.2 only.sh
expect drop "unlisted IPv6 SSH client" ssh_from 2001:db8:9::2 only.sh
expect pass "nothing applied" from 198.51.100.2 198.51.100.1
expect pass "unlisted SSH client on another port" ssh_from 198.51.100.2 web.sh
expect pass "listed SSH client" ssh_from 10.9.0.2 only.sh
expect pass "override" ssh_from 198.51.100.2 only.sh --allow-lockout
expect pass "managed SSH client" ssh_from 198.51.100.2 managed.sh
expect pass "managed IPv6 SSH client" ssh_from 2001:db8:9::2 managed.sh
expect pass "managed source" from 198.51.100.2 198.51.100.1
expect pass "managed IPv6 source" from 2001:db8:9::2 2001:db8:9::1`,
    );
    await scenario(
      "ports and removal",
      { ports: { ...block, ports: ["tcp/22", "tcp/8000-8100", "udp/53"] } },
      `${process.execPath} -e 'for (const p of [22, 443, 8050]) require("net").createServer().listen(p)' & listener=$!
sleep 1
expect pass "port 22 before" connect 22
apply ports
expect drop "listed port" connect 22
expect drop "listed range" connect 8050
expect pass "other port" connect 443
expect pass "ping" from 10.9.0.2 10.9.0.1
expect pass "remove" bash ports.sh --remove
expect pass "remove twice" bash ports.sh --remove
expect pass "port 22 after removal" connect 22
expect drop "no chains left" bash -c 'iptables -S | grep GEOGUARD'
expect drop "no table left" nft list table inet geoguard
expect drop "no sets left" bash -c 'ipset list -n | grep gg'
kill $listener`,
    );
    // Unprivileged namespaces cannot raise the netlink buffer, so this limit needs real root.
    if (engine.type === "iptables" && !engine.use_ipset && process.getuid() === 0)
      await scenario(
        "largest direct rule set",
        { block },
        `for i in {0..9999}; do echo "11.0.$((i / 256)).$((i % 256))/32"; done >many
sed -i -e '/^10\\.0\\.0\\.0\\/8$/{r many' -e '}' block.sh
apply block
expect pass "all rules present" test "$(iptables -S GEOGUARD_SRC | grep -c '^-A')" = 10003
apply block`,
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
