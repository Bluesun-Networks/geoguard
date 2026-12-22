import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const development = process.argv.includes("--dev");
const port = development ? 43187 : 43188;
const real = process.argv.includes("--real");
const child = spawn(
  process.execPath,
  development
    ? [
        "node_modules/vite/bin/vite.js",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--strictPort",
      ]
    : ["server.js"],
  {
    env: {
      ...process.env,
      GEOGUARD_DATA_DIR: real ? process.env.GEOGUARD_DATA_DIR || "ipblocks" : "tests/fixtures",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let output = "";
child.stdout.on("data", (chunk) => {
  output += chunk;
});
child.stderr.on("data", (chunk) => {
  output += chunk;
});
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
    } catch {
      await setTimeout(100);
    }
  }
  assert.ok(ready, `Server did not become ready: ${output}`);
  const post = (endpoint) =>
    fetch(`${base}/v1/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        countries: ["LOOPBACK"],
        type: "iptables",
        action: "BLOCK",
        use_ipv6: true,
      }),
      signal: AbortSignal.timeout(5000),
    });
  const data = await post("data");
  assert.equal(data.status, 200);
  assert.deepEqual(await data.json(), [{ region: "LOOPBACK", cidrs: ["127.0.0.0/8", "::1/128"] }]);
  const generated = await post("generate");
  assert.equal(generated.status, 200);
  const script = await generated.text();
  assert.match(script, /^#!\/bin\/bash/);
  assert.match(script, /127\.0\.0\.0\/8/);
  const send = (endpoint, body) => fetch(`${base}/v1/${endpoint}`, { method: "POST", body });
  for (const endpoint of ["data", "generate", "preview"]) {
    for (const [body, status] of [
      ["{", 400],
      ["x".repeat(17000), 413],
      ['{"countries":["US"],"type":"ebpf"}', 400],
      ['{"countries":["US;id"]}', 400],
    ]) {
      const response = await send(endpoint, body);
      assert.equal(response.status, status);
      assert.ok((await response.json()).error);
    }
    if (!real)
      assert.equal((await send(endpoint, '{"countries":["GB"],"use_ipv6":true}')).status, 422);
  }
  for (const type of ["iptables", "nftables"])
    for (const use_ipset of [true, false])
      for (const use_ipv6 of [true, false]) {
        const body = JSON.stringify({ countries: [real ? "AD" : "US"], type, use_ipset, use_ipv6 });
        const preview = await (await send("preview", body)).json();
        assert.equal(preview.script, await (await send("generate", body)).text());
        assert.deepEqual(preview.ruleset, await (await send("data", body)).json());
        if (real) {
          assert.ok(preview.dataset.revision.match(/^[a-f0-9]{40}$/));
          assert.ok(preview.ruleset[0].cidrs.length);
        } else
          assert.deepEqual(
            preview.ruleset[0].cidrs,
            use_ipv6 ? ["192.0.2.0/24", "2001:db8::/32"] : ["192.0.2.0/24"],
          );
      }
  const query = await fetch(`${base}/v1/generate?x=1`, {
    method: "POST",
    body: '{"countries":["LOOPBACK"]}',
  });
  assert.match(await query.text(), /^#!\/bin\/bash/);
  for (const path of ["/v1/unknown", "/v1", "/v1/generate/"]) {
    const missing = await fetch(base + path, { method: "POST", body: "{}" });
    assert.equal(missing.status, 404, path);
    assert.ok((await missing.json()).error);
  }
  const plain = await fetch(`${base}/v1/generate`, {
    method: "POST",
    headers: { "Accept-Encoding": "identity" },
    body: '{"countries":["LOOPBACK"]}',
  });
  assert.equal(plain.headers.get("content-encoding"), null);
  const zipped = await fetch(`${base}/v1/generate`, {
    method: "POST",
    headers: { "Accept-Encoding": "gzip" },
    body: '{"countries":["LOOPBACK"]}',
  });
  assert.equal(zipped.headers.get("content-encoding"), "gzip");
  assert.equal(await zipped.text(), await plain.text());
  if (!development) {
    assert.match(output, /127\.0\.0\.1/);
    assert.equal((await fetch(base)).headers.get("x-content-type-options"), "nosniff");
  }
  if (process.argv.includes("--browser")) await (await import("./browser.mjs")).browserSmoke(base);
  console.log(
    `${development ? "Development" : "Production"} smoke passed (UI and all API endpoints).`,
  );
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (child.exitCode !== null) resolve();
    else child.once("exit", resolve);
  });
}
