// Local server: serves the static page and runs api/<route>.mjs the way Vercel does.
// Usage: node server.mjs   (BIRDEYE_API_KEY in the environment or in this folder's .env; PORT to change the port)
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
let name = "app";
try { name = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name || name; } catch { /* no package.json */ }

const envFile = join(root, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon",
  ".ttf": "font/ttf", ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".map": "application/json",
};
// Never served, in any letter case (macOS file names are case-insensitive): dotfiles such as .env,
// server code, scripts, tests and dependencies.
const HIDDEN = /(^|\/)(\.[^/]*|api|scripts|tests|docs|lib|node_modules|server\.mjs|dev\.mjs|test-tabs\.mjs|package(-lock)?\.json|vercel\.json|README\.md)(\/|$)/i;

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) throw Object.assign(new Error("Request body too large."), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return undefined;
  try { return JSON.parse(text); } catch { return text; } // Vercel parses JSON bodies the same way
}

function json(response, status, body) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

/** Gives Node's request/response the helpers Vercel functions use (query, body, status, json, send). */
export async function vercelShim(request, response, url) {
  request.query = Object.fromEntries(url.searchParams);
  if (!["GET", "HEAD"].includes(request.method)) request.body = await readBody(request);
  response.status = (code) => { response.statusCode = code; return response; };
  response.json = (body) => { if (!response.getHeader("Content-Type")) response.setHeader("Content-Type", "application/json; charset=utf-8"); response.end(JSON.stringify(body)); return response; };
  response.send = (body) => { response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); return response; };
}

export async function runRoute(file, request, response, url) {
  try {
    await vercelShim(request, response, url);
    const { default: handler } = await import(pathToFileURL(file).href);
    await handler(request, response);
  } catch (error) {
    if (error.status !== 413) console.error(error);
    if (!response.headersSent) json(response, error.status === 413 ? 413 : 500, { error: error.status === 413 ? error.message : "Something went wrong on the server." });
  }
}

const server = createServer(async (request, response) => {
  let url;
  let pathname;
  try {
    url = new URL(request.url || "/", `http://${host}:${port}`);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return json(response, 400, { error: "Bad request" });
  }
  const route = pathname.match(/^\/api\/([a-z0-9-]+)\/?$/i);
  if (route) {
    const file = join(root, "api", `${route[1].toLowerCase()}.mjs`);
    if (!existsSync(file)) return json(response, 404, { error: "Unknown API route" });
    return runRoute(file, request, response, url);
  }
  if (HIDDEN.test(pathname)) { response.writeHead(404); return response.end("Not found"); }
  let file = resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(`${root}${sep}`)) { response.writeHead(404); return response.end("Not found"); }
  try { if (statSync(file).isDirectory()) file = join(file, "index.html"); } catch { /* not found below */ }
  try {
    const body = await readFile(file);
    response.writeHead(200, { "Content-Type": TYPES[extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(body);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
});

server.on("clientError", (_error, socket) => socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"));
server.listen(port, host, () => {
  console.log(`${name} on http://${host}:${port}${process.env.BIRDEYE_API_KEY ? "" : "  (BIRDEYE_API_KEY is not set: API routes will answer 503)"}`);
});
