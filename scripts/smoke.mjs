import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';

const development = process.argv.includes('--dev');
const port = development ? 43187 : 43188;
const child = spawn(process.execPath, development
  ? ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort']
  : ['server.js'], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', chunk => { output += chunk; });
child.stderr.on('data', chunk => { output += chunk; });
const base = `http://127.0.0.1:${port}`;
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Server exited: ${output}`);
    try {
      const response = await fetch(base, { signal: AbortSignal.timeout(1000) });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /<html/i);
      ready = true;
      break;
    } catch { await setTimeout(100); }
  }
  assert.ok(ready, `Server did not become ready: ${output}`);
  const post = endpoint => fetch(`${base}/v1/${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ countries: ['LOOPBACK'], type: 'iptables', action: 'BLOCK', use_ipv6: true }),
    signal: AbortSignal.timeout(5000),
  });
  const data = await post('data');
  assert.equal(data.status, 200);
  assert.deepEqual(await data.json(), [{ region: 'LOOPBACK', cidrs: ['127.0.0.0/8', '::1/128'] }]);
  const generated = await post('generate');
  assert.equal(generated.status, 200);
  const script = await generated.text();
  assert.match(script, /^#!\/bin\/bash/);
  assert.match(script, /127\.0\.0\.0\/8/);
  console.log(`${development ? 'Development' : 'Production'} smoke passed (UI and both API endpoints).`);
} finally {
  child.kill('SIGTERM');
  await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
}
