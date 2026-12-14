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

// A finished map (token overview + holder pages) is cached at the edge for ten
// minutes; the reload button asks for a fresh read with ?refresh=1.
export const CACHE_10_MIN = "public, s-maxage=600, stale-while-revalidate=60";
