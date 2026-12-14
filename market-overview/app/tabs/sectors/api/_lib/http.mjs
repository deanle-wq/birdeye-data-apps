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

/** Only the listed methods; otherwise 405. */
export function allow(request, response, methods = ["GET", "HEAD"]) {
  if (request.method && !methods.includes(request.method)) {
    response.setHeader("Allow", methods.join(", "));
    send(response, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}
