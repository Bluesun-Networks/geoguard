import { execFileSync } from "node:child_process";
import { policy } from "../services/policy.js";

// Every invocation starts inside a fresh network namespace, including in CI.
for (const type of ["iptables", "nftables"]) {
  const script = async (action, use_ipset) =>
    (await policy({ countries: ["LOOPBACK"], type, action, use_ipset, use_ipv6: true })).script;
  const allow = await script("ALLOW", false);
  const block = await script("BLOCK", true);
  const apply = (body) => `bash <<'POLICY'
${body}
POLICY`;
  const isolated = `set -euo pipefail
ip link set lo up
ping -c1 127.0.0.1
${apply(allow)}
${apply(block)}
${apply(block)}
if ping -W1 -c1 127.0.0.1 || ping -W1 -c1 ::1; then exit 1; fi
if ${apply(allow.replace("127.0.0.0/8", "invalid-network"))}
then exit 1; fi
if ping -W1 -c1 127.0.0.1; then exit 1; fi
${apply(allow)}
ping -c1 127.0.0.1
ping -c1 ::1
${type === "iptables" ? 'test "$(iptables -S INPUT | grep -c GEOGUARD)" = 1' : ""}`;
  execFileSync(
    "unshare",
    [...(process.getuid() === 0 ? [] : ["-Ur"]), "-n", "bash", "-ec", isolated],
    { stdio: "inherit" },
  );
}
