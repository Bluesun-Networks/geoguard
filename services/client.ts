import { FirewallType, RuleAction, type GeneratorConfig, type RuleOutput } from "../types.ts";
export const lookupIpLocation = async (ip: string) => {
  if (!ip) throw new Error("IP address is required.");
  const isIpv4 =
    /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip) &&
    ip.split(".").every((octet) => Number(octet) <= 255);
  let isIpv6 = false;
  if (ip.includes(":") && /^[0-9a-fA-F:.]+$/.test(ip)) {
    try {
      // The URL parser validates bracketed IPv6 literals, including embedded IPv4.
      new URL(`http://[${ip}]/`);
      isIpv6 = true;
    } catch {
      // Invalid IPv6 literal.
    }
  }
  if (!isIpv4 && !isIpv6) {
    throw new Error("Enter a single valid IP address with no extra text.");
  }
  let throttled = false;
  let timedOut = false;
  for (const url of [`https://ipapi.co/${ip}/json/`, `https://api.ipquery.io/${ip}`]) {
    const signal = AbortSignal.timeout(4000);
    try {
      const res = await fetch(url, { signal, referrerPolicy: "no-referrer" });
      throttled ||= res.status === 429;
      if (!res.ok) continue;
      const data = await res.json();
      if (data.error || !(data.country_name || data.location?.country)) continue;
      const location = data.location ?? data;
      const field = (value: unknown, fallback = "Unknown") =>
        typeof value === "string" && value.trim() ? value : fallback;
      return {
        city: field(location.city),
        country: field(location.country_name ?? location.country),
        code: field(location.country_code, "??"),
        region: field(location.region ?? location.state),
        isp: field(data.org ?? data.isp?.isp ?? data.isp?.org),
      };
    } catch {
      timedOut ||= signal.aborted;
    }
  }
  if (throttled) throw new Error("IP lookup rate limit reached. Try again later.");
  if (timedOut) throw new Error("IP lookup timed out. Try again later.");
  throw new Error("Could not locate this IP. Check the public address or try again later.");
};

const entries = (text: string) => text.split(/[\s,]+/).filter(Boolean);

export function requestFor(config: GeneratorConfig) {
  const ports = entries(config.ports);
  const management = entries(config.management);
  return {
    countries: config.countries,
    type: config.firewallType,
    action: config.action,
    use_ipset: config.firewallType === FirewallType.IPTABLES && config.includeIpSet,
    use_ipv6: config.includeIpv6,
    ...(ports.length && { ports }),
    ...(management.length && { management }),
  };
}
async function post(endpoint: string, config: GeneratorConfig) {
  const response = await fetch(`/v1/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestFor(config)),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error((await response.json()).error || "Generation failed");
  return response;
}
export async function generateFirewallRules(config: GeneratorConfig): Promise<RuleOutput> {
  return (await post("preview", config)).json();
}

async function check(run: () => Promise<string>) {
  try {
    return { success: true, logs: [await run()] };
  } catch (error) {
    return { success: false, logs: [String(error)] };
  }
}
export async function runSystemDiagnostics() {
  const config = {
    countries: ["LOOPBACK"],
    firewallType: FirewallType.IPTABLES,
    action: RuleAction.BLOCK,
    includeIpSet: false,
    includeIpv6: true,
    ports: "",
    management: "",
  };
  const preview = generateFirewallRules(config);
  const [ipLookup, uiGen, apiParity] = await Promise.all([
    check(async () => (await lookupIpLocation("8.8.8.8")).country),
    check(async () => {
      const { script, ruleset } = await preview;
      if (
        ruleset[0].cidrs.join(",") !== "127.0.0.0/8,::1/128" ||
        !ruleset[0].cidrs.every((c) => script.includes(`\n${c}\n`))
      )
        throw new Error("Unexpected loopback policy");
      return "Both loopback networks verified.";
    }),
    check(async () => {
      if ((await preview).script !== (await (await post("generate", config)).text()))
        throw new Error("Preview differs from CLI");
      return "Loopback scripts match byte for byte.";
    }),
  ]);
  return { ipLookup, uiGen, apiParity };
}
