export enum FirewallType {
  IPTABLES = "iptables",
  NFTABLES = "nftables",
}

export enum RuleAction {
  ALLOW = "ACCEPT",
  BLOCK = "DROP",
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
}

export interface GeneratorConfig {
  countries: string[];
  firewallType: FirewallType;
  action: RuleAction;
  includeIpSet: boolean;
  includeIpv6: boolean;
}

export interface RuleOutput {
  dataset: { provider: string; revision: string; retrieved: string } | null;
  script: string;
  ruleset: { region: string; cidrs: string[] }[];
}
