
import React, { useState, useMemo, useEffect } from 'react';
import { FirewallType, RuleAction, GeneratorConfig, RuleOutput } from '../types.ts';
import CountrySelector from './CountrySelector.tsx';
import WorldMap from './WorldMap.tsx';
import { generateFirewallRules, requestFor } from '../services/client.ts';
import { COUNTRIES, SPECIAL_RANGES, CONTINENTS } from '../constants.ts';
import { Terminal, Copy, ShieldCheck, ListFilter, Zap, RotateCcw, Check, Info, Loader2, FileCode, Search, Cpu, Globe, Download } from 'lucide-react';

// Simple cookie helpers
const setCookie = (name: string, value: string, days = 7) => {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
};

const getCookie = (name: string) => {
  return document.cookie.split('; ').reduce((r, v) => {
    const parts = v.split('=');
    return parts[0] === name ? decodeURIComponent(parts[1]) : r;
  }, '');
};

const Generator: React.FC = () => {
  // Initialize state from persistent storage
  const [config, setConfig] = useState<GeneratorConfig>(() => {
    const defaults: GeneratorConfig = {
      firewallType: FirewallType.IPTABLES, action: RuleAction.BLOCK,
      includeIpSet: true, includeIpv6: false, ports: '', management: '', countries: []
    };
    try {
      const saved = JSON.parse(localStorage.getItem('geoguard_config') || '{}');
      const countries = JSON.parse(getCookie('geoguard_countries') || '[]');
      if (!Array.isArray(countries) || !countries.every(code => [...COUNTRIES,...SPECIAL_RANGES].some(r => r.code === code))
        || !Object.values(FirewallType).includes(saved.firewallType)
        || !Object.values(RuleAction).includes(saved.action = saved.action === 'DROP' ? RuleAction.BLOCK : saved.action)
        || typeof saved.includeIpSet !== 'boolean' || typeof saved.includeIpv6 !== 'boolean') return defaults;
      return {...defaults, countries: [...new Set<string>(countries)], firewallType: saved.firewallType,
        action: saved.action, includeIpSet: saved.includeIpSet, includeIpv6: saved.includeIpv6,
        ports: typeof saved.ports === 'string' ? saved.ports : '',
        management: typeof saved.management === 'string' ? saved.management : ''};
    } catch { return defaults; }
  });

  const [loading, setLoading] = useState(false);
  const [preview, setResult] = useState<{config: GeneratorConfig; output: RuleOutput} | null>(null);
  const result = preview?.config === config ? preview.output : null;
  const [activeTab, setActiveTab] = useState<'script' | 'inspect'>('script');
  const [copied, setCopied] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);

  // Persist changes to cookies and localStorage
  useEffect(() => {
    try {
      setCookie('geoguard_countries', JSON.stringify(config.countries));
      localStorage.setItem('geoguard_config', JSON.stringify({...config, countries: undefined}));
    } catch { /* Storage is optional. */ }
  }, [config]);

  const cliCommand = useMemo(() => config.countries.length
    ? `curl -fsS '${window.location.origin}/v1/generate' -H 'Content-Type: application/json' -d '${JSON.stringify(requestFor(config)).replaceAll("'", "'\\''")}'`
    : 'Select at least one region.', [config]);

  const handleGenerate = async () => {
    setResult(null);
    setLoading(true);
    try {
      const output = await generateFirewallRules(config);
      setResult({config, output});
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : "Generation failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    if (confirm("Reset all selections and configuration?")) {
      setConfig({
        countries: [],
        firewallType: FirewallType.IPTABLES,
        action: RuleAction.BLOCK,
        includeIpSet: true,
        includeIpv6: false,
        ports: '',
        management: '',
      });
      setResult(null);
      setCookie('geoguard_countries', '', -1);

    }
  };

  const handleToggleCountry = (code: string) => {
    if (![...COUNTRIES,...SPECIAL_RANGES].some(r => r.code === code)) return;
    setConfig(prev => {
      const isRemoving = prev.countries.includes(code);
      const nextCountries = isRemoving ? prev.countries.filter(c => c !== code) : [...prev.countries, code];
      return { ...prev, countries: nextCountries };
    });
  };

  const selectedContinents = CONTINENTS.filter(name => {
    const members = COUNTRIES.filter(c => c.continent === name);
    return members.length && members.every(c => config.countries.includes(c.code));
  });

  const handleToggleContinent = (continent: string) => {
    setConfig(prev => {
      const continentCountries = COUNTRIES.filter(c => c.continent === continent).map(c => c.code);
      const isDeselecting = selectedContinents.includes(continent);

      let nextCountries;
      if (isDeselecting) {
        nextCountries = prev.countries.filter(c => !continentCountries.includes(c));
      } else {
        nextCountries = Array.from(new Set([...prev.countries, ...continentCountries]));
      }

      return { ...prev, countries: nextCountries };
    });
  };

  const copyText = async (text: string, isCli = false) => {
    try { await navigator.clipboard.writeText(text); } catch { alert("Clipboard unavailable. Select the text to copy it manually."); return; }
    if (isCli) {
      setCopiedCli(true);
      setTimeout(() => setCopiedCli(false), 2000);
    } else {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    if (!result) return;
    const blob = new Blob([result.script], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'geoguard-policy.sh';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-700">
      <WorldMap selectedCountries={config.countries} onToggleCountry={handleToggleCountry} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Configuration Column */}
        <div className="lg:col-span-5 space-y-6 bg-slate-900/50 p-6 rounded-2xl border border-slate-800 self-start shadow-xl">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold flex items-center gap-2 text-white">
              <ListFilter className="text-blue-500" size={20} /> Configuration
            </h2>
            <button onClick={handleReset} title="Clear All" className="p-2 hover:bg-slate-800 text-slate-500 hover:text-white rounded-lg transition-colors">
              <RotateCcw size={16} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Engine</label>
              <select
                value={config.firewallType}
                onChange={(e) => setConfig({ ...config, firewallType: e.target.value as FirewallType })}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none transition-all"
              >
                {Object.values(FirewallType).map(t => <option key={t} value={t}>{t.toUpperCase()}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Action</label>
              <div className="flex bg-slate-800 rounded-lg p-1">
                <button onClick={() => setConfig({ ...config, action: RuleAction.BLOCK })} className={`flex-1 py-1.5 rounded text-[10px] font-bold transition-all ${config.action === RuleAction.BLOCK ? 'bg-red-600 text-white shadow-lg' : 'text-slate-400'}`}>BLOCK</button>
                <button onClick={() => setConfig({ ...config, action: RuleAction.ALLOW_ONLY, includeIpv6: true })} className={`flex-1 py-1.5 rounded text-[10px] font-bold transition-all ${config.action === RuleAction.ALLOW_ONLY ? 'bg-emerald-600 text-white shadow-lg' : 'text-slate-400'}`}>ALLOW ONLY</button>
              </div>
            </div>
          </div>

          {/* Feature Toggles */}
          <div className="space-y-3">
            <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700/50 space-y-4">
              {config.firewallType === FirewallType.IPTABLES && (<div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu size={16} className="text-blue-400" />
                  <span className="text-xs font-bold text-slate-200">Use ipset extension</span>
                </div>
                <button
                  onClick={() => setConfig({ ...config, includeIpSet: !config.includeIpSet })}
                  className={`w-10 h-5 rounded-full transition-all relative ${config.includeIpSet ? 'bg-blue-600' : 'bg-slate-700'}`}
                >
                  <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${config.includeIpSet ? 'left-6' : 'left-1'}`} />
                </button>
              </div>)}
              <p className="text-xs text-slate-300">
                {config.action === RuleAction.ALLOW_ONLY
                  ? 'Drops new inbound traffic from everywhere except the selected regions. Include your own network. '
                  : 'Drops new inbound traffic from the selected regions. '}
                Replies to outbound connections still work, and permitted traffic must still pass your other rules. Published container ports are not covered.
                {!config.includeIpv6 && ' IPv6 traffic is not filtered.'}
              </p>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe size={16} className="text-purple-400" />
                  <span className="text-xs font-bold text-slate-200">Include IPv6 ranges</span>
                </div>
                <button
                  onClick={() => setConfig({ ...config, includeIpv6: !config.includeIpv6 })}
                  className={`w-10 h-5 rounded-full transition-all relative ${config.includeIpv6 ? 'bg-purple-600' : 'bg-slate-700'}`}
                >
                  <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${config.includeIpv6 ? 'left-6' : 'left-1'}`} />
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="ports" className="text-xs font-bold text-slate-300">Ports</label>
              <input id="ports" value={config.ports} placeholder="All traffic, or e.g. tcp/22, tcp/443"
                aria-describedby="ports-help"
                onChange={(e) => setConfig({ ...config, ports: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" />
              <p id="ports-help" className="text-xs text-slate-400">When set, only these ports are filtered.</p>
            </div>
            <div className="space-y-2">
              <label htmlFor="management" className="text-xs font-bold text-slate-300">Always allow</label>
              <input id="management" value={config.management} placeholder="Your admin IPs, e.g. 203.0.113.5"
                aria-describedby="management-help"
                onChange={(e) => setConfig({ ...config, management: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" />
              <p id="management-help" className="text-xs text-slate-400">Addresses GeoGuard never drops. The script refuses to block your current SSH client.</p>
            </div>
          </div>

          <CountrySelector
            selectedCountries={config.countries}
            selectedContinents={selectedContinents}
            onToggleCountry={handleToggleCountry}
            onToggleContinent={handleToggleContinent}
          />

          <button
            onClick={handleGenerate}
            disabled={loading || !config.countries.length}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 text-white font-bold py-4 rounded-xl shadow-lg shadow-blue-900/20 transition-all flex items-center justify-center gap-3 active:scale-95"
          >
            {loading ? <Loader2 className="animate-spin" size={20} /> : <Zap size={20} />}
            {loading ? 'Validating prefixes...' : 'Generate Policy for ' + config.countries.length + (config.countries.length === 1 ? ' region' : ' regions')}
          </button>
        </div>

        {/* Results Column */}
        <div className="lg:col-span-7 space-y-6">
          {/* CLI Reference */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-6 py-4 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="text-blue-500" size={18} />
                <h3 className="text-xs font-bold text-slate-200 uppercase tracking-widest">Dynamic API Command</h3>
              </div>
              <button disabled={!config.countries.length} onClick={() => copyText(cliCommand, true)} className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-[10px] font-bold text-white transition-all">
                {copiedCli ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                {copiedCli ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="p-4 bg-black/50 overflow-x-auto">
              <code className="text-[11px] text-blue-400 font-mono whitespace-nowrap">{cliCommand}</code>
            </div>
          </div>

          {result?.dataset && <p className="text-xs text-slate-300 break-all">
            {result.dataset.provider} · Revision {result.dataset.revision} · Retrieved {result.dataset.retrieved}
          </p>}
          {result && result.warnings.length > 0 && (
            <ul role="alert" className="text-xs text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-xl p-4 space-y-1">
              {result.warnings.map(warning => <li key={warning}>{warning}</li>)}
            </ul>
          )}
          {result ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col h-[600px] animate-in slide-in-from-bottom-4 duration-500">
              <div className="flex bg-slate-800/50 border-b border-slate-800 p-1">
                <button onClick={() => setActiveTab('script')} className={`flex-1 py-3 text-xs font-bold transition-all flex items-center justify-center gap-2 ${activeTab === 'script' ? 'bg-slate-900 text-white shadow-inner' : 'text-slate-400 hover:text-slate-200'}`}>
                  <FileCode size={14} /> Script
                </button>
                <button onClick={() => setActiveTab('inspect')} className={`flex-1 py-3 text-xs font-bold transition-all flex items-center justify-center gap-2 ${activeTab === 'inspect' ? 'bg-slate-900 text-white shadow-inner' : 'text-slate-400 hover:text-slate-200'}`}>
                  <Search size={14} /> Inspect Data
                </button>
              </div>

              <div className="flex-1 overflow-auto bg-[#020617] p-6 custom-scrollbar relative">
                {activeTab === 'script' && (
                  <div className="space-y-4">
                    <div className="absolute top-4 right-4 z-10 flex gap-2">
                      <button
                        onClick={handleDownload}
                        title="Download .sh File"
                        className="p-2 bg-slate-800/80 hover:bg-slate-700 rounded-lg text-white transition-all"
                      >
                        <Download size={16} />
                      </button>
                      <button
                        onClick={() => copyText(result.script)}
                        title="Copy to Clipboard"
                        className="p-2 bg-slate-800/80 hover:bg-slate-700 rounded-lg text-white transition-all"
                      >
                        {copied ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
                      </button>
                    </div>
                    <pre className="text-[12px] font-mono text-emerald-400/90 leading-relaxed whitespace-pre-wrap">{result.script}</pre>
                  </div>
                )}
                {activeTab === 'inspect' && (
                  <div className="space-y-4">
                    {result.ruleset.map((rule, idx) => (
                      <div key={idx} className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white uppercase tracking-wider">{rule.region}</span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">{rule.cidrs.length} prefixes</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {rule.cidrs.map((cidr, cIdx) => (
                            <code key={cIdx} className={`text-[10px] px-1.5 py-0.5 rounded ${cidr.includes(':') ? 'text-purple-400 bg-purple-900/20' : 'text-slate-500 bg-black/30'}`}>{cidr}</code>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center p-12 bg-slate-900/20 rounded-2xl border-2 border-dashed border-slate-800 opacity-50">
              <ShieldCheck size={48} className="text-slate-700 mb-4" />
              <h3 className="text-lg font-bold text-slate-500">Awaiting Selection</h3>
              <p className="text-xs text-slate-600 max-w-xs mt-2 italic leading-relaxed">
                Choose regions from the map or selector to start generating high-performance firewall policies.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Generator;
