import { api } from "./services/policy.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 3000;

// MIME types for static file serving
const MIME_TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) =>
  api(req, res, () => {
    // Static File Serving
    const urlPath = req.url.split("?")[0];
    let filePath = path.join(__dirname, "dist", urlPath);

    // Simple path traversal protection
    if (!filePath.startsWith(path.join(__dirname, "dist") + path.sep) && urlPath !== "/") {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        // Fallback to index.html for SPA routing if file not found
        filePath = path.join(__dirname, "dist", "index.html");
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";

      fs.readFile(filePath, (error, content) => {
        if (error) {
          res.writeHead(500);
          res.end("Server Error");
        } else {
          res.writeHead(200, { "Content-Type": contentType });
          res.end(content, "utf-8");
        }
      });
    });
  }),
);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`GeoGuard Unified Server listening on port ${PORT}`);
});
