import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { COUNTRIES } from "../constants.ts";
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
        assert.deepEqual(script.match(/^[0-9a-f.:]+\/\d+$/gm).sort(), expected);
        assert.equal(script.includes("ipset restore"), type === "iptables" && use_ipset);
        assert.equal(spawnSync("bash", ["-n"], { input: script }).status, 0);
      });
    }

test("ALLOW is rejected with its replacements named", () => {
  for (const action of ["ALLOW", "ACCEPT"])
    assert.throws(() => parseRequest({ ...request, action }), /ALLOW_ONLY.*BLOCK/);
});
test("ALLOW_ONLY covers IPv6 unless told otherwise, and then warns", async () => {
  assert.equal(parseRequest({ ...request, action: "ALLOW_ONLY" }).use_ipv6, true);
  assert.equal(parseRequest(request).use_ipv6, false);
  const open = { ...request, action: "ALLOW_ONLY", use_ipv6: false };
  const { warnings, script } = await policy(open, "tests/fixtures");
  assert.match(warnings.join(), /IPv6 traffic is not filtered/);
  assert.match(script, /# Warning: IPv6 traffic is not filtered/);
});
test("catalog has unique codes and includes territories", () => {
  const codes = COUNTRIES.map((c) => c.code);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of ["HK", "MO", "PR", "GG", "GL"]) assert.ok(codes.includes(code), code);
});

async function snapshot(t, files, coverage, retrieved = new Date().toISOString()) {
  const root = await mkdtemp(join(tmpdir(), "geoguard-test-"));
  t.after(() => rm(root, { recursive: true }));
  await mkdir(join(root, "one", "ipv4"), { recursive: true });
  await mkdir(join(root, "one", "ipv6"));
  for (const [file, text] of Object.entries(files)) await writeFile(join(root, "one", file), text);
  await writeFile(
    join(root, "one", "manifest.json"),
    JSON.stringify({ provider: "test", revision: "r", retrieved, coverage }),
  );
  await symlink("one", join(root, "current"));
  return root;
}
const partial = { "ipv4/kp.cidr": "192.0.2.0/24\n", "ipv4/us.cidr": "198.51.100.0/24\n" };
test("a family the provider does not list is skipped with a warning", async (t) => {
  const root = await snapshot(t, partial, { ipv4: ["kp", "us"], ipv6: [] });
  const { ruleset, warnings } = await policy({ countries: ["KP"], use_ipv6: true }, root);
  assert.deepEqual(ruleset, [{ region: "KP", cidrs: ["192.0.2.0/24"] }]);
  assert.match(warnings.join(), /No IPv6 ranges.*KP/);
});
test("a file the manifest promises but is missing stops generation", async (t) => {
  const root = await snapshot(t, partial, { ipv4: ["kp"], ipv6: ["kp"] });
  await assert.rejects(policy({ countries: ["KP"], use_ipv6: true }, root), /Cannot read IPv6/);
});
test("a region without any data in the requested families stops generation", async (t) => {
  const root = await snapshot(t, {}, { ipv4: [], ipv6: ["kp"] });
  await assert.rejects(policy({ countries: ["KP"] }, root), /No data for KP/);
});
