export enum FirewallType {
  IPTABLES = "iptables",
  NFTABLES = "nftables",
}

export enum RuleAction {
  ALLOW_ONLY = "ALLOW_ONLY",
  BLOCK = "BLOCK",
}

export interface Country {
  name: string;
  code: string;
  continent: string;
}

export interface SpecialRange {
  name: string;
  code: string;
  cidrs: string[];
  ipv6Cidrs?: string[];
  match?: "destination";
}

export interface GeneratorConfig {
  countries: string[];
  firewallType: FirewallType;
  action: RuleAction;
  includeIpSet: boolean;
  includeIpv6: boolean;
  ports: string;
  management: string;
}

export interface RuleOutput {
  dataset: { provider: string; revision: string; retrieved: string } | null;
  warnings: string[];
  script: string;
  ruleset: { region: string; cidrs: string[] }[];
}
