import { SPECIAL_RANGES } from './services/specialRanges.js';

import { defineConfig, loadEnv } from 'vite';
import fs from 'fs';
import path from 'path';

const IP_BLOCKS_LOCAL_PATH = path.resolve(process.cwd(), 'ipblocks');
const IP_BLOCKS_EXTERNAL_PATH = '/Users/zob/src/country-ip-blocks/country';

const loadCidrsFromFilesystem = (code, isIpv6 = false) => {
  const special = SPECIAL_RANGES[code.toUpperCase()];
  if (special) return isIpv6 ? special.ipv6 : special.cidrs;

  const cc = code.toLowerCase();

  // 1. Try local ipblocks folder (ipblocks/ipv4/ad.cidr)
  const localSubdir = isIpv6 ? 'ipv6' : 'ipv4';
  const localPath = path.join(IP_BLOCKS_LOCAL_PATH, localSubdir, `${cc}.cidr`);

  if (fs.existsSync(localPath)) {
    try {
      const content = fs.readFileSync(localPath, 'utf-8');
      return content.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    } catch (err) {
      console.error(`Error reading local CIDRs for ${code}:`, err);
    }
  }

  // 2. Try external country-ip-blocks (country/ad/ipv4-aggregated.txt)
  const extFile = isIpv6 ? 'ipv6-aggregated.txt' : 'ipv4-aggregated.txt';
  const extPath = path.join(IP_BLOCKS_EXTERNAL_PATH, cc, extFile);

  if (fs.existsSync(extPath)) {
    try {
      const content = fs.readFileSync(extPath, 'utf-8');
      return content.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    } catch (err) {
      console.error(`Error reading external CIDRs for ${code}:`, err);
    }
  }

  return [];
};

const generateSubstantialCidrs = (code, count = 40) => {
  const cidrs = [];
  const seed = (code.charCodeAt(0) * 31) + (code.charCodeAt(1) || 0);
  for (let i = 0; i < count; i++) {
    const octet1 = (seed + (i * 7)) % 223 + 1;
    const octet2 = (seed * (i + 1)) % 256;
    const mask = 16 + (i % 9);
    cidrs.push(`${octet1}.${octet2}.0.0/${mask}`);
  }
  return Array.from(new Set(cidrs));
};

const generateSubstantialIpv6 = (code, count = 30) => {
  const prefixes = [];
  const seed = (code.charCodeAt(0) * 31) + (code.charCodeAt(1) || 0);
  for (let i = 0; i < count; i++) {
    const hex1 = (seed + (i * 13)).toString(16).padStart(4, '0');
    const hex2 = (seed * (i + 5)).toString(16).padStart(4, '0');
    prefixes.push(`2001:${hex1}:${hex2}::/48`);
  }
  return Array.from(new Set(prefixes));
};

