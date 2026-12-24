// scripts/dev-server.mjs — Minimal local dev server
// Run: node scripts/dev-server.mjs
// Routes /api/* to api/*.js handlers and serves static assets from public/

import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, dirname, extname, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, "..");
const publicDir = resolve(root, "public");
const apiDir = resolve(root, "api");

// Load .env.local
const envFile = resolve(root, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && !process.env[key]) process.env[key] = val;
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

const apiHandlers = new Map();

async function getApiHandler(urlPath) {
  const routeName = urlPath.replace(/^\/api\//, "").replace(/\/+$/, "");
  if (!routeName || !/^[a-z0-9_-]+$/i.test(routeName)) return null;

  if (apiHandlers.has(routeName)) {
    return apiHandlers.get(routeName);
  }

  const handlerPath = resolve(apiDir, `${routeName}.js`);
  if (!handlerPath.startsWith(apiDir + sep) || !existsSync(handlerPath)) {
    return null;
  }

  const mod = await import(pathToFileURL(handlerPath).href);
  apiHandlers.set(routeName, mod.default);
  return mod.default;
}

function resolveStaticTarget(urlPath) {
  if (urlPath === "/voice" || urlPath === "/voice/") {
    return resolve(publicDir, "voice", "index.html");
  }
  const relPath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const candidate = resolve(publicDir, relPath);
  if (candidate.startsWith(publicDir + sep) && existsSync(candidate)) {
    if (statSync(candidate).isFile()) return candidate;
    const indexInDir = resolve(candidate, "index.html");
    if (existsSync(indexInDir) && statSync(indexInDir).isFile()) return indexInDir;
  }
  return resolve(publicDir, "index.html");
}

function parseQueryParams(rawUrl) {
  const searchParams = new URL(rawUrl || "/", "http://localhost").searchParams;
  const query = {};
  for (const [key, value] of searchParams.entries()) {
    query[key] = value;
  }
  return query;
}

const PORT = parseInt(process.env.PORT, 10) || 8080;
const server = createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  // Serve static files from public/ for non-API routes
  if (!urlPath.startsWith("/api/")) {
    const target = resolveStaticTarget(urlPath);
    const ext = extname(target).toLowerCase();
    const headers = { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" };
    if (ext === ".html" || ext === ".js" || ext === ".css") {
      headers["Cache-Control"] = "no-cache";
    }
    res.writeHead(200, headers);
    return res.end(readFileSync(target));
  }

  const handler = await getApiHandler(urlPath);
  if (!handler) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ success: false, error: "API route not found." }));
  }

  const chunks = [];
  req.on("data", chunk => chunks.push(chunk));
  req.on("end", async () => {
    const rawBuffer = Buffer.concat(chunks);
    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    let parsedBody = rawBuffer.length > 0 ? rawBuffer.toString("utf8") : undefined;

    if (parsedBody && contentType.includes("application/json")) {
      try {
        parsedBody = JSON.parse(parsedBody);
      } catch {
        // Leave string body so handler returns 400 Invalid JSON
      }
    }

    const shimReq = {
      method: req.method,
      url: req.url,
      query: parseQueryParams(req.url),
      headers: req.headers,
      body: parsedBody,
    };
    const headers = {};
    const shimRes = {
      statusCode: 200,
      setHeader: (k, v) => { headers[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(data) {
        res.writeHead(this.statusCode, { "Content-Type": "application/json; charset=utf-8", ...headers });
        res.end(JSON.stringify(data));
      },
      end(chunk) {
        res.writeHead(this.statusCode, headers);
        res.end(chunk);
      },
    };
    try {
      await handler(shimReq, shimRes);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ success: false, error: "Internal server error" }));
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n✅ Server running at http://localhost:${PORT}/`);
  console.log(`   Voice UI:     http://localhost:${PORT}/voice`);
  console.log(`   API routes:   GET/POST /api/attendance, POST /api/stt, POST /api/tts`);
  console.log(`   Press Ctrl+C to stop.\n`);
});
