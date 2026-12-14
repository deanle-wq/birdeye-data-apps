// Calls an API route the way Vercel does, without a network server.
// headers: request headers (x-scan-ticket, x-forwarded-for for a visitor, content-type).
export async function call(handler, { method = "GET", query = {}, body, headers = {} } = {}) {
  const result = { status: 0, headers: {}, body: null };
  const response = {
    setHeader(name, value) {
      result.headers[name.toLowerCase()] = value;
    },
    status(code) {
      result.status = code;
      return response;
    },
    json(payload) {
      result.body = payload;
      return response;
    },
  };
  await handler({ method, query, body, headers }, response);
  return result;
}

// Replaces fetch for one test and restores it afterwards.
export function stubFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return () => {
    globalThis.fetch = original;
  };
}

export const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) });

export const hasKey = Boolean(process.env.BIRDEYE_API_KEY);
