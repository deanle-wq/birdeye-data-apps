// Calls an API route the way Vercel does, without a network server.
//   call(handler, query)                                  a GET
//   call(handler, {}, { method: "POST", body, headers })  a POST (the page's "Build live" button)
export async function call(handler, query = {}, { method = "GET", body, headers = {} } = {}) {
  const result = { status: 0, headers: {}, body: null };
  const response = {
    setHeader(name, value) {
      result.headers[name.toLowerCase()] = value;
    },
    status(code) {
      result.status = code;
      return response;
    },
    json(body) {
      result.body = body;
      return response;
    },
  };
  await handler({ method, query, body, headers }, response);
  return result;
}

/** Starts a live build with a POST, then polls it with GETs until it is ready (or fails), as the page does. */
export async function untilReady(handler, query, { maxCalls = 40, onProgress } = {}) {
  let r = await call(handler, {}, { method: "POST", body: query });
  for (let i = 0; i < maxCalls && r.status === 202; i++) {
    onProgress?.(r.body.progress);
    r = await call(handler, query);
  }
  return r;
}

export const hasKey = Boolean(process.env.BIRDEYE_API_KEY);
