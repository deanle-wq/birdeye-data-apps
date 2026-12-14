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

/** GET (a link or a page load: saved or cheap reads) or POST (a button on the page: runs fresh). Anything else: 405. */
export function getOrPost(request, response) {
  const method = request.method || "GET";
  if (method === "GET" || method === "POST") return true;
  response.setHeader("Allow", "GET, POST");
  send(response, 405, { error: "Method not allowed" });
  return false;
}

/**
 * The request's inputs: the query string for a GET; for a POST, a JSON object body sent with
 * Content-Type: application/json (a link or a form on another site cannot send one), so only the page's
 * own buttons start a run.
 */
export function inputsOf(request) {
  if ((request.method || "GET") !== "POST") return request.query || {};
  const type = String(request.headers?.["content-type"] || "");
  const body = request.body;
  if (!/^application\/json\b/i.test(type) || !body || typeof body !== "object" || Array.isArray(body)) {
    throw Object.assign(new Error("Send the inputs as a JSON object (Content-Type: application/json)."), { status: 415 });
  }
  return body;
}
