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

export function only(method, request, response) {
  if (request.method && request.method !== method) {
    response.setHeader("Allow", method);
    send(response, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}

export const onlyGet = (request, response) => only("GET", request, response);
export const onlyPost = (request, response) => only("POST", request, response);

// Vercel parses a JSON body into an object (and throws on bad JSON when it is
// read); a raw string is parsed here.
export function jsonBody(request) {
  try {
    const body = request.body;
    if (body && typeof body === "object") return body;
    return JSON.parse(body || "{}");
  } catch {
    const error = new Error("The request body is not valid JSON.");
    error.status = 400;
    throw error;
  }
}

// Holder pages and token metadata are cached at the edge for ten minutes, the
// same window the source tool kept a finished scan.
export const CACHE_10_MIN = "public, s-maxage=600, stale-while-revalidate=60";