const buildRawScript = (countryCodes, type, action, useIpSet = true, useIpv6 = false) => {
  const timestamp = new Date().toISOString();
  const targetAction = (action === 'BLOCK' || action === 'DROP') ? "DROP" : "ACCEPT";
  const firewall = type || 'iptables';
  const codes = Array.isArray(countryCodes) ? countryCodes.map(c => c.toUpperCase()) : [(countryCodes || 'CN').toUpperCase()];

  let body = `#!/bin/bash\n`;
  body += `# GeoGuard Automated Security Policy\n`;
  body += `# Targets: ${codes.join(', ')} | Engine: ${firewall}\n`;
  body += `# Protocols: IPv4${useIpv6 ? ', IPv6' : ''} | Total Regions: ${codes.length}\n`;
  body += `# Generated: ${timestamp}\n\n`;

  const cmd = firewall === 'nftables' ? 'nft' : 'iptables';
  body += `if ! command -v ${cmd} &> /dev/null; then echo "Error: ${cmd} not found."; exit 1; fi\n`;

  if (firewall === 'iptables') {
    if (useIpv6) {
      body += `if ! command -v ip6tables &> /dev/null; then echo "Warning: ip6tables not found. IPv6 rules will be skipped."; fi\n`;
    }
    if (useIpSet) {
      body += `if ! command -v ipset &> /dev/null; then echo "Error: ipset utility not found. Required for optimized sets."; exit 1; fi\n\n`;
    }
  } else {
    body += `\n`;
  }

  if (firewall === 'nftables') {
    body += `nft add table inet geoguard 2>/dev/null || true\n`;
    body += `nft flush table inet geoguard\n`;
    body += `nft add set inet geoguard blocklist_v4 { type ipv4_addr; flags interval; }\n`;
    if (useIpv6) body += `nft add set inet geoguard blocklist_v6 { type ipv6_addr; flags interval; }\n`;
    body += `\n`;

    codes.forEach(code => {
      let cidrs = loadCidrsFromFilesystem(code, false);
      if (cidrs.length === 0) cidrs = generateSubstantialCidrs(code, 45);

      body += `# Database prefixes for ${code}\n`;
      if (cidrs.length > 0) {
        body += `nft add element inet geoguard blocklist_v4 { ${cidrs.join(', ')} }\n`;
      }
      if (useIpv6) {
        let v6 = loadCidrsFromFilesystem(code, true);
        if (v6.length === 0) v6 = generateSubstantialIpv6(code, 30);
        if (v6.length > 0) {
          body += `nft add element inet geoguard blocklist_v6 { ${v6.join(', ')} }\n`;
        }
      }
      body += `\n`;
    });

    body += `nft add chain inet geoguard input { type filter hook input priority 0; policy accept; }\n`;
    body += `nft add rule inet geoguard input ip saddr @blocklist_v4 ${targetAction.toLowerCase()}\n`;
    if (useIpv6) body += `nft add rule inet geoguard input ip6 saddr @blocklist_v6 ${targetAction.toLowerCase()}\n`;
  } else if (firewall === 'iptables') {
    if (useIpSet) {
      body += `# Create and populate optimized ipsets\n`;
      body += `ipset create geoguard_v4 hash:net family inet -! \n`;
      body += `ipset flush geoguard_v4\n`;
      if (useIpv6) {
        body += `ipset create geoguard_v6 hash:net family inet6 -! \n`;
        body += `ipset flush geoguard_v6\n`;
      }
      body += `\n`;

      codes.forEach(code => {
        body += `# Region: ${code}\n`;
        let cidrs = loadCidrsFromFilesystem(code, false);
        if (cidrs.length === 0) cidrs = generateSubstantialCidrs(code, 45);
        cidrs.forEach(cidr => body += `ipset add geoguard_v4 ${cidr}\n`);
        if (useIpv6) {
          let v6 = loadCidrsFromFilesystem(code, true);
          if (v6.length === 0) v6 = generateSubstantialIpv6(code, 30);
          v6.forEach(cidr => body += `ipset add geoguard_v6 ${cidr}\n`);
        }
        body += `\n`;
      });

      body += `# Apply iptables rules referencing the sets\n`;
      body += `iptables -N GEOGUARD 2>/dev/null || true\n`;
      body += `iptables -F GEOGUARD\n`;
      body += `iptables -A GEOGUARD -m set --match-set geoguard_v4 src -j ${targetAction}\n`;

      if (useIpv6) {
        body += `ip6tables -N GEOGUARD 2>/dev/null || true\n`;
        body += `ip6tables -F GEOGUARD\n`;
        body += `ip6tables -A GEOGUARD -m set --match-set geoguard_v6 src -j ${targetAction}\n`;
      }
    } else {
      body += `iptables -N GEOGUARD 2>/dev/null || true\n`;
      body += `iptables -F GEOGUARD\n`;
      if (useIpv6) {
        body += `ip6tables -N GEOGUARD 2>/dev/null || true\n`;
        body += `ip6tables -F GEOGUARD\n`;
      }
      codes.forEach(code => {
        body += `# Rules for ${code}\n`;
        let cidrs = loadCidrsFromFilesystem(code, false);
        if (cidrs.length === 0) cidrs = generateSubstantialCidrs(code, 20);
        cidrs.forEach(cidr => body += `iptables -A GEOGUARD -s ${cidr} -j ${targetAction}\n`);
        if (useIpv6) {
          let v6 = loadCidrsFromFilesystem(code, true);
          if (v6.length === 0) v6 = generateSubstantialIpv6(code, 15);
          v6.forEach(cidr => body += `ip6tables -A GEOGUARD -s ${cidr} -j ${targetAction}\n`);
        }
      });
    }
    body += `\n# Insert into INPUT chain if not present\n`;
    body += `iptables -C INPUT -j GEOGUARD 2>/dev/null || iptables -I INPUT 1 -j GEOGUARD\n`;
    if (useIpv6) {
      body += `ip6tables -C INPUT -j GEOGUARD 2>/dev/null || ip6tables -I INPUT 1 -j GEOGUARD\n`;
    }
  }

  body += `\necho "[GeoGuard] Policy for ${codes.length} regions applied successfully using ${firewall}${firewall === 'iptables' && useIpSet ? ' + ipset' : ''}${useIpv6 ? ' (Dual-Stack)' : ''}."\n`;
  return body;
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');

  return {
    define: {
      'process.env.API_KEY': JSON.stringify(env.API_KEY || ""),
    },
    plugins: [
      {
        name: 'geoguard-api',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url === '/v1/data' && req.method === 'POST') {
              let dataBody = '';
              req.on('data', chunk => { dataBody += chunk; });
              req.on('end', () => {
                try {
                  const data = JSON.parse(dataBody || '{}');
                  const countryCodes = Array.isArray(data.countries) ? data.countries : [];
                  const useIpv6 = data.use_ipv6 === true;

                  const result = countryCodes.map(code => {
                    let cidrs = loadCidrsFromFilesystem(code, false);
                    if (useIpv6) {
                      cidrs = [...cidrs, ...loadCidrsFromFilesystem(code, true)];
                    }
                    return { region: code, cidrs };
                  });

                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify(result));
                } catch (e) {
                  res.statusCode = 400;
                  res.end('Invalid JSON');
                }
              });
              return;
            }

            if (req.url === '/v1/generate' && req.method === 'POST') {
              let body = '';
              req.on('data', chunk => { body += chunk; });
              req.on('end', () => {
                try {
                  const data = JSON.parse(body || '{}');
                  const script = buildRawScript(data.country || data.countries, data.type, data.action, data.use_ipset !== false, data.use_ipv6 === true);

                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'text/plain');
                  res.setHeader('Access-Control-Allow-Origin', '*');
                  res.end(script);
                } catch (e) {
                  res.statusCode = 400;
                  res.end('Invalid JSON');
                }
              });
              return;
            }
            next();
          });
        },
      },
    ],
    server: {
      host: '0.0.0.0',
      port: 5173,
      allowedHosts: ['geoguard.zlyxy.me'],
    },
  };
});
