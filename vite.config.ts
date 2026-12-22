import { defineConfig } from "vite";
import { api } from "./services/policy.js";
export default defineConfig({
  plugins: [
    {
      name: "geoguard",
      configureServer(server) {
        server.middlewares.use(api);
      },
    },
  ],
  server: { host: "127.0.0.1", port: 5173 },
});
