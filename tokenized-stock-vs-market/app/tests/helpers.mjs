// Calls an API route the way Vercel does, without a network server.
export async function call(handler, query = {}, { method = "GET", headers = {} } = {}) {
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
  await handler({ method, query, headers }, response);
  return result;
}

export const hasKey = Boolean(process.env.BIRDEYE_API_KEY);
