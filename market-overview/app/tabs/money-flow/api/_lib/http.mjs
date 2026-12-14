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

/** Only the listed methods; otherwise 405. The cards take POST too: the Reload button (see cacheHeader). */
export function allow(request, response, methods = ["GET", "HEAD", "POST"]) {
  if (request.method && !methods.includes(request.method)) {
    response.setHeader("Allow", methods.join(", "));
    send(response, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}

/**
 * Edge cache for live answers: a GET is shared for `seconds` (a link, or `refresh=1` in it, cannot skip the cache).
 * A POST (the Reload button) is a live read that is not cached.
 */
export function cacheHeader(request, seconds = 60) {
  return request.method === "POST" ? "no-store" : `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 2}`;
}
