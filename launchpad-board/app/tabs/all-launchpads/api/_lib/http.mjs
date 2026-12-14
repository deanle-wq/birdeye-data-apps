// Response helpers shared by the routes. Errors become a JSON `{ error }` with a readable message.

export function send(response, status, body, cache = "no-store") {
  response.setHeader("Cache-Control", cache);
  return response.status(status).json(body);
}

export function fail(response, error) {
  const status = Number(error?.status) || 500;
  const message = status === 500 ? "Something went wrong on the server." : error.message;
  return send(response, status, { error: message });
}

export function onlyGet(request, response) {
  if (request.method && request.method !== "GET") {
    response.setHeader("Allow", "GET");
    send(response, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}

/** GET reads; POST (from a button on the page) is the only way to start a large job. */
export function onlyGetOrPost(request, response) {
  if (request.method && request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    send(response, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}

/** A POST's JSON body as a flat object of short strings (Vercel and the local servers parse JSON bodies). */
export function bodyOf(request) {
  let body = request.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined || v === null || typeof v === "object") continue;
    out[k] = String(v).slice(0, 8000); // room for 100 addresses
  }
  return out;
}
