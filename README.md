<div align="center">
# Screenshot
<img width="1200" height="475" alt="ScreenShot1" src="https://github.com/jonzobrist/geoguard/blob/d6ac47af7c86692b8be1bffcb01d6aaf2d0f488c/images/geoguard-firewall-generator.png" />
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>


Much thanks to ipverse on Github for the country-ip-blocks - https://github.com/ipverse/country-ip-blocks.git
# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/drive/1ch5lH_iD6POWnck3-NYhmlSZYJgeuOqF

## Run Locally

**Prerequisites:** Bun 1.4.4 and Node.js 24.22.2 (Node 24 supported).
Versions are pinned in `.bun-version` and `.node-version`.
Bun manages dependencies and runs tasks; Node runs the production server.

1. Install dependencies: `bun install --frozen-lockfile`.
2. Start development: `bun run dev`.
3. Check types: `bun run typecheck`.
4. Build production assets: `bun run build`.
5. Start production: `bun run start` (port 3000; override with `PORT`).

Run `bun run smoke` after building to check production startup, the UI,
and both API endpoints. `bun run smoke:dev` checks the development server.
These checks use built-in loopback ranges and never apply firewall rules.
CI runs frozen installation, typechecking, build, and both smoke checks.

No dependency lifecycle scripts need approval for this baseline. Bun blocks
`@google/genai`'s no-op preinstall and `protobufjs`'s compatibility-warning
postinstall; both were reviewed and remain untrusted.

Country-data import and policy correctness are still being repaired in
[PLAN.md](PLAN.md). The current data script and hardcoded paths require
further work; do not treat generated policies as deployment-ready until
the release checks in that plan pass.


<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>
