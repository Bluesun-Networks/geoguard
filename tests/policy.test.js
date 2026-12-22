import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { parseRequest, policy, prefixes } from "../services/policy.js";

const request = { countries: ["US", "LOOPBACK"] };
test("reject ambiguous, unsafe or unsupported requests", () => {
  for (const body of [
    null,
    {},
    [],
    { countries: [] },
    { countries: "US" },
    { countries: Array(500).fill("US") },
    ...["US\n", "$(id)", "../US", "XX", 42].map((c) => ({ countries: [c] })),
    ...["ebpf", "ebtables", "ipfw", "unknown"].map((type) => ({ ...request, type })),
    { ...request, country: null },
    { ...request, action: "drop;id" },
    { ...request, use_ipv6: 1 },
    { ...request, use_ipset: "false" },
    { ...request, extra: true },
  ])
    assert.throws(() => parseRequest(body));
  assert.deepEqual(parseRequest({ country: ["us", "US"] }).countries, ["US"]);
});
test("validate networks, deduplicate, reject host bits and untrusted lines", () => {
  assert.deepEqual(prefixes("# hi\n2001:0DB8::/32\n2001:db8::/32", 6, "US"), ["2001:db8::/32"]);
  for (const line of [
    "",
    "# empty",
    "::/64",
    "127.0.0.1/8",
    "10.0.0.0/33",
    "0.0.0.0/0",
    "10.0.0.0/8;id",
    "10.0.0.0/8\nEOF",
  ])
    assert.throws(() => prefixes(line, 4, "US"));
});
test("no partial results", async () => {
  await assert.rejects(policy({ countries: ["LOOPBACK", "DE"] }, "tests/fixtures"), /IPv4/);
  await assert.rejects(policy({ countries: ["GB"], use_ipv6: true }, "tests/fixtures"), /IPv6/);
});
for (const use_ipv6 of [true, false])
  for (const use_ipset of [true, false])
    for (const type of ["iptables", "nftables"]) {
      test(JSON.stringify({ type, use_ipv6, use_ipset }), async () => {
        const { script, ruleset } = await policy(
          { ...request, type, use_ipv6, use_ipset },
          "tests/fixtures",
        );
        const expected = [
          "192.0.2.0/24",
          "127.0.0.0/8",
          ...(use_ipv6 ? ["2001:db8::/32", "::1/128"] : []),
        ];
        assert.deepEqual(ruleset.flatMap((r) => r.cidrs).sort(), expected.sort());
        assert.deepEqual(script.match(/[0-9a-f.:]+\/\d+/g).sort(), expected);
        assert.equal(script.includes("ipset restore"), type === "iptables" && use_ipset);
        assert.equal(spawnSync("bash", ["-n"], { input: script }).status, 0);
      });
    }
