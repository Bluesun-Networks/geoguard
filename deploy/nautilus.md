# Deploy GeoGuard on Nautilus

Use this runbook to update [geoguard.zlyxy.me](https://geoguard.zlyxy.me).
A push to GitHub runs CI. Deployment is a separate Docker Compose operation.
Last verified on December 22, 2026 with application commit `0672049`.

## Before you start

- Run the [pre-push checks](../PLAN.md#validation-before-a-direct-push-to-main) and push the tested commit to `origin/main`. Record its full SHA with `git rev-parse HEAD`.
- Connect with `ssh -o ForwardAgent=no zob@nautilus` using your normal SSH agent. You need Docker access. Run the following blocks in Bash on Nautilus. Stop on any error.
- The checkout is `~/src/geoguard`. The host maintains its own `.dockerignore`, `deploy/Dockerfile`, `deploy/docker-compose.yml` and ignored `ipblocks/`. Preserve them. A fresh clone lacks these files. Never run `git clean` here. Review unexpected untracked files because Docker copies the build context.
- Caddy proxies to `geoguard:3000` over `caddy_default`. The host also exposes `127.0.0.1:18082` for local checks. The container runs `node server.js` with `HOST=0.0.0.0`. Leave Caddy and the other services running.

## 1. Check the host and select the tested commit

The host's origin may still point at the former repository. Fetch from the canonical URL and compare the SHA before fast-forwarding. If main advanced, verify the new revision separately before proceeding.

```bash
set -euo pipefail
cd ~/src/geoguard
compose() { docker compose -f deploy/docker-compose.yml "$@"; }
git status --short --branch
test "$(git branch --show-current)" = main
git diff --exit-code HEAD
test -f .dockerignore && test -f deploy/Dockerfile || exit 1
test -s ipblocks/ipv4/ad.cidr
test -s ipblocks/ipv6/ad.cidr
compose config --services
compose ps geoguard
docker network inspect caddy_default --format '{{.Name}}'
```

The current Dockerfile expects the legacy IPv4 and IPv6 directories and copies country data into the image. Keep them intact even if a snapshot is present. A data refresh requires a rebuild. The systemd example for /opt/geoguard describes a different installation.

```bash
read -rp 'Tested full commit SHA: ' target
git fetch https://github.com/Bluesun-Networks/geoguard.git refs/heads/main
test "$(git rev-parse FETCH_HEAD)" = "$target"
git merge --ff-only "$target"
test "$(git rev-parse HEAD)" = "$target"
```

If GitHub is unreachable from Nautilus, transfer a Git bundle as in the December deployment. On the workstation, run `git bundle create geoguard.bundle HEAD` from the tested checkout and `scp geoguard.bundle zob@nautilus:~/geoguard.bundle`. Substitute `git fetch ~/geoguard.bundle HEAD` for the fetch above. Keep the SHA checks. Remove both temporary bundles after verification.

## 2. Save the running image and build

Tag the image ID of the running container before Compose replaces the local tag. Save the printed rollback tag somewhere outside this shell. The build leaves the running service in place.

```bash
rollback="geoguard:rollback-$(date -u +%Y%m%dT%H%M%SZ)"
docker tag "$(docker inspect -f '{{.Image}}' geoguard)" "$rollback"
echo "Rollback image is $rollback"
compose build geoguard
```

## 3. Test the candidate without publishing ports

This disposable container checks the UI bundle and both address families for Andorra. It never applies a firewall policy.

```bash
docker run -i --rm --network none --read-only --cap-drop ALL geoguard:local \
  sh -ec 'node server.js </dev/null & sleep 1; node --input-type=module -' <<'JS'
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3000";
const html = await (await fetch(base)).text();
const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
const js = await fetch(base + asset);
assert.ok(js.ok && js.headers.get("content-type").includes("javascript"));
const res = await fetch(base + "/v1/data", {
  method: "POST", headers: {"Content-Type":"application/json"},
  body: JSON.stringify({countries:["AD"], type:"iptables", action:"BLOCK", use_ipv6:true})
});
assert.ok(res.ok);
const [{cidrs}] = await res.json();
assert.ok(cidrs.some(c => c.includes(".")) && cidrs.some(c => c.includes(":")));
console.log("Candidate passed", asset, cidrs.length, "prefixes");
JS
```

## 4. Replace only GeoGuard and verify

Expect a brief interruption while Compose recreates the container. If health or public checks fail, see rollback below.

```bash
compose up -d --no-build --no-deps --wait --wait-timeout 60 geoguard
test "$(docker inspect -f '{{.Image}}' geoguard)" = "$(docker image inspect -f '{{.Id}}' geoguard:local)"
curl -fsS http://127.0.0.1:18082/ | grep -oE '/assets/[^"]+\.js'
curl -fsS https://geoguard.zlyxy.me/ | grep -oE '/assets/[^"]+\.js'
```

Both paths should show the candidate's JS filename. Open the public site in a fresh browser session and submit each address under **Quick Public Geo-IP Lookup**.

- Try `8.8.8.8` and `2001:4860:4860::8888` for Google, then `1.1.1.1` for Cloudflare. Confirm the provider changes. Locations can vary.
- If lookup fails, inspect browser network requests to ipapi.co and api.ipquery.io. Throttling or blocking the first request should trigger the second. Container health alone cannot verify browser requests.
- Generate a dual-stack Andorra preview and inspect the prefixes. Do not execute the script. Record the deployed SHA, image ID and rollback tag.

## Roll back the running service

If only the build or candidate test failed, the original container is still serving. For a failed rollout, reconnect if needed and run this block. Enter the saved tag, including `geoguard:rollback-`. The December deployment retained `geoguard:rollback-698d556` for that rollout only.

```bash
set -euo pipefail
cd ~/src/geoguard
docker logs --tail 60 geoguard
read -rp 'Saved rollback image tag: ' rollback
docker tag "$rollback" geoguard:local
docker compose -f deploy/docker-compose.yml up -d --no-build --no-deps \
  --force-recreate --wait --wait-timeout 60 geoguard
docker inspect -f '{{.State.Health.Status}} {{.Image}}' geoguard
```

Repeat the public checks against the previous version. This restores the prior image and its bundled data. The checkout remains at the newer commit. Resolve the failure before rebuilding.
