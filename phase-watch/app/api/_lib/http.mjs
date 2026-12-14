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

/** GET for reads, POST for a job the page starts from a button or a form. */
export function onlyGetOrPost(request, response) {
  if (request.method && !["GET", "POST"].includes(request.method)) {
    response.setHeader("Allow", "GET, POST");
    send(response, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}
