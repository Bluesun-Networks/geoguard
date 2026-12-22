import { readFile, readlink } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import ipaddr from "ipaddr.js";
import { COUNTRIES, SPECIAL_RANGES } from "../constants.ts";
import { render } from "./render.js";

const codes = new Set([...COUNTRIES, ...SPECIAL_RANGES].map((r) => r.code));
const fields = new Set([
  "country",
  "countries",
  "type",
  "action",
  "use_ipv6",
  "use_ipset",
  "ports",
  "management",
]);
const MAX_PORTS = 32;
const MAX_MANAGEMENT = 64;
// Rules are matched one by one, and very large batches exceed the netlink message size.
const MAX_DIRECT_RULES = 10000;
const STALE_DAYS = 30;

export class PolicyError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function parsePorts(ports) {
  const invalid = `Ports must be a list of at most ${MAX_PORTS} entries such as tcp/22 or udp/6000-6010.`;
  if (!Array.isArray(ports) || ports.length > MAX_PORTS) throw new PolicyError(invalid);
  return [...new Set(ports)].map((entry) => {
    const match =
      typeof entry === "string" &&
      !entry.includes("\n") &&
      /^(tcp|udp)\/([1-9]\d{0,4})(?:-([1-9]\d{0,4}))?$/.exec(entry);
    if (!match) throw new PolicyError(invalid);
    const from = Number(match[2]);
    const to = Number(match[3] ?? match[2]);
    if (from > to || to > 65535) throw new PolicyError(invalid);
    return { protocol: match[1], from, to };
  });
}

function parseManagement(management) {
  const invalid = `Management must be a list of at most ${MAX_MANAGEMENT} IP addresses or networks without host bits.`;
  if (!Array.isArray(management) || management.length > MAX_MANAGEMENT)
    throw new PolicyError(invalid);
  const networks = management.map((entry) => {
    if (typeof entry !== "string" || !/^[0-9a-f.:/]+$/i.test(entry) || entry.includes("\n"))
      throw new PolicyError(invalid);
    const family = entry.includes(":") ? 6 : 4;
    try {
      const cidr = entry.includes("/") ? entry : `${entry}/${family === 4 ? 32 : 128}`;
      return prefixes(cidr, family, "management")[0];
    } catch {
      throw new PolicyError(invalid);
    }
  });
  return [...new Set(networks)];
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
  const { type = "iptables", use_ipset = true } = body;
  if (["ALLOW", "ACCEPT"].includes(body.action))
    throw new PolicyError(
      "ALLOW was removed. Use ALLOW_ONLY to drop everything except the selected regions, or BLOCK.",
    );
  const action = body.action === undefined || body.action === "DROP" ? "BLOCK" : body.action;
  // An allowlist that ignores IPv6 leaves the host open, so that needs an explicit request.
  const { use_ipv6 = action === "ALLOW_ONLY" } = body;
  if (!["iptables", "nftables"].includes(type))
    throw new PolicyError("Choose iptables or nftables.");
  if (!["BLOCK", "ALLOW_ONLY"].includes(action)) throw new PolicyError("Unknown action.");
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
    action,
    use_ipv6,
    use_ipset,
    ports: parsePorts(body.ports ?? []),
    management: parseManagement(body.management ?? []),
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
  let coverage = {};
  const warnings = [];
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
        const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
        const { provider, revision, retrieved } = manifest;
        coverage = manifest.coverage ?? {};
        dataset = { provider, revision, retrieved };
        const days = Math.floor((Date.now() - Date.parse(retrieved)) / 864e5);
        if (days > STALE_DAYS)
          warnings.push(`The country data is ${days} days old. Run ./process.sh to refresh it.`);
      } catch {
        throw new PolicyError("Missing or invalid snapshot manifest.", 422);
      }
    } else dataset = { provider: "Local files", revision: "unknown", retrieved: "unknown" };
  }
  const ruleset = [];
  const families = config.use_ipv6 ? [4, 6] : [4];
  const groups = families.map((family) => ({
    family,
    sources: [],
    destinations: [],
    management: config.management.filter((c) => c.includes(":") === (family === 6)),
  }));
  const uncovered = { 4: [], 6: [] };
  for (const region of config.countries) {
    const special = SPECIAL_RANGES.find((r) => r.code === region);
    const cidrs = [];
    for (const group of groups) {
      const { family } = group;
      let found;
      if (special) found = family === 4 ? special.cidrs : special.ipv6Cidrs || [];
      else {
        const code = region.toLowerCase();
        const covered = coverage[`ipv${family}`];
        if (Array.isArray(covered) && !covered.includes(code)) {
          uncovered[family].push(region);
          continue;
        }
        let data;
        try {
          data = await readFile(join(root, `ipv${family}`, `${code}.cidr`), "utf8");
        } catch {
          throw new PolicyError(
            `Cannot read IPv${family} data for ${region}. Check GEOGUARD_DATA_DIR or run ./process.sh.`,
            422,
          );
        }
        found = prefixes(data, family, region);
      }
      for (const cidr of found) cidrs.push(cidr);
      const target = special?.match === "destination" ? group.destinations : group.sources;
      for (const cidr of found) target.push(cidr);
    }
    if (!cidrs.length)
      throw new PolicyError(`No data for ${region} in the requested address families.`, 422);
    ruleset.push({ region, cidrs, ...(special?.match && { match: special.match }) });
  }
  for (const { family } of groups)
    if (uncovered[family].length)
      warnings.push(
        `No IPv${family} ranges are registered for ${uncovered[family].join(", ")}. Skipped for IPv${family}.`,
      );
  if (config.action === "ALLOW_ONLY") {
    if (!config.use_ipv6)
      warnings.push("IPv6 traffic is not filtered, so this allowlist covers IPv4 only.");
    for (const { family, sources, destinations } of groups)
      if (!sources.length && !destinations.length)
        warnings.push(
          `No IPv${family} ranges are selected. All new inbound IPv${family} is dropped.`,
        );
  }
  for (const group of groups) group.sources = [...new Set(group.sources)];
  if (
    config.type === "iptables" &&
    !config.use_ipset &&
    groups.some((g) => g.sources.length > MAX_DIRECT_RULES)
  )
    throw new PolicyError(
      `This selection needs more than ${MAX_DIRECT_RULES} iptables rules. Enable ipset or use nftables.`,
      422,
    );
  return { dataset, warnings, ruleset, script: render(config, groups, warnings) };
}

const endpoints = new Set(["/v1/data", "/v1/generate", "/v1/preview"]);

async function send(req, res, status, type, text) {
  let body = Buffer.from(text);
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Accept-Encoding");
  if (/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/.test(req.headers["accept-encoding"] ?? "")) {
    body = await promisify(gzip)(body);
    res.setHeader("Content-Encoding", "gzip");
  }
  res.setHeader("Content-Length", body.length);
  res.end(body);
}

export async function api(req, res, next) {
  const [path] = req.url.split("?");
  if (path !== "/v1" && !path.startsWith("/v1/")) return next();
  const json = "application/json";
  try {
    if (!endpoints.has(path)) throw new PolicyError("Unknown API endpoint.", 404);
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
    if (path === "/v1/generate")
      await send(req, res, 200, "text/plain; charset=utf-8", result.script);
    else
      await send(
        req,
        res,
        200,
        json,
        JSON.stringify(path === "/v1/data" ? result.ruleset : result),
      );
  } catch (error) {
    const known = error instanceof PolicyError;
    if (!known) console.error(error);
    const message = known ? error.message : "Policy generation failed.";
    await send(req, res, known ? error.status : 500, json, JSON.stringify({ error: message }));
  }
}
