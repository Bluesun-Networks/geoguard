import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prefixes } from "../services/policy.js";

const [source, dest, provider, revision] = process.argv.slice(2);
const coverage = {};
for (const family of [4, 6]) {
  const dir = join(dest, `ipv${family}`);
  await mkdir(dir, { recursive: true });
  const codes = [];
  for (const region of (await readdir(source)).sort()) {
    if (!/^[a-z]{2}$/.test(region)) continue;
    const file = join(source, region, `ipv${family}-aggregated.txt`);
    let text;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (!text.split("\n").some((line) => line.trim() && !line.trim().startsWith("#"))) continue;
    const data = prefixes(text, family, region);
    await writeFile(join(dir, `${region}.cidr`), `${data.join("\n")}\n`);
    codes.push(region);
  }
  if (!codes.length) throw new Error(`No IPv${family} country files`);
  coverage[`ipv${family}`] = codes;
}
await writeFile(
  join(dest, "manifest.json"),
  JSON.stringify({ provider, revision, retrieved: new Date().toISOString(), coverage }, null, 2),
);
