import { readFile, readlink } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import ipaddr from "ipaddr.js";
import { COUNTRIES, SPECIAL_RANGES } from "../constants.ts";
import { render } from "./render.js";

const codes = new Set([...COUNTRIES, ...SPECIAL_RANGES].map((r) => r.code));
const fields = new Set(["country", "countries", "type", "action", "use_ipv6", "use_ipset"]);
export class PolicyError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function parseRequest(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !fields.has(k)) ||
    ("country" in body && "countries" in body)
  )
    throw new PolicyError("Expected a JSON object with supported policy fields.");
  const { type = "iptables", action = "BLOCK", use_ipv6 = false, use_ipset = true } = body;
  if (!["iptables", "nftables"].includes(type))
    throw new PolicyError("Choose iptables or nftables.");
  if (!["BLOCK", "DROP", "ACCEPT", "ALLOW"].includes(action))
    throw new PolicyError("Unknown action.");
  if (typeof use_ipv6 !== "boolean" || typeof use_ipset !== "boolean")
    throw new PolicyError("Flags must be booleans.");
  const selected =
    typeof body.country === "string"
      ? [body.country]
      : "country" in body
        ? body.country
        : body.countries;
  if (!Array.isArray(selected) || !selected.length || selected.length > codes.size)
    throw new PolicyError("Select one or more regions within the catalog size.");
  const countries = selected.map((c) => {
    if (typeof c !== "string" || !/^[a-z0-9]+$/i.test(c) || !codes.has(c.toUpperCase()))
      throw new PolicyError("Unknown region code.");
    return c.toUpperCase();
  });
  return {
    countries: [...new Set(countries)],
    type,
    action: ["DROP", "BLOCK"].includes(action) ? "DROP" : "ACCEPT",
    use_ipv6,
    use_ipset,
  };
}

export function prefixes(text, family, region) {
  const result = new Set();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [address, mask, ...extra] = line.split("/");
    const invalid = () =>
      new PolicyError(`Invalid IPv${family} CIDR for ${region}. Refresh the dataset.`, 422);
    if (
      extra.length ||
      address.includes("%") ||
      isIP(address) !== family ||
      !/^[1-9]\d{0,2}$/.test(mask) ||
      Number(mask) > (family === 4 ? 32 : 128)
    )
      throw invalid();
    const ip = family === 4 ? ipaddr.IPv4 : ipaddr.IPv6;
    const network = ip.networkAddressFromCIDR(line);
    if (network.toString() !== ip.parse(address).toString()) throw invalid();
    result.add(`${network.toString()}/${mask}`);
  }
  if (!result.size)
    throw new PolicyError(`Empty IPv${family} dataset for ${region}. Refresh the dataset.`, 422);
  return [...result];
}

export async function policy(body, root = process.env.GEOGUARD_DATA_DIR || "ipblocks") {
  const config = parseRequest(body);
  let dataset = null;
  if (config.countries.some((code) => COUNTRIES.some((r) => r.code === code))) {
    let snapshot;
    try {
      snapshot = await readlink(join(root, "current"));
    } catch (error) {
      if (error.code !== "ENOENT") throw new PolicyError("Cannot read dataset pointer.", 422);
    }
    if (snapshot) {
      root = join(root, snapshot);
      try {
        const { provider, revision, retrieved } = JSON.parse(
          await readFile(join(root, "manifest.json"), "utf8"),
        );
        dataset = { provider, revision, retrieved };
      } catch {
        throw new PolicyError("Missing or invalid snapshot manifest.", 422);
      }
    } else dataset = { provider: "Local files", revision: "unknown", retrieved: "unknown" };
  }
  const ruleset = [];
  for (const region of config.countries) {
    const special = SPECIAL_RANGES.find((r) => r.code === region);
    const cidrs = [];
    for (const family of config.use_ipv6 ? [4, 6] : [4]) {
      if (special) {
        cidrs.push(...(family === 4 ? special.cidrs : special.ipv6Cidrs || []));
        continue;
      }
      let data;
      try {
        data = await readFile(join(root, `ipv${family}`, `${region.toLowerCase()}.cidr`), "utf8");
      } catch {
        throw new PolicyError(
          `Cannot read IPv${family} data for ${region}. Check GEOGUARD_DATA_DIR or run ./process.sh.`,
          422,
        );
      }
      cidrs.push(...prefixes(data, family, region));
    }
    ruleset.push({ region, cidrs });
  }
  return {
    dataset,
    ruleset,
    script: render(config, [...new Set(ruleset.flatMap((r) => r.cidrs))]),
  };
}

export async function api(req, res, next) {
  if (!["/v1/data", "/v1/generate", "/v1/preview"].includes(req.url)) return next();
  res.setHeader("Content-Type", "application/json");
  try {
    if (req.method !== "POST") throw new PolicyError("POST required.", 405);
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16384) throw new PolicyError("Request exceeds 16 KiB.", 413);
      chunks.push(chunk);
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      throw new PolicyError("Invalid JSON.");
    }
    const result = await policy(body);
    if (req.url === "/v1/generate") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(result.script);
    } else res.end(JSON.stringify(req.url === "/v1/data" ? result.ruleset : result));
  } catch (error) {
    const known = error instanceof PolicyError;
    res.statusCode = known ? error.status : 500;
    res.end(JSON.stringify({ error: known ? error.message : "Policy generation failed." }));
  }
}
