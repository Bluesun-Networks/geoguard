import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { policy } from "../services/policy.js";

test("imports publish a usable snapshot and keep only the newest ones", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "geoguard import "));
  t.after(() => rm(root, { recursive: true }));
  const source = join(root, "source");
  const dest = join(root, "data dir");
  await mkdir(join(source, "country", "ad"), { recursive: true });
  for (const [family, cidr] of [
    [4, "192.0.2.0/24"],
    [6, "2001:db8::/32"],
  ])
    await writeFile(join(source, "country", "ad", `ipv${family}-aggregated.txt`), `${cidr}\n`);
  const git = (...args) => execFileSync("git", ["-C", source, ...args], { stdio: "ignore" });
  git("init");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", "data");
  const published = [];
  for (let i = 0; i < 4; i++) {
    execFileSync("./process.sh", {
      env: {
        ...process.env,
        GEOGUARD_PROVIDER: `file://${source}`,
        GEOGUARD_DATA_DIR: dest,
        GEOGUARD_KEEP_SNAPSHOTS: "2",
      },
    });
    published.push(await readlink(join(dest, "current")));
  }
  const kept = (await readdir(dest)).filter((name) => name.startsWith("snapshot-"));
  assert.deepEqual(kept.sort(), published.slice(-2).sort());
  const { ruleset } = await policy({ countries: ["AD"], use_ipv6: true }, dest);
  assert.deepEqual(ruleset[0].cidrs, ["192.0.2.0/24", "2001:db8::/32"]);
});
