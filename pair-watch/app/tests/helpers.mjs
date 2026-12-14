// Calls an API route the way Vercel does, without a network server.
// options: method (default GET), body (parsed JSON, as Vercel gives it), headers (x-forwarded-for makes the
// guard count the request as a visitor's; without it the request is a local run and not limited).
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

export const hasKey = Boolean(process.env.BIRDEYE_API_KEY);

// Live calls share one key with everything else that uses it: on a 429 the page waits and tries again,
// and so do the tests (at most 3 more times), so a busy key does not fail a smoke test.
export async function callLive(handler, query = {}, options = {}) {
  let result = await call(handler, query, options);
  for (let i = 0; i < 3 && result.status === 429; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    result = await call(handler, query, options);
  }
  return result;
}
