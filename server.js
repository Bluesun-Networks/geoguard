import { api } from "./services/policy.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 3000;
// The API has no authentication, so listening beyond this machine is an explicit choice.
const HOST = process.env.HOST || "127.0.0.1";

// MIME types for static file serving
const MIME_TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  return api(req, res, () => {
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
  });
});

server.listen(PORT, HOST, () => {
  console.log(`GeoGuard Unified Server listening on http://${HOST}:${PORT}`);
});
