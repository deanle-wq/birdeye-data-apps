// Calls an API route the way Vercel does, without a network server.
//   call(handler, query)                                  a GET
//   call(handler, {}, { method: "POST", body, headers })  a POST (the page's button)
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
