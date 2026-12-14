// One serverless function for every tab's API. vercel.json rewrites /tabs/<tab>/api/<route> here,
// and the local dev server (dev.mjs) does the same, so one deploy serves the shell and every tab.
// Each tab keeps its own routes in tabs/<tab>/api/<route>.mjs, unchanged.
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../tabs.json", import.meta.url), "utf8"));
const TABS = new Set(config.tabs.map((t) => t.id));
const ROUTE = /^[a-z0-9-]{1,40}$/i;

export default async function handler(request, response) {
  const { tab, route, ...query } = request.query || {};
  if (!TABS.has(tab) || !ROUTE.test(route || "")) {
    return response.status(404).json({ error: "Unknown API route" });
  }
  let mod;
  try {
    mod = await import(new URL(`../tabs/${tab}/api/${route.toLowerCase()}.mjs`, import.meta.url).href);
  } catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND" && String(error.message).includes(`/tabs/${tab}/api/`)) {
      return response.status(404).json({ error: "Unknown API route" });
    }
    throw error;
  }
  request.query = query;
  return mod.default(request, response);
}
